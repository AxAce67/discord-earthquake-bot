import { beforeEach, describe, expect, it, vi } from "vitest";
import pino from "pino";
import { ChannelType, DiscordAPIError, type Client } from "discord.js";
import { createDatabase } from "../src/storage/database.js";
import { GuildSettingsRepository, QuakeNotificationRepository } from "../src/storage/repositories.js";
import { QuakeNotificationService } from "../src/services/quake-notification-service.js";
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

  const enable = (guildId: string, channelId: string) =>
    settings.save({
      guildId,
      channelId,
      enabled: true,
      thresholdIntensity: 0,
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

  it("sends once and edits when concurrent updates arrive", async () => {
    await Promise.all([service.notify(quakeEvent()), service.notify(quakeEvent({ magnitude: 4.3 }))]);
    expect(channels.a!.send).toHaveBeenCalledTimes(1);
    expect(channels.a!.messages.edit).toHaveBeenCalledTimes(1);
  });

  it("skips edits when only the update time changed", async () => {
    await service.notify(quakeEvent());
    await service.notify(quakeEvent({ updatedAt: 999_999 }));
    expect(channels.a!.messages.edit).not.toHaveBeenCalled();
  });

  it("keeps notifying other guilds when one fails", async () => {
    await enable("guild-b", "b");
    channels.a!.send.mockRejectedValueOnce(new Error("missing access"));
    await service.notify(quakeEvent());
    expect(channels.b!.send).toHaveBeenCalledTimes(1);
  });

  it("recreates a deleted message but does not repost on a transient error", async () => {
    await service.notify(quakeEvent());

    channels.a!.messages.edit.mockRejectedValueOnce(new Error("timeout"));
    await service.notify(quakeEvent({ magnitude: 4.3 }));
    expect(channels.a!.send).toHaveBeenCalledTimes(1);

    const unknownMessage = new DiscordAPIError(
      { code: 10008, message: "Unknown Message" }, 10008, 404, "PATCH", "https://discord.test", {}
    );
    channels.a!.messages.edit.mockRejectedValueOnce(unknownMessage);
    await service.notify(quakeEvent({ magnitude: 4.3 }));
    expect(channels.a!.send).toHaveBeenCalledTimes(2);
  });

  it("posts to the new channel after the destination changes", async () => {
    await service.notify(quakeEvent());
    await enable("guild-a", "b");
    await service.notify(quakeEvent({ magnitude: 4.3 }));
    expect(channels.b!.send).toHaveBeenCalledTimes(1);
  });
});
