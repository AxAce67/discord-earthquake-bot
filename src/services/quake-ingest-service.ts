import { setTimeout as sleep } from "node:timers/promises";
import type pino from "pino";
import type { AppConfig } from "../config/env.js";
import { QuakeEventRepository, type DeliveryTimingRepository } from "../storage/repositories.js";
import type {
  P2PQuakeMessage,
  RawEewEvent,
  RawP2PQuakeEvent,
  RawTsunamiEvent,
  RawUserquakeEvaluation
} from "../types/p2pquake.js";
import type { QuakeEvent } from "../types/quake.js";
import { JmaClient, type JmaReport } from "../sources/jma-client.js";
import { P2PQuakeHistoryClient } from "../sources/p2pquake-history-client.js";
import { P2PQuakeClient } from "../sources/p2pquake-client.js";
import { YahooImageClient } from "../sources/yahoo-image-client.js";
import { KeyedQueue } from "../utils/async.js";
import { parseP2PQuakeTimestamp } from "../utils/time.js";
import type { Arrival } from "./delivery-timing.js";
import { QuakeMergeService, type MergeResult } from "./quake-merge-service.js";
import { QuakeNotificationService } from "./quake-notification-service.js";
import { TsunamiService } from "./tsunami-service.js";

const RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
const TIMING_RETENTION_MS = 90 * 24 * 60 * 60 * 1000;
const PRUNE_INTERVAL_MS = 6 * 60 * 60 * 1000;
const SHUTDOWN_GRACE_MS = 5000;

/** The first official report took up to about four minutes in recorded data. */
const SUSPECTED_TIMEOUT_MS = 6 * 60 * 1000;
const URGENT_MAX_AGE_MS = 3 * 60 * 1000;
const CATCH_UP_WINDOW_MS = 15 * 60 * 1000;
const TSUNAMI_CATCH_UP_WINDOW_MS = 24 * 60 * 60 * 1000;
const CATCH_UP_LIMIT = 50;
const BACKFILL_LIMIT = 100;
const CATCH_UP_RETRY_DELAYS_MS = [2000, 10_000];
const SEEN_IDS_LIMIT = 1000;

interface ImageLookup {
  isRunning: boolean;
  isDone: boolean;
  touchedAt: number;
}

const KINDS: Readonly<Record<number, string>> = { 552: "Tsunami", 556: "Warning", 9611: "Shaking" };

function describeArrival(message: P2PQuakeMessage, source: Arrival["source"] = "p2pquake"): Arrival {
  const issue = "issue" in message ? message.issue : undefined;
  return {
    source,
    kind: KINDS[message.code] ?? (issue && "type" in issue ? issue.type : "Other"),
    issuedAt: issue ? parseP2PQuakeTimestamp(issue.time) : null,
    relayedAt: source === "p2pquake" ? parseP2PQuakeTimestamp(message.time) : null,
    receivedAt: Date.now()
  };
}

export class QuakeIngestService {
  private readonly mergeQueue = new KeyedQueue();
  private readonly imageLookups = new Map<string, ImageLookup>();
  private readonly seenIds = new Set<string>();
  private readonly inFlight = new Set<Promise<void>>();
  private abortController = new AbortController();
  private timers: NodeJS.Timeout[] = [];
  private isPollingJma = false;
  private hasPolledJma = false;

  constructor(
    private readonly config: AppConfig,
    private readonly p2pquakeClient: P2PQuakeClient,
    private readonly historyClient: P2PQuakeHistoryClient,
    private readonly jmaClient: JmaClient,
    private readonly yahooClient: YahooImageClient,
    private readonly events: QuakeEventRepository,
    private readonly timings: DeliveryTimingRepository,
    private readonly mergeService: QuakeMergeService,
    private readonly tsunamiService: TsunamiService,
    private readonly notificationService: QuakeNotificationService,
    private readonly logger: pino.Logger
  ) {}

  start(): void {
    this.abortController = new AbortController();
    this.p2pquakeClient.start({
      onMessage: (message) => this.track(this.handleMessage(message, describeArrival(message))),
      onConnected: () => void this.track(this.catchUp())
    });
    void this.track(this.resumeSuspected());
    void this.track(this.backfill());
    this.repeat(() => this.pollJma(), this.config.JMA_POLL_INTERVAL_MS);
    this.repeat(() => this.prune(), PRUNE_INTERVAL_MS);
  }

