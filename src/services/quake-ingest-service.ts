import { setTimeout as sleep } from "node:timers/promises";
import type pino from "pino";
import type { AppConfig } from "../config/env.js";
import { QuakeEventRepository } from "../storage/repositories.js";
import type { P2PQuakeMessage, RawEewEvent, RawP2PQuakeEvent, RawUserquakeEvaluation } from "../types/p2pquake.js";
import type { QuakeEvent } from "../types/quake.js";
import { P2PQuakeHistoryClient } from "../sources/p2pquake-history-client.js";
import { P2PQuakeClient } from "../sources/p2pquake-client.js";
import { YahooImageClient } from "../sources/yahoo-image-client.js";
import { KeyedQueue } from "../utils/async.js";
import { parseP2PQuakeTimestamp } from "../utils/time.js";
import { QuakeMergeService, type MergeResult } from "./quake-merge-service.js";
import { QuakeNotificationService } from "./quake-notification-service.js";

const RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
const PRUNE_INTERVAL_MS = 6 * 60 * 60 * 1000;
const SHUTDOWN_GRACE_MS = 5000;

/** The first official report took up to about four minutes in recorded data. */
const SUSPECTED_TIMEOUT_MS = 6 * 60 * 1000;
const URGENT_MAX_AGE_MS = 3 * 60 * 1000;
const CATCH_UP_WINDOW_MS = 15 * 60 * 1000;
const CATCH_UP_LIMIT = 50;
const CATCH_UP_RETRY_DELAYS_MS = [2000, 10_000];
const SEEN_IDS_LIMIT = 1000;

type FollowUpKind = "authoritative" | "image";

type Attempt = (attempt: number, isFinalAttempt: boolean) => Promise<boolean>;

interface FollowUpState {
  running: Set<FollowUpKind>;
  completed: Set<FollowUpKind>;
  touchedAt: number;
}

export class QuakeIngestService {
  private readonly mergeQueue = new KeyedQueue();
  private readonly followUps = new Map<string, FollowUpState>();
  private readonly seenIds = new Set<string>();
  private readonly inFlight = new Set<Promise<void>>();
  private abortController = new AbortController();
  private pruneTimer: NodeJS.Timeout | null = null;

  constructor(
    private readonly config: AppConfig,
    private readonly p2pquakeClient: P2PQuakeClient,
    private readonly historyClient: P2PQuakeHistoryClient,
    private readonly yahooClient: YahooImageClient,
    private readonly events: QuakeEventRepository,
    private readonly mergeService: QuakeMergeService,
    private readonly notificationService: QuakeNotificationService,
    private readonly logger: pino.Logger
  ) {}

