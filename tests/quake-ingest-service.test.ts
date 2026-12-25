import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import pino from "pino";
import { createDatabase } from "../src/storage/database.js";
import { QuakeEventRepository } from "../src/storage/repositories.js";
import { QuakeIngestService } from "../src/services/quake-ingest-service.js";
import { QuakeMergeService } from "../src/services/quake-merge-service.js";
import type { P2PQuakeHistoryClient } from "../src/sources/p2pquake-history-client.js";
import type { P2PQuakeClient, P2PQuakeHandlers } from "../src/sources/p2pquake-client.js";
import type { YahooImageClient } from "../src/sources/yahoo-image-client.js";
import type { QuakeNotificationService } from "../src/services/quake-notification-service.js";
import type { P2PQuakeMessage, RawP2PQuakeEvent } from "../src/types/p2pquake.js";
import type { QuakeEvent, QuakeImageResult } from "../src/types/quake.js";
import { KANAGAWA, report, testConfig, userquake, warning } from "./fixtures.js";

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

  async function setup(authoritativeDelays: string, imageDelays: string) {
    const logger = pino({ enabled: false });
    const events = new QuakeEventRepository(await createDatabase(":memory:"));
    let handlers!: P2PQuakeHandlers;
    const p2p = { start: (value: P2PQuakeHandlers) => void (handlers = value), stop: async () => undefined };
    const jma = {
      findMatchingDetailedQuake: vi.fn(async (): Promise<RawP2PQuakeEvent | null> => null),
      fetchRecent: vi.fn(async (): Promise<P2PQuakeMessage[]> => [])
    };
    const yahoo = { findImage: vi.fn(async () => NO_IMAGE) };
    const notifier = { notify: vi.fn(async (_event: QuakeEvent) => undefined), idle: async () => undefined };
    service = new QuakeIngestService(
      testConfig({ AUTHORITATIVE_RESOLVE_DELAYS_MS: authoritativeDelays, YAHOO_IMAGE_RETRY_DELAYS_MS: imageDelays }),
      p2p as unknown as P2PQuakeClient,
      jma as unknown as P2PQuakeHistoryClient,
      yahoo as unknown as YahooImageClient,
      events,
      new QuakeMergeService(events, logger),
      notifier as unknown as QuakeNotificationService,
      logger
    );
    service.start();
    return { emit: handlers.onMessage, connect: handlers.onConnected, events, jma, yahoo, notifier };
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

  it("does not throw when a notification fails", async () => {
    const { emit, notifier } = await setup("60000", "60000");
    notifier.notify.mockRejectedValueOnce(new Error("discord down"));
    await expect(emit(report("ScalePrompt", null))).resolves.toBeUndefined();
  });

  it("stops polling once the final report is merged", async () => {
    const { emit, jma, events } = await setup("5,10,15", "60000");
    jma.findMatchingDetailedQuake.mockRejectedValueOnce(new Error("timeout"));
    jma.findMatchingDetailedQuake.mockResolvedValue(report("DetailScale", KANAGAWA));
    await emit(report("ScalePrompt", null));

    await vi.waitFor(async () => expect((await events.listLatest(1))[0]?.status).toBe("final"));
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(jma.findMatchingDetailedQuake).toHaveBeenCalledTimes(2);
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
        expect.objectContaining({ imageUrl: IMAGE.imageUrl, sourceUrl: IMAGE.detailUrl })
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
    const { emit, connect, jma, notifier } = await setup("60000", "60000");
    vi.setSystemTime(Date.parse("2026-12-25T08:06:00+09:00"));
    await emit(report("ScalePrompt", null));
    const old = { ...report("DetailScale", { ...KANAGAWA, name: "茨城県南部" }, 20, "old"), time: "2026/12/25 06:28:00" };
    jma.fetchRecent.mockResolvedValue([report("DetailScale", KANAGAWA), report("ScalePrompt", null), old]);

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