  private repeat(task: () => Promise<void>, intervalMs: number): void {
    void this.track(task());
    const timer = setInterval(() => void this.track(task()), intervalMs);
    timer.unref();
    this.timers.push(timer);
  }

  async stop(): Promise<void> {
    this.abortController.abort();
    this.timers.forEach(clearInterval);
    this.timers = [];
    await this.p2pquakeClient.stop();

    // Let deliveries finish before the database closes, but never hang the shutdown.
    await Promise.race([
      Promise.allSettled(this.inFlight).then(() => this.notificationService.idle()),
      sleep(SHUTDOWN_GRACE_MS, undefined, { ref: false })
    ]);
    this.imageLookups.clear();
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

  private async handleMessage(message: P2PQuakeMessage, arrival?: Arrival): Promise<void> {
    if (this.isDuplicate(message.id)) {
      return;
    }

    switch (message.code) {
      case 551:
        return this.handleReport(message as RawP2PQuakeEvent, arrival);
      case 552:
        return this.handleTsunami(message as RawTsunamiEvent, arrival);
      case 556:
        return this.handleWarning(message as RawEewEvent, arrival);
      case 9611:
        return this.handleUserquake(message as RawUserquakeEvaluation, arrival);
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
    const isWithin = (message: P2PQuakeMessage, windowMs: number): boolean =>
      parseP2PQuakeTimestamp(message.time) >= Date.now() - windowMs;

    // Independent, so that one failing does not hold back the other.
    await Promise.all([
      this.track(
        this.withRetries(() => this.historyClient.fetchRecent([551, 556], CATCH_UP_LIMIT)).then(async (messages) => {
          const recent = messages
            .filter((message) => isWithin(message, CATCH_UP_WINDOW_MS))
            .sort((a, b) => parseP2PQuakeTimestamp(a.time) - parseP2PQuakeTimestamp(b.time));
          for (const message of recent) {
            await this.handleMessage(message);
          }
          this.logger.info({ count: recent.length }, "Caught up with recent quake information");
        })
      ),
      this.track(
        this.withRetries(() => this.historyClient.fetchLatestTsunami()).then(async (tsunami) => {
          if (tsunami && isWithin(tsunami, TSUNAMI_CATCH_UP_WINDOW_MS)) {
            await this.handleMessage(tsunami);
          }
        })
      )
    ]);
  }

  /** Gives a new installation something to show for /quake latest, without notifying anyone. */
  private async backfill(): Promise<void> {
    if ((await this.events.listLatest(1)).length > 0) {
      return;
    }
    const now = Date.now();
    const reports = (await this.withRetries(() => this.historyClient.fetchRecent([551], BACKFILL_LIMIT)))
      .map((message) => ({ message: message as RawP2PQuakeEvent, time: parseP2PQuakeTimestamp(message.time) }))
      // Newer ones are caught up with, which does notify.
      .filter(({ message, time }) => message.earthquake && message.issue && time < now - CATCH_UP_WINDOW_MS && time > now - RETENTION_MS)
      .sort((a, b) => a.time - b.time);
    for (const { message } of reports) {
      await this.serialized(() => this.mergeService.ingestReport(message));
    }
    this.logger.info({ count: reports.length }, "Stored past quakes");
  }

  private async withRetries<T>(fetchData: () => Promise<T>): Promise<T> {
    for (const delayMs of CATCH_UP_RETRY_DELAYS_MS) {
      try {
        return await fetchData();
      } catch (error) {
        this.logger.warn({ err: error }, "Failed to fetch missed information, retrying");
        await sleep(delayMs, undefined, { signal: this.abortController.signal });
      }
    }
    return fetchData();
  }

  private async handleReport(raw: RawP2PQuakeEvent, arrival?: Arrival): Promise<void> {
    if (!raw.earthquake || !raw.issue) {
      return;
    }
    await this.publishReport(await this.serialized(() => this.mergeService.ingestReport(raw)), arrival);
  }

  /** Covers P2PQuake outages and links each quake to its official event ID. */
  private async pollJma(): Promise<void> {
    if (this.isPollingJma) {
      return;
    }

    this.isPollingJma = true;
    const isFirstPoll = !this.hasPolledJma;
    try {
      const threshold = Date.now() - CATCH_UP_WINDOW_MS;
      const isLocated = ({ report }: JmaReport): number => (report.earthquake?.hypocenter?.name ? 1 : 0);
      const reports = ((await this.jmaClient.fetchReports()) ?? [])
        .filter(({ report }) => parseP2PQuakeTimestamp(report.time) >= threshold)
        // Located reports identify the quake reliably; the rest then follow by event ID.
        .sort((a, b) => isLocated(b) - isLocated(a));

      for (const { key, eventId, report } of reports) {
        if (!this.isDuplicate(key)) {
          const result = await this.serialized(() => this.mergeService.ingestReport(report, "jma", eventId));
          await this.publishReport(result, isFirstPoll ? undefined : describeArrival(report, "jma"));
        }
      }
      this.hasPolledJma = true;
    } catch (error) {
      this.logger.warn({ err: error }, "Failed to poll JMA");
    } finally {
      this.isPollingJma = false;
    }
  }

  private async publishReport(result: MergeResult, arrival?: Arrival): Promise<void> {
    this.startImageLookup(result.event.id);
    await this.notifyIfChanged(result, arrival);
  }

  private async handleTsunami(raw: RawTsunamiEvent, arrival?: Arrival): Promise<void> {
    const tsunami = await this.serialized(() => this.tsunamiService.ingest(raw));
    if (tsunami) {
      await this.notificationService.notifyTsunami(tsunami, arrival);
    }
  }

  private async handleWarning(raw: RawEewEvent, arrival?: Arrival): Promise<void> {
    // Cancellations always apply, however late.
    if (raw.test || (!raw.cancelled && this.isStale(raw.issue.time))) {
      return;
    }
    await this.notifyIfChanged(await this.serialized(() => this.mergeService.ingestWarning(raw)), arrival);
  }

  private async handleUserquake(raw: RawUserquakeEvaluation, arrival?: Arrival): Promise<void> {
    // Zero confidence means too few reports to call it an earthquake.
    if (!(raw.confidence > 0) || this.isStale(raw.started_at)) {
      return;
    }
    const result = await this.serialized(() => this.mergeService.ingestUserquake(raw));
    if (result?.isNew) {
      this.scheduleWithdrawal(result.event);
    }
    await this.notifyIfChanged(result, arrival);
  }

  private isStale(time: string): boolean {
    return !(Date.now() - parseP2PQuakeTimestamp(time) <= URGENT_MAX_AGE_MS);
  }

  private async notifyIfChanged(result: MergeResult | null, arrival?: Arrival): Promise<void> {
    if (result?.changed) {
      await this.notificationService.notify(result.event, arrival);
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

  private startImageLookup(eventId: string): void {
    const lookup = this.imageLookups.get(eventId) ?? { isRunning: false, isDone: false, touchedAt: 0 };
    lookup.touchedAt = Date.now();
    this.imageLookups.set(eventId, lookup);
    if (lookup.isRunning || lookup.isDone || this.abortController.signal.aborted) {
      return;
    }

    lookup.isRunning = true;
    void this.track(
      this.runImageLookup(eventId)
        .then((isDone) => void (lookup.isDone = isDone))
        .finally(() => (lookup.isRunning = false))
    );
  }

  private async runImageLookup(eventId: string): Promise<boolean> {
    const { signal } = this.abortController;
    const delays = this.config.YAHOO_IMAGE_RETRY_DELAYS_MS;
    const startedAt = Date.now();

    for (const [index, delayMs] of delays.entries()) {
      const waitMs = startedAt + delayMs - Date.now();
      if (waitMs > 0) {
        await sleep(waitMs, undefined, { signal }).catch(() => undefined);
      }
      if (signal.aborted) {
        return false;
      }
      if (await this.resolveYahooImage(eventId, index + 1, index === delays.length - 1)) {
        return true;
      }
    }
    return false;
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
    for (const [eventId, lookup] of this.imageLookups) {
      if (lookup.touchedAt < threshold && !lookup.isRunning) {
        this.imageLookups.delete(eventId);
      }
    }
    await this.serialized(() => this.events.pruneOlderThan(threshold));
    await this.timings.pruneOlderThan(Date.now() - TIMING_RETENTION_MS);
  }
}
