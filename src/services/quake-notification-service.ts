import { createHash } from "node:crypto";
import type pino from "pino";
import {
  ChannelType,
  DiscordAPIError,
  RESTJSONErrorCodes,
  type Client,
  type EmbedBuilder,
  type TextChannel
} from "discord.js";
import { GuildSettingsRepository, QuakeNotificationRepository } from "../storage/repositories.js";
import type { QuakeAlertState, QuakeEvent, QuakeNotificationRecord } from "../types/quake.js";
import { hasActiveWarning } from "../domain/quake-event.js";
import { buildQuakeEmbed } from "../ui/quake-embed.js";
import { KeyedQueue } from "../utils/async.js";
import { DeliveryQueue } from "../utils/delivery-queue.js";

const DELIVERY_CONCURRENCY = 20;
/** Warnings are issued when intensity 5-lower or more is expected. */
const WARNING_INTENSITY = 45;

const PRIORITY = { update: 0, first: 1, alert: 2 } as const;

const ALERT_MESSAGES: Record<Exclude<QuakeAlertState, "none">, string> = {
  warning: "⚠️ **緊急地震速報（警報）が発表されました。強い揺れに警戒してください。**",
  cancelled: "緊急地震速報（警報）は取り消されました。"
};

interface Delivery {
  guildId: string;
  channelId: string;
  event: QuakeEvent;
}

function isSendableChannel(channel: unknown): channel is TextChannel {
  return !!channel && typeof channel === "object" && "type" in channel && channel.type === ChannelType.GuildText;
}

function determineUpdateReason(event: QuakeEvent, existing: QuakeNotificationRecord | null): string {
  if (!existing) {
    return "初報";
  }

  if (event.imageUrl && existing.imageUrl !== event.imageUrl) {
    return "画像追加";
  }

  if (event.issueType === "Destination" || event.issueType === "ScaleAndDestination") {
    return "震源更新";
  }

  if (event.status === "final" || event.issueType === "DetailScale") {
    return "詳細更新";
  }

  return "情報更新";
}

/** Ignores the timestamp and update reason, which change on every update. */
function hashVisibleContent(event: QuakeEvent): string {
  const { timestamp: _timestamp, ...content } = buildQuakeEmbed(event, "-").toJSON();
  return createHash("sha256").update(JSON.stringify(content)).digest("hex");
}

/** Edits do not ping anyone, so warnings and cancellations also need a reply. */
function nextAlert(event: QuakeEvent, current: QuakeAlertState): Exclude<QuakeAlertState, "none"> | null {
  if (hasActiveWarning(event)) {
    return current === "none" ? "warning" : null;
  }
  return event.eew?.cancelled && current === "warning" ? "cancelled" : null;
}

export class QuakeNotificationService {
  private readonly publishQueue = new KeyedQueue();
  private readonly deliveries = new DeliveryQueue<Delivery>(
    DELIVERY_CONCURRENCY,
    (delivery) => this.deliver(delivery),
    (error, { guildId, channelId, event }) =>
      this.logger.error({ err: error, guildId, channelId, eventId: event.id }, "Failed to deliver quake notification")
  );

  constructor(
    private readonly client: Client,
    private readonly settings: GuildSettingsRepository,
    private readonly notifications: QuakeNotificationRepository,
    private readonly logger: pino.Logger
  ) {}

  notify(event: QuakeEvent): Promise<void> {
    return this.publishQueue.run(event.id, () => this.enqueue(event));
  }

  idle(): Promise<void> {
    return this.deliveries.idle();
  }

  async sendTestNotification(channel: TextChannel): Promise<void> {
    const now = Date.now();
    const event: QuakeEvent = {
      id: "test-event",
      canonicalEventId: "test-event",
      temporaryEventKey: "test-event",
      sourceFirst: "p2pquake",
      occurredAt: now,
      hypocenterName: "テスト震源",
      latitude: 35,
      longitude: 139,
      depthKm: 10,
      magnitude: 4.2,
      maxIntensity: 30,
      tsunamiStatus: "None",
      issueType: "DetailScale",
      status: "final",
      rawFastPayload: "{}",
      rawAuthoritativePayload: "{}",
      sourcesSeen: ["p2pquake", "jma", "yahoo"],
      eew: null,
      feltAreas: [],
      lastIssuedAt: now,
      imageUrl: null,
      sourceUrl: null,
      createdAt: now,
      updatedAt: now
    };

    await channel.send({ embeds: [buildQuakeEmbed(event, "テスト")] });
  }

