import { beforeEach, describe, expect, it, vi } from "vitest";
import pino from "pino";
import { ChannelType, DiscordAPIError, type Client } from "discord.js";
import { createDatabase } from "../src/storage/database.js";
import { DeliveryTimingRepository, GuildSettingsRepository, QuakeNotificationRepository } from "../src/storage/repositories.js";
import { DeliveryFailureReporter } from "../src/services/delivery-failure-reporter.js";
import { TimingRecorder } from "../src/services/delivery-timing.js";
import { QuakeNotificationService } from "../src/services/quake-notification-service.js";
import type { QuakeEvent } from "../src/types/quake.js";
import type { TsunamiEvent, TsunamiGrade } from "../src/types/tsunami.js";
import { quakeEvent } from "./fixtures.js";

function fakeChannel(id: string) {
  let sent = 0;
  return {
    type: ChannelType.GuildText,
    guild: { members: { me: {} } },
    send: vi.fn(async () => ({ id: `${id}-message-${++sent}` })),
    messages: { edit: vi.fn(async () => undefined) },
    permissionsFor: () => ({ has: () => true })
  };
}

describe("QuakeNotificationService", () => {
  let channels: Record<string, ReturnType<typeof fakeChannel>>;
  let service: QuakeNotificationService;
  let settings: GuildSettingsRepository;
  let timings: DeliveryTimingRepository;
  let isReachable: boolean;
  const renderMap = vi.fn(async (): Promise<Buffer | null> => null);
  const owner = { send: vi.fn(async () => undefined) };
  const systemChannel = { send: vi.fn(async () => ({})) };

  const notify = async (event: QuakeEvent) => {
    await service.notify(event);
    await service.idle();
  };

  const enable = (guildId: string, channelId: string) =>
    settings.save({
      guildId,
      channelId,
      enabled: true,
      thresholdIntensity: 0,
      regions: [],
      notifyShaking: true,
      notifyTsunami: true,
      notifyOverseas: true,
      mentionRoleId: null,
      mentionThreshold: 45,
      language: "ja",
      deliveryFailedAt: null,
      imageMode: "yahoo_best_effort",
      updatedAt: 1
    });

  beforeEach(async () => {
    const database = await createDatabase(":memory:");
    settings = new GuildSettingsRepository(database);
    timings = new DeliveryTimingRepository(database);
    isReachable = true;
    owner.send.mockClear();
    renderMap.mockReset().mockResolvedValue(null);
    systemChannel.send.mockClear();
    channels = { a: fakeChannel("a"), b: fakeChannel("b") };
    const guild = {
      name: "テストサーバー",
      channels: { fetch: async () => (isReachable ? channels.a : null) },
      members: { me: {} },
      fetchOwner: async () => owner,
      systemChannel
    };
    const client = {
      channels: { fetch: async (id: string) => (isReachable ? channels[id] : null) },
      guilds: { cache: new Map([["guild-a", guild]]) }
    } as unknown as Client;
    service = new QuakeNotificationService(
      client,
      settings,
      new QuakeNotificationRepository(database),
      new DeliveryFailureReporter(client, settings, pino({ enabled: false })),
      { quake: renderMap, tsunami: renderMap },
      new TimingRecorder(timings),
      pino({ enabled: false })
    );
    await enable("guild-a", "a");
  });

  it("sends once and collapses waiting updates into one edit", async () => {
    let release!: () => void;
    const blocked = new Promise<void>((resolve) => (release = resolve));
    channels.a!.send.mockImplementationOnce(async () => {
      await blocked;
      return { id: "first" };
    });
    await service.notify(quakeEvent());
    await service.notify(quakeEvent({ magnitude: 4.2 }));
    await service.notify(quakeEvent({ magnitude: 4.3 }));
    release();
    await service.idle();
    expect(channels.a!.send).toHaveBeenCalledTimes(1);
    expect(channels.a!.messages.edit).toHaveBeenCalledTimes(1);
  });

  const eew = {
    eventId: "20261225080035",
    serial: 1,
    issuedAt: 1,
    cancelled: false,
    hypocenterName: "神奈川県東部",
    latitude: null,
    longitude: null,
    areas: [{ pref: "神奈川", name: "神奈川県東部" }]
  };

  describe("maps", () => {
    const felt = { intensities: { 神奈川: 30 } };
    const edits = () => channels.a!.messages.edit.mock.calls as unknown as [string, { files: { attachment: Buffer }[] }][];

    it("posts the text first, then adds the map", async () => {
      let finish!: (map: Buffer) => void;
      renderMap.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
      await service.notify(quakeEvent(felt));
      await vi.waitFor(() => expect(channels.a!.send).toHaveBeenCalledTimes(1));
      expect(channels.a!.send).toHaveBeenCalledWith(expect.objectContaining({ files: [] }));
      finish(Buffer.from("map"));
      await service.idle();
      expect(edits()).toHaveLength(1);
      expect(edits()[0]?.[1].files[0]?.attachment.toString()).toBe("map");
    });

    it("changes text and map in one edit, and draws once for all servers", async () => {
      await enable("guild-b", "b");
      renderMap.mockResolvedValueOnce(Buffer.from("one")).mockResolvedValueOnce(Buffer.from("two"));
      await notify(quakeEvent(felt));
      await notify(quakeEvent({ ...felt, magnitude: 4.3 }));
      expect(renderMap).toHaveBeenCalledTimes(2);
      // The first post already had its map, because drawing finished in time.
      expect(edits()).toHaveLength(1);
      expect(edits()[0]?.[1]).toMatchObject({ attachments: [], files: [{ name: "map.png" }] });
    });

    it("never holds back a warning while maps are stuck", async () => {
      renderMap.mockReturnValue(new Promise(() => undefined));
      for (let index = 0; index < 25; index += 1) {
        await enable(`guild-${index}`, "b");
      }
      await service.notify(quakeEvent(felt));
      await vi.waitFor(() => expect(channels.b!.send).toHaveBeenCalledTimes(25));
      void service.notify(quakeEvent({ ...felt, magnitude: 4.3 }));
      await new Promise((resolve) => setTimeout(resolve, 50));
      await service.notify(quakeEvent({ id: "event-2", status: "warning", eew }));
      await vi.waitFor(() => expect(channels.b!.send).toHaveBeenCalledTimes(50), { timeout: 500 });
    });

    it("still delivers the text when drawing fails", async () => {
      renderMap.mockRejectedValue(new Error("broken"));
      await notify(quakeEvent(felt));
      await notify(quakeEvent({ ...felt, magnitude: 4.3 }));
      expect(channels.a!.send).toHaveBeenCalledTimes(1);
      expect(edits()).toHaveLength(1);
    });
  });

  it("records how long an update took, once per update that reached someone", async () => {
    await enable("guild-b", "b");
    renderMap.mockResolvedValue(Buffer.from("map"));
    const arrival = { source: "p2pquake" as const, kind: "DetailScale", issuedAt: 1, relayedAt: 2, receivedAt: Date.now() };
    const event = quakeEvent({ intensities: { 神奈川: 30 } });
    await service.notify(event, arrival);
    await service.idle();
    await service.notify(event, arrival);
    await service.idle();
    const [timing, ...others] = await timings.listSince(0);
    expect(others).toHaveLength(0);
    expect(timing).toMatchObject({ noticeId: "event-1", kind: "DetailScale", posted: 2 });
    expect(timing!.firstPostedAt).toBeGreaterThanOrEqual(arrival.receivedAt);
    expect(timing!.mapPostedAt).toBeGreaterThanOrEqual(timing!.firstPostedAt!);
  });

  it("skips edits when only the update time changed", async () => {
    await notify(quakeEvent());
    await notify(quakeEvent({ updatedAt: 999_999 }));
    expect(channels.a!.messages.edit).not.toHaveBeenCalled();
  });

  it("keeps notifying other guilds when one fails", async () => {
    await enable("guild-b", "b");
    channels.a!.send.mockRejectedValueOnce(new Error("missing access"));
    await notify(quakeEvent());
    expect(channels.b!.send).toHaveBeenCalledTimes(1);
  });

  it("recreates a deleted message but does not repost on a transient error", async () => {
    await notify(quakeEvent());

    channels.a!.messages.edit.mockRejectedValueOnce(new Error("timeout"));
    await notify(quakeEvent({ magnitude: 4.3 }));
    expect(channels.a!.send).toHaveBeenCalledTimes(1);

    const unknownMessage = new DiscordAPIError(
      { code: 10008, message: "Unknown Message" }, 10008, 404, "PATCH", "https://discord.test", {}
    );
    channels.a!.messages.edit.mockRejectedValueOnce(unknownMessage);
    await notify(quakeEvent({ magnitude: 4.3 }));
    expect(channels.a!.send).toHaveBeenCalledTimes(2);
  });

  it("posts to the new channel after the destination changes", async () => {
    await notify(quakeEvent());
    await enable("guild-a", "b");
    await notify(quakeEvent({ magnitude: 4.3 }));
    expect(channels.b!.send).toHaveBeenCalledTimes(1);
  });

  it("replies once when a shown quake becomes a warning, and once when it is cancelled", async () => {
    await notify(quakeEvent({ status: "suspected" }));
    await notify(quakeEvent({ status: "warning", eew }));
    await notify(quakeEvent({ status: "warning", eew: { ...eew, serial: 2 } }));
    expect(channels.a!.send).toHaveBeenCalledTimes(2);
    expect(channels.a!.send).toHaveBeenLastCalledWith(
      expect.objectContaining({
        content: expect.stringContaining("発表されました"),
        reply: expect.objectContaining({ messageReference: "a-message-1" })
      })
    );

    const cancelled = quakeEvent({ status: "cancelled", eew: { ...eew, cancelled: true } });
    await notify(cancelled);
    await notify({ ...cancelled, updatedAt: 5 });
    expect(channels.a!.send).toHaveBeenCalledTimes(3);
    expect(channels.a!.messages.edit).toHaveBeenCalledTimes(3);
  });

  it("does not repeat the warning reply when the following edit fails", async () => {
    await notify(quakeEvent({ status: "suspected" }));
    channels.a!.messages.edit.mockRejectedValueOnce(new Error("timeout"));
    await notify(quakeEvent({ status: "warning", eew }));
    await notify(quakeEvent({ status: "warning", eew }));
    expect(channels.a!.send).toHaveBeenCalledTimes(2);
    expect(channels.a!.messages.edit).toHaveBeenCalledTimes(2);
  });

  it("applies the threshold to new notifications but lets warnings through", async () => {
    await settings.save({ ...(await settings.load("guild-a")), thresholdIntensity: 40 });
    await notify(quakeEvent({ maxIntensity: 30 }));
    expect(channels.a!.send).not.toHaveBeenCalled();
    await notify(quakeEvent({ status: "warning", maxIntensity: null, eew }));
    expect(channels.a!.send).toHaveBeenCalledTimes(1);
  });

  it("never announces something already withdrawn", async () => {
    await notify(quakeEvent({ status: "withdrawn" }));
    expect(channels.a!.send).not.toHaveBeenCalled();
  });

  it("sends shaking alerts by their own setting, whatever the threshold", async () => {
    await settings.save({ ...(await settings.load("guild-a")), thresholdIntensity: 40 });
    await enable("guild-b", "b");
    await settings.save({ ...(await settings.load("guild-b")), notifyShaking: false });
    await notify(quakeEvent({ status: "suspected", maxIntensity: null }));
    expect(channels.a!.send).toHaveBeenCalledTimes(1);
    expect(channels.b!.send).not.toHaveBeenCalled();

    await notify(quakeEvent({ status: "detected", maxIntensity: 30 }));
    expect(channels.a!.messages.edit).toHaveBeenCalledTimes(1);
    expect(channels.b!.send).toHaveBeenCalledTimes(1);
  });

  it("replies when a tsunami alert is raised or lifted, but not when it is lowered", async () => {
    const send = async (issuedAt: number, grade: TsunamiGrade, cancelled = false) => {
      const areas = [{ name: "福島県", grade, arrival: { time: null, condition: null }, height: null }];
      await service.notifyTsunami({ id: "tsunami:1", issuedAt, cancelled, areas, updatedAt: 1 } satisfies TsunamiEvent);
      await service.idle();
    };
    const replies = () => channels.a!.send.mock.calls.length - 1;

    await send(1, "watch");
    await send(2, "major");
    expect(replies()).toBe(1);
    await send(3, "watch");
    expect(replies()).toBe(1);
    await send(4, "watch", true);
    expect(replies()).toBe(2);
    expect(channels.a!.messages.edit).toHaveBeenCalledTimes(3);
  });

  it("follows the tsunami setting regardless of the intensity threshold", async () => {
    await settings.save({ ...(await settings.load("guild-a")), thresholdIntensity: 70 });
    await enable("guild-b", "b");
    await settings.save({ ...(await settings.load("guild-b")), notifyTsunami: false });
    const areas = [{ name: "福島県", grade: "watch" as const, arrival: { time: null, condition: null }, height: null }];
    await service.notifyTsunami({ id: "tsunami:1", issuedAt: 1, cancelled: false, areas, updatedAt: 1 });
    await service.idle();
    expect(channels.a!.send).toHaveBeenCalledTimes(1);
    expect(channels.b!.send).not.toHaveBeenCalled();
  });

  it("tells the owner once about a lost channel, and again only after it worked", async () => {
    isReachable = false;
    await notify(quakeEvent({ id: "1" }));
    await notify(quakeEvent({ id: "2" }));
    expect(owner.send).toHaveBeenCalledTimes(1);

    isReachable = true;
    await notify(quakeEvent({ id: "3" }));
    expect((await settings.load("guild-a")).deliveryFailedAt).toBeNull();

    isReachable = false;
    owner.send.mockRejectedValueOnce(new Error("closed"));
    await notify(quakeEvent({ id: "4" }));
    expect(systemChannel.send).toHaveBeenCalledTimes(1);
  });

  it("does not report temporary failures", async () => {
    channels.a!.send.mockRejectedValueOnce(new Error("timeout"));
    await notify(quakeEvent());
    expect(owner.send).not.toHaveBeenCalled();
  });

  it("shows the place and intensity when asked for the latest quake", async () => {
    renderMap.mockResolvedValue(Buffer.from("map"));
    const event = quakeEvent({ hypocenterName: "神奈川県東部", intensities: { 神奈川: 30 } });
    const { content, files } = await service.renderQuake(event, "ja");
    expect(content).toContain("神奈川県東部で地震　最大震度3");
    expect(files[0]?.description).toContain("神奈川県東部で地震");
  });

  it("draws a quake once however many people ask for it", async () => {
    renderMap.mockResolvedValue(Buffer.from("map"));
    const event = quakeEvent({ intensities: { 神奈川: 30 } });
    await Promise.all([service.renderQuake(event, "ja"), service.renderQuake(event, "ja", ["神奈川"])]);
    expect(renderMap).toHaveBeenCalledTimes(1);
    await service.renderQuake({ ...event, updatedAt: 2 }, "ja");
    expect(renderMap).toHaveBeenCalledTimes(2);
  });

  describe("role mentions", () => {
    const pings = () =>
      (channels.a!.send.mock.calls as unknown as [{ content: string; allowedMentions: { roles?: string[] } }][])
        .map(([payload]) => payload)
        .filter(({ allowedMentions }) => allowedMentions.roles?.includes("role"));

    beforeEach(async () => {
      await settings.save({ ...(await settings.load("guild-a")), mentionRoleId: "role" });
    });

    it("pings once, on the update that reaches the threshold", async () => {
      await notify(quakeEvent({ maxIntensity: 30 }));
      expect(pings()).toHaveLength(0);
      await notify(quakeEvent({ maxIntensity: 50 }));
      await notify(quakeEvent({ maxIntensity: 55 }));
      expect(pings()).toHaveLength(1);
      expect(pings()[0]?.content).toContain("<@&role>");
      expect(channels.a!.send).toHaveBeenCalledTimes(2);
    });

    it("pings with the first message when it is already strong enough", async () => {
      await notify(quakeEvent({ maxIntensity: 50 }));
      await notify(quakeEvent({ maxIntensity: 60 }));
      expect(pings()).toHaveLength(1);
      expect(channels.a!.send).toHaveBeenCalledTimes(1);
    });

    it("uses the intensity in the chosen regions", async () => {
      await settings.save({ ...(await settings.load("guild-a")), regions: ["東京"] });
      await notify(quakeEvent({ maxIntensity: 50, intensities: { 東京: 20, 茨城: 50 } }));
      expect(channels.a!.send).toHaveBeenCalledTimes(1);
      expect(pings()).toHaveLength(0);
    });

    it("pings for tsunami warnings and upgrades, but not for advisories or when lifted", async () => {
      const send = async (issuedAt: number, grade: TsunamiGrade, cancelled = false) => {
        const areas = [{ name: "福島県", grade, arrival: { time: null, condition: null }, height: null }];
        await service.notifyTsunami({ id: "tsunami:1", issuedAt, cancelled, areas, updatedAt: 1 });
        await service.idle();
        return pings().length;
      };
      expect(await send(1, "watch")).toBe(0);
      expect(await send(2, "warning")).toBe(1);
      expect(await send(3, "major")).toBe(2);
      expect(await send(4, "major", true)).toBe(2);
    });
  });
});
