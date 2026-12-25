import { setTimeout as sleep } from "node:timers/promises";
import type pino from "pino";
import type { AppConfig } from "../config/env.js";
import { QuakeEventRepository } from "../storage/repositories.js";
import type { RawP2PQuakeEvent } from "../types/quake.js";
import { JmaClient } from "../sources/jma-client.js";
import { P2PQuakeClient } from "../sources/p2pquake-client.js";
import { YahooImageClient } from "../sources/yahoo-image-client.js";
import { KeyedQueue } from "../utils/async.js";
import { QuakeMergeService } from "./quake-merge-service.js";
import { QuakeNotificationService } from "./quake-notification-service.js";

const RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
const PRUNE_INTERVAL_MS = 6 * 60 * 60 * 1000;
const SHUTDOWN_GRACE_MS = 5000;

type FollowUpKind = "authoritative" | "image";

/** 1 回分の試行。true を返すと、以降の試行を打ち切る。 */
type Attempt = (attempt: number, isFinalAttempt: boolean) => Promise<boolean>;

interface FollowUpState {
  running: Set<FollowUpKind>;
  completed: Set<FollowUpKind>;
  touchedAt: number;
}

export class QuakeIngestService {
  private readonly mergeQueue = new KeyedQueue();
  private readonly followUps = new Map<string, FollowUpState>();
  private readonly inFlight = new Set<Promise<void>>();
  private abortController = new AbortController();
  private pruneTimer: NodeJS.Timeout | null = null;

  constructor(
    private readonly config: AppConfig,
    private readonly p2pquakeClient: P2PQuakeClient,
    private readonly jmaClient: JmaClient,
    private readonly yahooClient: YahooImageClient,
    private readonly events: QuakeEventRepository,
    private readonly mergeService: QuakeMergeService,
    private readonly notificationService: QuakeNotificationService,
    private readonly logger: pino.Logger
  ) {}

  start(): void {
    this.abortController = new AbortController();
    this.p2pquakeClient.start((event) => this.track(this.handleRealtimeEvent(event)));

    void this.track(this.prune());
    this.pruneTimer = setInterval(() => void this.track(this.prune()), PRUNE_INTERVAL_MS);
    this.pruneTimer.unref();
  }

  async stop(): Promise<void> {
    this.abortController.abort();
    if (this.pruneTimer) {
      clearInterval(this.pruneTimer);
      this.pruneTimer = null;
    }
    await this.p2pquakeClient.stop();

    // DB を閉じる前に処理中の通知を終わらせる。ただし終了が固まらないよう上限を設ける。
    await Promise.race([
      Promise.allSettled(this.inFlight),
      sleep(SHUTDOWN_GRACE_MS, undefined, { ref: false })
    ]);
    this.followUps.clear();
  }

  private track(task: Promise<void>): Promise<void> {
    const tracked = task
      .catch((error: unknown) => {
        this.logger.error({ err: error }, "Quake processing failed");
      })
      .finally(() => this.inFlight.delete(tracked));
    this.inFlight.add(tracked);
    return tracked;
  }

  /** イベントの読み込みから保存までを直列化し、同時受信による二重登録や上書きを防ぐ。 */
  private serialized<T>(task: () => Promise<T>): Promise<T> {
    return this.mergeQueue.run("events", task);
  }

  private async handleRealtimeEvent(raw: RawP2PQuakeEvent): Promise<void> {
    const { event, isNew, changed } = await this.serialized(() => this.mergeService.ingestFastEvent(raw));

    // 待ち時間は検知時点から数えたいので、Discord への送信より先に開始する。
    this.startFollowUp(event.id, "authoritative", this.config.AUTHORITATIVE_RESOLVE_DELAYS_MS, () =>
      this.resolveAuthoritative(event.id)
    );
    this.startFollowUp(event.id, "image", this.config.YAHOO_IMAGE_RETRY_DELAYS_MS, (attempt, isFinalAttempt) =>
      this.resolveYahooImage(event.id, attempt, isFinalAttempt)
    );

    if (isNew || changed) {
      await this.notificationService.notify(event);
    }
  }

  /**
   * 未完了かつ実行中でなければ追跡を開始する。
   * 見つからずに終わった場合も、続報を受信すれば再び追跡する。
   */
  private startFollowUp(eventId: string, kind: FollowUpKind, delays: number[], attempt: Attempt): void {
    const state = this.followUps.get(eventId) ?? { running: new Set(), completed: new Set(), touchedAt: 0 };
    state.touchedAt = Date.now();
    this.followUps.set(eventId, state);

    if (state.running.has(kind) || state.completed.has(kind) || this.abortController.signal.aborted) {
      return;
    }

    state.running.add(kind);
    void this.track(
      this.runAttempts(eventId, kind, delays, attempt)
        .then((completed) => {
          if (completed) {
            state.completed.add(kind);
          }
        })
        .finally(() => state.running.delete(kind))
    );
  }

  /** delays は開始時点からの経過時間。前の試行が終わるまで次は始めない。 */
  private async runAttempts(
    eventId: string,
    kind: FollowUpKind,
    delays: number[],
    attempt: Attempt
  ): Promise<boolean> {
    const { signal } = this.abortController;
    const startedAt = Date.now();
    let warned = false;

    for (const [index, delayMs] of delays.entries()) {
      const waitMs = startedAt + delayMs - Date.now();
      if (waitMs > 0) {
        await sleep(waitMs, undefined, { signal }).catch(() => undefined);
      }
      if (signal.aborted) {
        return false;
      }

      try {
        if (await attempt(index + 1, index === delays.length - 1)) {
          return true;
        }
      } catch (error) {
        this.logger[warned ? "debug" : "warn"]({ err: error, eventId, kind }, "Quake follow-up attempt failed");
        warned = true;
      }
    }

    return false;
  }

  private async resolveAuthoritative(eventId: string): Promise<boolean> {
    const current = await this.events.findById(eventId);
    if (!current) {
      return true;
    }

    const detailed = await this.jmaClient.findMatchingDetailedQuake(current);
    if (!detailed) {
      return false;
    }

    const { event, changed } = await this.serialized(() =>
      this.mergeService.mergeAuthoritativeEvent(eventId, detailed)
    );
    if (changed) {
      await this.notificationService.notify(event);
    }
    return event.status === "final";
  }

  private async resolveYahooImage(eventId: string, attempt: number, isFinalAttempt: boolean): Promise<boolean> {
    const event = await this.events.findById(eventId);
    if (!event) {
      return true;
    }

    const { imageUrl, detailUrl } = await this.yahooClient.findImage(event);
    if (!imageUrl && !isFinalAttempt) {
      this.logger.debug({ eventId, detailUrl, attempt }, "Yahoo quake image not available yet, retrying later");
      return false;
    }

    this.logger.info(
      { eventId, detailUrl, imageUrl, attempt },
      imageUrl ? "Attached Yahoo quake image" : "Yahoo quake image was not available"
    );
    const updated = await this.serialized(() => this.mergeService.markYahooChecked(eventId));
    if (updated) {
      await this.notificationService.notify(updated, { imageUrl, sourceUrl: detailUrl });
    }
    return imageUrl !== null;
  }

  private async prune(): Promise<void> {
    const threshold = Date.now() - RETENTION_MS;
    for (const [eventId, state] of this.followUps) {
      if (state.touchedAt < threshold && state.running.size === 0) {
        this.followUps.delete(eventId);
      }
    }
    await this.serialized(() => this.events.pruneOlderThan(threshold));
  }
}
