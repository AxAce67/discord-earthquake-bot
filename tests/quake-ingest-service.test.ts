import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import pino from "pino";
import { createDatabase } from "../src/storage/database.js";
import { DeliveryTimingRepository, QuakeEventRepository, TsunamiRepository } from "../src/storage/repositories.js";
import { QuakeIngestService } from "../src/services/quake-ingest-service.js";
import { QuakeMergeService } from "../src/services/quake-merge-service.js";
import { TsunamiService } from "../src/services/tsunami-service.js";
import type { JmaClient, JmaReport } from "../src/sources/jma-client.js";
import type { P2PQuakeHistoryClient } from "../src/sources/p2pquake-history-client.js";
import type { P2PQuakeClient, P2PQuakeHandlers } from "../src/sources/p2pquake-client.js";
import type { YahooImageClient } from "../src/sources/yahoo-image-client.js";
import type { QuakeNotificationService } from "../src/services/quake-notification-service.js";
import type { P2PQuakeMessage, RawTsunamiEvent } from "../src/types/p2pquake.js";
import type { QuakeEvent, QuakeImageResult } from "../src/types/quake.js";
import type { TsunamiEvent } from "../src/types/tsunami.js";
import { KANAGAWA, report, testConfig, tsunami, userquake, warning } from "./fixtures.js";

const NO_IMAGE: QuakeImageResult = { imageUrl: null, detailUrl: null };
const IMAGE: QuakeImageResult = { imageUrl: "https://img.test/a_point.png", detailUrl: "https://img.test/a" };

