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
import type { GuildQuakeSettings, QuakeEvent } from "../types/quake.js";
import type { TsunamiEvent } from "../types/tsunami.js";
import { buildQuakeEmbed } from "../ui/quake-embed.js";
import { KeyedQueue } from "../utils/async.js";
import { DeliveryQueue } from "../utils/delivery-queue.js";
import { createQuakeNotice, createTsunamiNotice, type Notice } from "./notices.js";

const DELIVERY_CONCURRENCY = 20;
const PRIORITY = { update: 0, first: 1, alert: 2 } as const;

interface Delivery {
  settings: GuildQuakeSettings;
  channelId: string;
  notice: Notice;
}

function isSendableChannel(channel: unknown): channel is TextChannel {
  return !!channel && typeof channel === "object" && "type" in channel && channel.type === ChannelType.GuildText;
}

export class QuakeNotificationService {
  private readonly publishQueue = new KeyedQueue();
  private readonly deliveries = new DeliveryQueue<Delivery>(
    DELIVERY_CONCURRENCY,
    (delivery) => this.deliver(delivery),
    (error, { settings, channelId, notice }) =>
      this.logger.error({ err: error, guildId: settings.guildId, channelId, noticeId: notice.id }, "Failed to deliver notification")
  );

  constructor(
    private readonly client: Client,
    private readonly settings: GuildSettingsRepository,
    private readonly notifications: QuakeNotificationRepository,
    private readonly logger: pino.Logger
  ) {}

  notify(event: QuakeEvent): Promise<void> {
    return this.publish(createQuakeNotice(event));
  }

  notifyTsunami(tsunami: TsunamiEvent): Promise<void> {
    return this.publish(createTsunamiNotice(tsunami));
  }

  idle(): Promise<void> {
    return this.deliveries.idle();
  }

  async sendTestNotification(channel: TextChannel): Promise<void> {
    const now = Date.now();
    const event: QuakeEvent = {
      id: "test-event",
      canonicalEventId: "test-event",
      jmaEventId: null,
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
      intensities: {},
      lastIssuedAt: now,
      imageUrl: null,
      sourceUrl: null,
      createdAt: now,
      updatedAt: now
    };

    await channel.send({ embeds: [buildQuakeEmbed(event, "テスト")] });
  }

  private publish(notice: Notice): Promise<void> {
    return this.publishQueue.run(notice.id, () => this.enqueue(notice));
  }

  private async enqueue(notice: Notice): Promise<void> {
    const [guildSettings, records] = await Promise.all([
      this.settings.listEnabled(),
      this.notifications.listByEvent(notice.id)
    ]);
    const recordsByGuild = new Map(records.map((record) => [record.guildId, record]));

    for (const settings of guildSettings) {
      const { guildId, channelId } = settings;
      const key = `${notice.id}:${guildId}`;
      const record = recordsByGuild.get(guildId);
      // Keep updating anything already sent, even if the settings would no longer select it.
      const isTracked = record !== undefined || this.deliveries.has(key);
      if (!channelId || (!isTracked && !notice.isWanted(settings))) {
        continue;
      }

      const isAlert = notice.isUrgent || (record && notice.nextAlert(record.alertState, settings) !== null);
      const priority = isAlert ? PRIORITY.alert : record ? PRIORITY.update : PRIORITY.first;
      this.deliveries.push(key, { settings, channelId, notice }, priority);
    }
  }

  private async deliver({ settings, channelId, notice }: Delivery): Promise<void> {
    const { guildId } = settings;
    const existing = await this.notifications.load(notice.id, guildId);
    if (!existing && !notice.canStart) {
      return;
    }

    const alert = existing ? notice.nextAlert(existing.alertState, settings) : null;
    const isUnchanged = existing?.lastRenderHash === notice.fingerprint;
    if (isUnchanged && !alert) {
      return;
    }

    const channel = await this.client.channels.fetch(channelId).catch(() => null);
    if (!isSendableChannel(channel)) {
      this.logger.warn({ guildId, channelId }, "Configured notification channel is not sendable");
      return;
    }

    const isSameChannel = existing?.channelId === channelId;
    if (existing && alert && isSameChannel) {
      // Reply and record it before editing, so a failed edit cannot repeat the alert.
      await channel.send({
        content: alert.message,
        reply: { messageReference: existing.messageId, failIfNotExists: false },
        allowedMentions: { parse: [], repliedUser: false }
      });
      existing.alertState = alert.state;
      await this.notifications.save(existing);
      if (isUnchanged) {
        return;
      }
    }

    const embed = notice.render(existing);
    const edited = isSameChannel && (await this.tryEdit(channel, existing.messageId, embed));
    const messageId = edited ? existing.messageId : (await channel.send({ embeds: [embed] })).id;

    await this.notifications.save({
      eventId: notice.id,
      guildId,
      channelId,
      messageId,
      lastRenderHash: notice.fingerprint,
      imageUrl: notice.imageUrl,
      sourceUrl: notice.sourceUrl,
      imageStatus: notice.imageUrl ? "attached" : "pending",
      alertState: notice.settledState(existing?.alertState ?? "none", settings),
      updatedAt: Date.now()
    });
    this.logger.info(
      { guildId, noticeId: notice.id, messageId },
      edited ? "Updated notification" : existing ? "Recreated notification" : "Sent notification"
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
