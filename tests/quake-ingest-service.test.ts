import { afterEach, describe, expect, it, vi } from "vitest";
import pino from "pino";
import { createDatabase } from "../src/storage/database.js";
import { QuakeEventRepository } from "../src/storage/repositories.js";
import { QuakeIngestService } from "../src/services/quake-ingest-service.js";
import { QuakeMergeService } from "../src/services/quake-merge-service.js";
import type { JmaClient } from "../src/sources/jma-client.js";
import type { P2PQuakeClient } from "../src/sources/p2pquake-client.js";
import type { YahooImageClient } from "../src/sources/yahoo-image-client.js";
import type { QuakeNotificationService } from "../src/services/quake-notification-service.js";
import type { QuakeImageResult, RawP2PQuakeEvent } from "../src/types/quake.js";
import { KANAGAWA, report, testConfig } from "./fixtures.js";

const NO_IMAGE: QuakeImageResult = { imageUrl: null, detailUrl: null };
const IMAGE: QuakeImageResult = { imageUrl: "https://img.test/a_point.png", detailUrl: "https://img.test/a" };

describe("QuakeIngestService", () => {
  let service: QuakeIngestService;
  afterEach(() => service.stop());

  async function setup(authoritativeDelays: string, imageDelays: string) {
    const logger = pino({ enabled: false });
    const events = new QuakeEventRepository(await createDatabase(":memory:"));
    let emit!: (event: RawP2PQuakeEvent) => Promise<void>;
    const p2p = { start: (handler: typeof emit) => void (emit = handler), stop: async () => undefined };
    const jma = { findMatchingDetailedQuake: vi.fn(async (): Promise<RawP2PQuakeEvent | null> => null) };
    const yahoo = { findImage: vi.fn(async () => NO_IMAGE) };
    const notifier = { notify: vi.fn(async (..._args: unknown[]) => undefined) };
    service = new QuakeIngestService(
      testConfig({ AUTHORITATIVE_RESOLVE_DELAYS_MS: authoritativeDelays, YAHOO_IMAGE_RETRY_DELAYS_MS: imageDelays }),
      p2p as unknown as P2PQuakeClient,
      jma as unknown as JmaClient,
      yahoo as unknown as YahooImageClient,
      events,
      new QuakeMergeService(events, logger),
      notifier as unknown as QuakeNotificationService,
      logger
    );
    service.start();
    return { emit, events, jma, yahoo, notifier };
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
      expect(notifier.notify).toHaveBeenLastCalledWith(expect.anything(), {
        imageUrl: IMAGE.imageUrl,
        sourceUrl: IMAGE.detailUrl
      })
    );
    await new Promise((resolve) => setTimeout(resolve, 20));

    await emit(report("DetailScale", KANAGAWA, 40));
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(yahoo.findImage).toHaveBeenCalledTimes(2);
  });
});