describe("QuakeIngestService", () => {
  let service: QuakeIngestService;
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"], now: Date.parse("2026-12-25T08:00:50+09:00") });
  });
  afterEach(async () => {
    await service.stop();
    vi.useRealTimers();
  });

  async function setup(jmaInterval: string, imageDelays: string, past: P2PQuakeMessage[] = []) {
    const logger = pino({ enabled: false });
    const database = await createDatabase(":memory:");
    const events = new QuakeEventRepository(database);
    let handlers!: P2PQuakeHandlers;
    const p2p = { start: (value: P2PQuakeHandlers) => void (handlers = value), stop: async () => undefined };
    const jma = {
      fetchReports: vi.fn(async (): Promise<JmaReport[] | null> => [])
    };
    const history = {
      fetchRecent: vi.fn(async (): Promise<P2PQuakeMessage[]> => past),
      fetchLatestTsunami: vi.fn(async (): Promise<RawTsunamiEvent | null> => null)
    };
    const yahoo = { findImage: vi.fn(async () => NO_IMAGE) };
    const notifier = {
      notify: vi.fn(async (_event: QuakeEvent) => undefined),
      notifyTsunami: vi.fn(async (_event: TsunamiEvent) => undefined),
      idle: async () => undefined
    };
    service = new QuakeIngestService(
      testConfig({ JMA_POLL_INTERVAL_MS: jmaInterval, YAHOO_IMAGE_RETRY_DELAYS_MS: imageDelays }),
      p2p as unknown as P2PQuakeClient,
      history as unknown as P2PQuakeHistoryClient,
      jma as unknown as JmaClient,
      yahoo as unknown as YahooImageClient,
      events,
      new DeliveryTimingRepository(database),
      new QuakeMergeService(events, logger),
      new TsunamiService(new TsunamiRepository(database)),
      notifier as unknown as QuakeNotificationService,
      logger
    );
    service.start();
    return { emit: handlers.onMessage, connect: handlers.onConnected, events, history, jma, yahoo, notifier };
  }

  it("stores one event when reports arrive at the same time", async () => {
    const { emit, events } = await setup("60000", "60000");
    await Promise.all([
      emit(report("ScalePrompt", null, 30, "1")),
      emit(report("ScalePrompt", null, 30, "2")),
      emit(report("Destination", KANAGAWA, -1, "3"))
    ]);
    expect(await events.listLatest(5)).toHaveLength(1);
  });

  it("fills an empty database with past quakes without notifying anyone", async () => {
    const at = (time: string, id: string) => {
      const message = report("DetailScale", KANAGAWA, 30, id);
      return { ...message, time: `${time}:02.000`, earthquake: { ...message.earthquake, time: `${time}:00` } };
    };
    const past = [at("2026/12/24 10:00", "yesterday"), at("2026/12/10 10:00", "expired"), at("2026/12/25 07:59", "current")];
    const { events, notifier } = await setup("60000", "60000", past);
    await vi.waitFor(async () => expect(await events.listLatest(5)).toHaveLength(1));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect((await events.listLatest(5)).map(({ occurredAt }) => occurredAt)).toEqual([
      Date.parse("2026-12-24T10:00:00+09:00")
    ]);
    expect(notifier.notify).not.toHaveBeenCalled();
  });

  it("tells an overseas eruption from an earthquake, even when JMA polling sees it too", async () => {
    const { emit, events, jma } = await setup("5", "60000");
    const place = { name: "スンダ海峡", latitude: -6.1, longitude: 105.4, depth: -1, magnitude: -1 };
    const raw = report("Foreign", place, -1);
    await emit({ ...raw, comments: { freeFormComment: "クラカタウ火山で大規模な噴火が発生しました" } } as P2PQuakeMessage);
    jma.fetchReports.mockResolvedValue([{ key: "foreign", eventId: "20261225080035", report: { ...raw, id: "jma" } }]);
    await vi.waitFor(async () => expect(await events.findByJmaEventId("20261225080035")).not.toBeNull());
    expect((await events.listLatest(5)).map(({ issueType }) => issueType)).toEqual(["Eruption"]);
  });

  it("does not throw when a notification fails", async () => {
    const { emit, notifier } = await setup("60000", "60000");
    notifier.notify.mockRejectedValueOnce(new Error("discord down"));
    await expect(emit(report("ScalePrompt", null))).resolves.toBeUndefined();
  });

  it("completes a quake from JMA alone, once, despite failed polls", async () => {
    const { emit, jma, events, notifier } = await setup("5", "60000");
    jma.fetchReports.mockRejectedValueOnce(new Error("timeout"));
    await emit(report("ScalePrompt", null));
    jma.fetchReports.mockResolvedValue([
      { key: "detail", eventId: "20261225080035", report: report("DetailScale", KANAGAWA) }
    ]);

    await vi.waitFor(async () => expect((await events.listLatest(1))[0]?.status).toBe("final"));
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(notifier.notify).toHaveBeenCalledTimes(2);
    expect(await events.listLatest(5)).toHaveLength(1);
    expect((await events.findByJmaEventId("20261225080035"))?.status).toBe("final");
  });

  it("joins a JMA report to its warning by event ID, whatever the time and place", async () => {
    const { emit, jma, events } = await setup("5", "60000");
    await emit(warning(1));
    const moved = report("DetailScale", { ...KANAGAWA, name: "茨城県沖", latitude: 39 });
    jma.fetchReports.mockResolvedValue([{ key: "detail", eventId: "20261225080035", report: moved }]);
    await vi.waitFor(async () => expect((await events.listLatest(1))[0]?.status).toBe("final"));
    expect(await events.listLatest(5)).toHaveLength(1);
  });

  it("tracks one tsunami from issue to cancellation, then starts a new one", async () => {
    const { emit, notifier } = await setup("60000", "60000");
    await emit(tsunami(3, null));
    await emit(tsunami(5, "Watch"));
    await emit(tsunami(10, "MajorWarning"));
    await emit(tsunami(7, "Warning"));
    await emit(tsunami(20, null));
    await emit(tsunami(30, "Watch"));

    const sent = notifier.notifyTsunami.mock.calls.map(([event]) => event);
    expect(sent.map(({ areas, cancelled }) => (cancelled ? "cancelled" : areas[0]?.grade))).toEqual([
      "watch",
      "major",
      "cancelled",
      "watch"
    ]);
    expect(new Set(sent.slice(0, 3).map(({ id }) => id)).size).toBe(1);
    expect(sent[3]?.id).not.toBe(sent[0]?.id);
    expect(sent[0]?.areas[0]).toMatchObject({
      arrival: { time: Date.parse("2026-12-25T08:40:00+09:00"), condition: null },
      height: "３ｍ"
    });
  });

  it("recovers a missed tsunami even when the quake history is unavailable", async () => {
    const { connect, history, notifier } = await setup("60000", "60000");
    vi.setSystemTime(Date.parse("2026-12-25T10:00:00+09:00"));
    history.fetchRecent.mockRejectedValue(new Error("timeout"));
    history.fetchLatestTsunami.mockResolvedValue(tsunami(10, "Watch"));
    connect();
    await vi.waitFor(() => expect(notifier.notifyTsunami).toHaveBeenCalledTimes(1));
    expect(notifier.notifyTsunami.mock.calls[0]?.[0].areas[0]?.grade).toBe("watch");
  });

  it("retries the image when a later report arrives, then stops after attaching it", async () => {
    const { emit, yahoo, notifier } = await setup("60000", "5");
    await emit(report("ScalePrompt", null));
    await vi.waitFor(() => expect(notifier.notify).toHaveBeenCalledTimes(2));
    await new Promise((resolve) => setTimeout(resolve, 20));

    yahoo.findImage.mockResolvedValue(IMAGE);
    await emit(report("DetailScale", KANAGAWA));
    await vi.waitFor(() =>
      expect(notifier.notify).toHaveBeenLastCalledWith(
        expect.objectContaining({ imageUrl: IMAGE.imageUrl, sourceUrl: IMAGE.detailUrl }),
          undefined
      )
    );
    await new Promise((resolve) => setTimeout(resolve, 20));

    await emit(report("DetailScale", KANAGAWA, 40, "revised"));
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(yahoo.findImage).toHaveBeenCalledTimes(2);
  });

  it("grows one event from shaking to warning to the final report", async () => {
    const { emit, events, notifier } = await setup("60000", "60000");
    await emit(userquake());
    await emit(warning(1));
    await emit(report("ScalePrompt", null));
    await emit(report("DetailScale", KANAGAWA));

    const statuses = notifier.notify.mock.calls.map(([event]) => event.status);
    expect(statuses).toEqual(["suspected", "warning", "detected", "final"]);
    expect(new Set(notifier.notify.mock.calls.map(([event]) => event.id)).size).toBe(1);
    expect(notifier.notify.mock.calls[0]?.[0].feltAreas).toEqual(["神奈川"]);
    expect(await events.listLatest(5)).toHaveLength(1);
  });

  it("ignores shaking that a known quake already explains", async () => {
    const { emit, notifier } = await setup("60000", "60000");
    await emit(warning(1));
    await emit(userquake());
    expect(notifier.notify).toHaveBeenCalledTimes(1);
  });

  it("ignores test, outdated and low-confidence messages", async () => {
    const { emit, notifier } = await setup("60000", "60000");
    await emit(warning(1, { test: true }));
    await emit(userquake({ confidence: 0 }));
    vi.setSystemTime(Date.parse("2026-12-25T08:10:00+09:00"));
    await emit(warning(2));
    await emit(userquake({ id: "late" }));
    expect(notifier.notify).not.toHaveBeenCalled();
  });

  it("applies a cancellation, which carries no quake data, and ignores older serials", async () => {
    const { emit, notifier } = await setup("60000", "60000");
    await emit(warning(2));
    await emit(warning(1));
    expect(notifier.notify).toHaveBeenCalledTimes(1);

    await emit(warning(3, { cancelled: true, earthquake: undefined, areas: undefined }));
    expect(notifier.notify.mock.calls.at(-1)?.[0].status).toBe("cancelled");
    await emit(warning(4));
    expect(notifier.notify).toHaveBeenCalledTimes(2);
  });

  it("does not let a replayed older report overwrite newer values", async () => {
    const { emit, events } = await setup("60000", "60000");
    const older = report("ScalePrompt", null, 30);
    const newer = report("DetailScale", KANAGAWA, 45);
    newer.issue!.time = "2026/12/25 08:05:00";
    await emit(newer);
    await emit(older);
    expect((await events.listLatest(1))[0]).toMatchObject({ maxIntensity: 45, status: "final" });
  });

  it("recovers reports missed while disconnected, skipping duplicates and old ones", async () => {
    const { emit, connect, history, notifier } = await setup("60000", "60000");
    vi.setSystemTime(Date.parse("2026-12-25T08:06:00+09:00"));
    await emit(report("ScalePrompt", null));
    const old = { ...report("DetailScale", { ...KANAGAWA, name: "茨城県南部" }, 20, "old"), time: "2026/12/25 06:28:00" };
    history.fetchRecent.mockResolvedValue([report("DetailScale", KANAGAWA), report("ScalePrompt", null), old]);

    connect();
    await vi.waitFor(() => expect(notifier.notify).toHaveBeenCalledTimes(2));
    expect(notifier.notify.mock.calls.at(-1)?.[0].status).toBe("final");
  });

  it("withdraws shaking left unconfirmed before a restart", async () => {
    const { emit, events, notifier } = await setup("60000", "60000");
    await emit(userquake());
    await service.stop();

    vi.setSystemTime(Date.parse("2026-12-25T08:10:00+09:00"));
    service.start();
    await vi.waitFor(() => expect(notifier.notify.mock.calls.at(-1)?.[0].status).toBe("withdrawn"));
    expect(await events.listSuspected()).toHaveLength(0);
  });

  it("keeps quakes in the same area a minute apart separate", async () => {
    const { emit, events } = await setup("60000", "60000");
    const next = report("DetailScale", KANAGAWA, 10, "next");
    next.earthquake!.time = "2026/12/25 08:01:00";
    await emit(report("DetailScale", KANAGAWA));
    await emit(next);
    expect(await events.listLatest(5)).toHaveLength(2);
  });

  it("keeps one event when the located reports shift the time by a minute", async () => {
    const { emit, events } = await setup("60000", "60000");
    const prompt = report("ScalePrompt", null);
    prompt.earthquake!.time = "2026/12/25 08:01:00";
    await emit(prompt);
    await emit(report("Destination", KANAGAWA, -1));
    await emit(report("DetailScale", KANAGAWA));
    expect(await events.listLatest(5)).toHaveLength(1);
  });
});