  start(): void {
    this.abortController = new AbortController();
    this.p2pquakeClient.start({
      onMessage: (message) => this.track(this.handleMessage(message)),
      onConnected: () => void this.track(this.catchUp())
    });
    void this.track(this.resumeSuspected());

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

    // Let deliveries finish before the database closes, but never hang the shutdown.
    await Promise.race([
      Promise.allSettled(this.inFlight).then(() => this.notificationService.idle()),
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

  /** Serializes read-modify-write cycles so concurrent messages cannot create duplicates. */
  private serialized<T>(task: () => Promise<T>): Promise<T> {
    return this.mergeQueue.run("events", task);
  }

  private async handleMessage(message: P2PQuakeMessage): Promise<void> {
    if (this.isDuplicate(message.id)) {
      return;
    }

    switch (message.code) {
      case 551:
        return this.handleReport(message as RawP2PQuakeEvent);
      case 556:
        return this.handleWarning(message as RawEewEvent);
      case 9611:
        return this.handleUserquake(message as RawUserquakeEvaluation);
    }
  }

  private isDuplicate(id: string | undefined): boolean {
    if (!id) {
      return false;
    }
    if (this.seenIds.has(id)) {
      return true;
    }
    this.seenIds.add(id);
    if (this.seenIds.size > SEEN_IDS_LIMIT) {
      const [oldest] = this.seenIds;
      this.seenIds.delete(oldest as string);
    }
    return false;
  }

  private async catchUp(): Promise<void> {
    const messages = await this.fetchHistory();
    const threshold = Date.now() - CATCH_UP_WINDOW_MS;
    const recent = messages
      .filter((message) => parseP2PQuakeTimestamp(message.time) >= threshold)
      .sort((a, b) => parseP2PQuakeTimestamp(a.time) - parseP2PQuakeTimestamp(b.time));

    for (const message of recent) {
      await this.handleMessage(message);
    }
    this.logger.info({ count: recent.length }, "Caught up with recent quake information");
  }

  private async fetchHistory(): Promise<P2PQuakeMessage[]> {
    for (const delayMs of CATCH_UP_RETRY_DELAYS_MS) {
      try {
        return await this.historyClient.fetchRecent([551, 556], CATCH_UP_LIMIT);
      } catch (error) {
        this.logger.warn({ err: error }, "Failed to fetch recent quake information, retrying");
        await sleep(delayMs, undefined, { signal: this.abortController.signal });
      }
    }
    return this.historyClient.fetchRecent([551, 556], CATCH_UP_LIMIT);
  }

  private async handleReport(raw: RawP2PQuakeEvent): Promise<void> {
    if (!raw.earthquake || !raw.issue) {
      return;
    }
    const result = await this.serialized(() => this.mergeService.ingestFastEvent(raw));
    const { id } = result.event;

    this.startFollowUp(id, "authoritative", this.config.AUTHORITATIVE_RESOLVE_DELAYS_MS, () =>
      this.resolveAuthoritative(id)
    );
    this.startFollowUp(id, "image", this.config.YAHOO_IMAGE_RETRY_DELAYS_MS, (attempt, isFinalAttempt) =>
      this.resolveYahooImage(id, attempt, isFinalAttempt)
    );
    await this.notifyIfChanged(result);
  }

  private async handleWarning(raw: RawEewEvent): Promise<void> {
    // Cancellations always apply, however late.
    if (raw.test || (!raw.cancelled && this.isStale(raw.issue.time))) {
      return;
    }
    await this.notifyIfChanged(await this.serialized(() => this.mergeService.ingestWarning(raw)));
  }

  private async handleUserquake(raw: RawUserquakeEvaluation): Promise<void> {
    // Zero confidence means too few reports to call it an earthquake.
    if (!(raw.confidence > 0) || this.isStale(raw.started_at)) {
      return;
    }
    const result = await this.serialized(() => this.mergeService.ingestUserquake(raw));
    if (result?.isNew) {
      this.scheduleWithdrawal(result.event);
    }
    await this.notifyIfChanged(result);
  }

  private isStale(time: string): boolean {
    return !(Date.now() - parseP2PQuakeTimestamp(time) <= URGENT_MAX_AGE_MS);
  }

  private async notifyIfChanged(result: MergeResult | null): Promise<void> {
    if (result?.changed) {
      await this.notificationService.notify(result.event);
    }
  }

  private async resumeSuspected(): Promise<void> {
    for (const event of await this.events.listSuspected()) {
      this.scheduleWithdrawal(event);
    }
  }

  private scheduleWithdrawal(event: QuakeEvent): void {
    void this.track(this.withdrawAfterTimeout(event));
  }

  private async withdrawAfterTimeout(event: QuakeEvent): Promise<void> {
    const { signal } = this.abortController;
    const waitMs = Math.max(0, event.occurredAt + SUSPECTED_TIMEOUT_MS - Date.now());
    await sleep(waitMs, undefined, { signal }).catch(() => undefined);
    if (signal.aborted) {
      return;
    }

    const withdrawn = await this.serialized(() => this.mergeService.withdrawSuspected(event.id));
    if (withdrawn) {
      await this.notificationService.notify(withdrawn);
    }
  }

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

    const detailed = await this.historyClient.findMatchingDetailedQuake(current);
    if (!detailed) {
      return false;
    }

    const result = await this.serialized(() => this.mergeService.mergeAuthoritativeEvent(eventId, detailed));
    await this.notifyIfChanged(result);
    return result.event.status === "final";
  }

  private async resolveYahooImage(eventId: string, attempt: number, isFinalAttempt: boolean): Promise<boolean> {
    const event = await this.events.findById(eventId);
    if (!event) {
      return true;
    }

    const image = await this.yahooClient.findImage(event);
    if (!image.imageUrl && !isFinalAttempt) {
      this.logger.debug({ eventId, ...image, attempt }, "Yahoo quake image not available yet, retrying later");
      return false;
    }

    this.logger.info(
      { eventId, ...image, attempt },
      image.imageUrl ? "Attached Yahoo quake image" : "Yahoo quake image was not available"
    );
    await this.notifyIfChanged(await this.serialized(() => this.mergeService.applyYahooResult(eventId, image)));
    return image.imageUrl !== null;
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
