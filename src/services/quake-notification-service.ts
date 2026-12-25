import type pino from "pino";
import {
  DiscordAPIError,
  RESTJSONErrorCodes,
  type Client
} from "discord.js";
import { GuildSettingsRepository, QuakeNotificationRepository } from "../storage/repositories.js";
import type { GuildQuakeSettings, QuakeEvent } from "../types/quake.js";
import type { TsunamiEvent } from "../types/tsunami.js";
import type { NoticeMessage } from "../ui/format.js";
import { buildTestMessage } from "../ui/quake-message.js";
import { KeyedQueue } from "../utils/async.js";
import { DeliveryQueue } from "../utils/delivery-queue.js";
import { isNotificationChannel, type NotificationChannel } from "./channel-access.js";
import { DeliveryFailureReporter } from "./delivery-failure-reporter.js";
import { createQuakeNotice, createTsunamiNotice, type Notice } from "./notices.js";

const DELIVERY_CONCURRENCY = 20;
const PRIORITY = { update: 0, first: 1, alert: 2 } as const;

interface Delivery {
  settings: GuildQuakeSettings;
  channelId: string;
  notice: Notice;
}

const NO_MENTIONS = { parse: [] };

export class QuakeNotificationService {
  private readonly publishQueue = new KeyedQueue();
  private readonly deliveries = new DeliveryQueue<Delivery>(
    DELIVERY_CONCURRENCY,
    (delivery) => this.deliver(delivery),
    (error, { settings: { guildId }, channelId, notice }) => {
      this.logger.error({ err: error, guildId, channelId, noticeId: notice.id }, "Failed to deliver notification");
      void this.failures.report(guildId, channelId);
    }
  );

  constructor(
    private readonly client: Client,
    private readonly settings: GuildSettingsRepository,
    private readonly notifications: QuakeNotificationRepository,
    private readonly failures: DeliveryFailureReporter,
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

  async sendTestNotification(channel: NotificationChannel): Promise<void> {
    await channel.send({ ...buildTestMessage(), allowedMentions: NO_MENTIONS });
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
    if (!isNotificationChannel(channel)) {
      this.logger.warn({ guildId, channelId }, "Configured notification channel is not sendable");
      await this.failures.report(guildId, channelId);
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

    const edited = isSameChannel && (await this.tryEdit(channel, existing.messageId, notice.message));
    const messageId = edited
      ? existing.messageId
      : (await channel.send({ ...notice.message, allowedMentions: NO_MENTIONS })).id;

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
    if (settings.deliveryFailedAt !== null) {
      await this.settings.clearDeliveryFailure(guildId);
    }
    this.logger.info(
      { guildId, noticeId: notice.id, messageId },
      edited ? "Updated notification" : existing ? "Recreated notification" : "Sent notification"
    );
  }

  /** Returns false only if the message was deleted; reposting on other errors would duplicate it. */
  private async tryEdit(channel: NotificationChannel, messageId: string, message: NoticeMessage): Promise<boolean> {
    try {
      await channel.messages.edit(messageId, { ...message, allowedMentions: NO_MENTIONS });
      return true;
    } catch (error) {
      if (error instanceof DiscordAPIError && error.code === RESTJSONErrorCodes.UnknownMessage) {
        return false;
      }
      throw error;
    }
  }
}