  private async enqueue(event: QuakeEvent): Promise<void> {
    const [guildSettings, records] = await Promise.all([
      this.settings.listEnabled(),
      this.notifications.listByEvent(event.id)
    ]);
    const recordsByGuild = new Map(records.map((record) => [record.guildId, record]));
    const intensity = Math.max(event.maxIntensity ?? 0, hasActiveWarning(event) ? WARNING_INTENSITY : 0);

    for (const { guildId, channelId, thresholdIntensity, notifyShaking } of guildSettings) {
      const key = `${event.id}:${guildId}`;
      const record = recordsByGuild.get(guildId);
      // Keep updating anything already sent, even below the threshold.
      const isTracked = record !== undefined || this.deliveries.has(key);
      // Shaking is reported before any intensity is known, so the threshold cannot apply to it.
      const isWanted = event.status === "suspected" ? notifyShaking : intensity >= thresholdIntensity;
      if (!channelId || (!isTracked && !isWanted)) {
        continue;
      }

      const isAlert = event.status === "warning" || nextAlert(event, record?.alertState ?? "none") !== null;
      const priority = isAlert ? PRIORITY.alert : record ? PRIORITY.update : PRIORITY.first;
      this.deliveries.push(key, { guildId, channelId, event }, priority);
    }
  }

  private async deliver({ guildId, channelId, event }: Delivery): Promise<void> {
    const existing = await this.notifications.load(event.id, guildId);
    if (!existing && (event.status === "withdrawn" || event.status === "cancelled")) {
      return;
    }

    const renderHash = hashVisibleContent(event);
    const alert = existing ? nextAlert(event, existing.alertState) : null;
    const isUnchanged = existing?.lastRenderHash === renderHash;
    if (isUnchanged && !alert) {
      return;
    }

    const channel = await this.client.channels.fetch(channelId).catch(() => null);
    if (!isSendableChannel(channel)) {
      this.logger.warn({ guildId, channelId }, "Configured quake notification channel is not sendable");
      return;
    }

    const isSameChannel = existing?.channelId === channelId;
    if (existing && alert && isSameChannel) {
      // Reply and record it before editing, so a failed edit cannot repeat the alert.
      await channel.send({
        content: ALERT_MESSAGES[alert],
        reply: { messageReference: existing.messageId, failIfNotExists: false },
        allowedMentions: { parse: [], repliedUser: false }
      });
      existing.alertState = alert;
      await this.notifications.save(existing);
      if (isUnchanged) {
        return;
      }
    }

    const embed = buildQuakeEmbed(event, determineUpdateReason(event, existing));
    const edited = isSameChannel && (await this.tryEdit(channel, existing.messageId, embed));
    const messageId = edited ? existing.messageId : (await channel.send({ embeds: [embed] })).id;

    await this.notifications.save({
      eventId: event.id,
      guildId,
      channelId,
      messageId,
      lastRenderHash: renderHash,
      imageUrl: event.imageUrl,
      sourceUrl: event.sourceUrl,
      imageStatus: event.imageUrl ? "attached" : "pending",
      alertState: hasActiveWarning(event) ? "warning" : (existing?.alertState ?? "none"),
      updatedAt: Date.now()
    });
    this.logger.info(
      { guildId, eventId: event.id, messageId, status: event.status },
      edited ? "Updated quake notification" : existing ? "Recreated quake notification" : "Sent quake notification"
    );
  }

  /** Returns false only if the message was deleted; reposting on other errors would duplicate it. */
  private async tryEdit(channel: TextChannel, messageId: string, embed: EmbedBuilder): Promise<boolean> {
    try {
      await channel.messages.edit(messageId, { embeds: [embed] });
      return true;
    } catch (error) {
      if (error instanceof DiscordAPIError && error.code === RESTJSONErrorCodes.UnknownMessage) {
        return false;
      }
      throw error;
    }
  }
}
