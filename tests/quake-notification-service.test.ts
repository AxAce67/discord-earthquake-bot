import { beforeEach, describe, expect, it, vi } from "vitest";
import pino from "pino";
import { ChannelType, DiscordAPIError, type Client } from "discord.js";
import { createDatabase } from "../src/storage/database.js";
import { GuildSettingsRepository, QuakeNotificationRepository } from "../src/storage/repositories.js";
import { QuakeNotificationService } from "../src/services/quake-notification-service.js";
import type { QuakeEvent } from "../src/types/quake.js";
import { quakeEvent } from "./fixtures.js";

function fakeChannel(id: string) {
  let sent = 0;
  return {
    type: ChannelType.GuildText,
    send: vi.fn(async () => ({ id: `${id}-message-${++sent}` })),
    messages: { edit: vi.fn(async () => undefined) }
  };
}

describe("QuakeNotificationService", () => {
  let channels: Record<string, ReturnType<typeof fakeChannel>>;
  let service: QuakeNotificationService;
  let settings: GuildSettingsRepository;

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
      notifyShaking: true,
      imageMode: "yahoo_best_effort",
      updatedAt: 1
    });

  beforeEach(async () => {
    const database = await createDatabase(":memory:");
    settings = new GuildSettingsRepository(database);
    channels = { a: fakeChannel("a"), b: fakeChannel("b") };
    const client = { channels: { fetch: async (id: string) => channels[id] } } as unknown as Client;
    service = new QuakeNotificationService(
      client,
      settings,
      new QuakeNotificationRepository(database),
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
});
