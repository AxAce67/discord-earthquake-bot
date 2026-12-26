import { beforeEach, describe, expect, it } from "vitest";
import { createDatabase } from "../src/storage/database.js";
import {
  GuildSettingsRepository,
  QuakeEventRepository,
  QuakeNotificationRepository
} from "../src/storage/repositories.js";
import { quakeEvent } from "./fixtures.js";

describe("repositories", () => {
  let settings: GuildSettingsRepository;
  let events: QuakeEventRepository;
  let notifications: QuakeNotificationRepository;

  beforeEach(async () => {
    const database = await createDatabase(":memory:");
    settings = new GuildSettingsRepository(database);
    events = new QuakeEventRepository(database);
    notifications = new QuakeNotificationRepository(database);
  });

  it("persists guild settings", async () => {
    await settings.save({
      guildId: "guild-1",
      enabled: true,
      channelId: "channel-1",
      thresholdIntensity: 0,
      regions: ["東京", "沖縄"],
      notifyShaking: false,
      notifyTsunami: false,
      notifyOverseas: false,
      mentionRoleId: "role",
      mentionThreshold: 50,
      language: "en",
      deliveryFailedAt: null,
      imageMode: "yahoo_best_effort",
      updatedAt: Date.now()
    });

    const saved = await settings.load("guild-1");
    expect(saved.channelId).toBe("channel-1");
    expect(saved.enabled).toBe(true);
    expect(saved).toMatchObject({ mentionRoleId: "role", mentionThreshold: 50, language: "en" });
    expect(saved.regions).toEqual(["東京", "沖縄"]);
    expect(saved.notifyShaking).toBe(false);
    expect(saved.notifyTsunami).toBe(false);
  });

  it("stores quake events and latest ordering", async () => {
    const now = Date.now();
    const event = quakeEvent({
      occurredAt: now,
      eew: {
        eventId: "20261225080035",
        serial: 2,
        issuedAt: now,
        cancelled: false,
        hypocenterName: null,
        latitude: null,
        longitude: null,
        areas: [{ pref: "神奈川", name: "神奈川県東部" }]
      },
      feltAreas: ["神奈川"]
    });

    await events.save(event);
    const latest = await events.listLatest(1);
    expect(await events.findByEewEventId("20261225080035")).toEqual(event);
    await events.save(quakeEvent({ id: "suspected", status: "suspected", occurredAt: now + 1 }));
    expect((await events.listLatest(5)).map(({ id }) => id)).toEqual(["event-1"]);
    expect(latest).toHaveLength(1);
    expect(latest[0]?.id).toBe("event-1");
  });

  it("persists notification records", async () => {
    await notifications.save({
      eventId: "event-1",
      guildId: "guild-1",
      channelId: "channel-1",
      messageId: "message-1",
      lastRenderHash: "hash",
      imageUrl: null,
      sourceUrl: "https://example.com/quake/1",
      imageStatus: "pending",
      alertState: "none",
      mentioned: true,
      updatedAt: Date.now()
    });

    const stored = await notifications.load("event-1", "guild-1");
    expect(stored?.messageId).toBe("message-1");
    expect(stored?.sourceUrl).toBe("https://example.com/quake/1");
  });
});
