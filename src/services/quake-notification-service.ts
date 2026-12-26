import type pino from "pino";
import {
  DiscordAPIError,
  RESTJSONErrorCodes,
  type Client
} from "discord.js";
import { GuildSettingsRepository, QuakeNotificationRepository } from "../storage/repositories.js";
import type { AlertState, GuildQuakeSettings, Language, NotificationRecord, QuakeEvent } from "../types/quake.js";
import type { TsunamiEvent } from "../types/tsunami.js";
import type { NoticeMessage } from "../ui/format.js";
import { MAP_FILE_NAME, buildTestMessage, createTestEvent } from "../ui/quake-message.js";
import { KeyedQueue, resolveWithin } from "../utils/async.js";
import { DeliveryQueue } from "../utils/delivery-queue.js";
import { canAttachFiles, isNotificationChannel, type NotificationChannel } from "./channel-access.js";
import { DeliveryFailureReporter } from "./delivery-failure-reporter.js";
import { createQuakeNotice, createTsunamiNotice, type MapRenderer, type Notice } from "./notices.js";

const DELIVERY_CONCURRENCY = 20;
/** Updates wait briefly so that text and map change together. */
const MAP_WAIT_MS = 1500;
const FOLLOW_UP_MAP_WAIT_MS = 15_000;
const PRIORITY = { update: 0, first: 1, alert: 2 } as const;

interface Delivery {
  settings: GuildQuakeSettings;
  channelId: string;
  notice: Notice;
  /** Set when the text is already out and only the map is missing. */
  isFollowUp?: boolean;
}

interface Reply {
  state: AlertState;
  message: string;
  mentions: boolean;
}

const mapFiles = (map: Buffer | null) => (map ? [{ attachment: map, name: MAP_FILE_NAME }] : []);

const NO_MENTIONS = { parse: [] };

/** Edits do not ping anyone, so important changes are also sent as a reply. */
function planReply(notice: Notice, settings: GuildQuakeSettings, record: NotificationRecord): Reply | null {
  const mentionText = settings.mentionRoleId ? notice.mentionText(settings) : null;
  const alert = notice.nextAlert(record.alertState, settings);
  if (alert) {
    return { ...alert, mentions: mentionText !== null && alert.state !== "cancelled" };
  }
  return mentionText !== null && !record.mentioned
    ? { state: record.alertState, message: mentionText, mentions: true }
    : null;
}

function withMention(content: string, { mentionRoleId }: GuildQuakeSettings, mentions: boolean) {
  return mentions && mentionRoleId
    ? { content: `<@&${mentionRoleId}> ${content}`, allowedMentions: { roles: [mentionRoleId], repliedUser: false } }
    : { content, allowedMentions: { ...NO_MENTIONS, repliedUser: false } };
}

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
    private readonly renderMap: (event: QuakeEvent, language: Language, isTest?: boolean) => Promise<Buffer | null>,
    private readonly logger: pino.Logger
  ) {}

  notify(event: QuakeEvent): Promise<void> {
    return this.publish(createQuakeNotice(event, this.drawSafely));
  }

  notifyTsunami(tsunami: TsunamiEvent): Promise<void> {
    return this.publish(createTsunamiNotice(tsunami));
  }

  idle(): Promise<void> {
    return this.deliveries.idle();
  }

  async sendTestNotification(channel: NotificationChannel, language: Language): Promise<void> {
    const event = createTestEvent(language);
    const map = canAttachFiles(channel) ? await this.drawSafely(event, language, true) : null;
    await channel.send({
      ...buildTestMessage(event, language, map !== null),
      files: mapFiles(map),
      allowedMentions: NO_MENTIONS
    });
  }

  private readonly drawSafely = async (
    event: QuakeEvent,
    language: Language,
    isTest = false
  ): ReturnType<MapRenderer> => {
    const startedAt = performance.now();
    try {
      const map = await this.renderMap(event, language, isTest);
      this.logger.info(
        { eventId: event.id, language, bytes: map?.length ?? 0, ms: Math.round(performance.now() - startedAt) },
        "Drew quake map"
      );
      return map;
    } catch (error) {
      this.logger.error({ err: error, eventId: event.id }, "Failed to draw quake map");
      return null;
    }
  };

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

      const isAlert = notice.isUrgent || (record && planReply(notice, settings, record) !== null);
      const priority = isAlert ? PRIORITY.alert : record ? PRIORITY.update : PRIORITY.first;
      this.deliveries.push(key, { settings, channelId, notice }, priority);
    }
  }

  private async deliver(delivery: Delivery): Promise<void> {
    const { settings, channelId, notice, isFollowUp = false } = delivery;
    const { guildId, language } = settings;
    const existing = await this.notifications.load(notice.id, guildId);
    if (!existing && !notice.canStart) {
      return;
    }

    const reply = existing ? planReply(notice, settings, existing) : null;
    const channel = await this.client.channels.fetch(channelId).catch(() => null);
    if (!isNotificationChannel(channel)) {
      this.logger.warn({ guildId, channelId }, "Configured notification channel is not sendable");
      await this.failures.report(guildId, channelId);
      return;
    }

    const isSameChannel = existing?.channelId === channelId;
    if (existing && reply && isSameChannel) {
      // Send and record it before editing, so a failed edit cannot repeat the alert.
      await channel.send({
        ...withMention(reply.message, settings, reply.mentions),
        reply: { messageReference: existing.messageId, failIfNotExists: false }
      });
      existing.alertState = reply.state;
      existing.mentioned ||= reply.mentions;
      await this.notifications.save(existing);
    }

    const drawing = canAttachFiles(channel) ? notice.drawMap?.(language) : undefined;
    let map: Buffer | null = null;
    let isMapLate = false;
    if (drawing && existing && isSameChannel) {
      const drawn = await resolveWithin(drawing, isFollowUp ? FOLLOW_UP_MAP_WAIT_MS : MAP_WAIT_MS);
      map = drawn ?? null;
      isMapLate = drawn === undefined;
    }
    const { message, fingerprint } = notice.view(language, map);
    if (isSameChannel && existing.lastRenderHash === fingerprint) {
      return;
    }

    const edited = isSameChannel && (await this.tryEdit(channel, existing, settings, message, map));
    const mentions = !edited && !existing?.mentioned && notice.mentionText(settings) !== null;
    const messageId = edited
      ? existing.messageId
      : (await channel.send({ ...message, ...withMention(message.content, settings, mentions), files: mapFiles(map) })).id;

    await this.notifications.save({
      eventId: notice.id,
      guildId,
      channelId,
      messageId,
      lastRenderHash: fingerprint,
      imageUrl: notice.imageUrl,
      sourceUrl: notice.sourceUrl,
      imageStatus: notice.imageUrl ? "attached" : "pending",
      alertState: notice.settledState(existing?.alertState ?? "none", settings),
      mentioned: (existing?.mentioned ?? false) || (mentions && settings.mentionRoleId !== null),
      updatedAt: Date.now()
    });
    if (drawing && !isFollowUp && (!edited || isMapLate)) {
      // The text never waits for a new post; the map is added right after.
      this.deliveries.pushIfAbsent(`${notice.id}:${guildId}`, { ...delivery, isFollowUp: true }, PRIORITY.update);
    }
    if (settings.deliveryFailedAt !== null) {
      await this.settings.clearDeliveryFailure(guildId);
    }
    this.logger.info(
      { guildId, noticeId: notice.id, messageId },
      edited ? "Updated notification" : existing ? "Recreated notification" : "Sent notification"
    );
  }

  /** Returns false only if the message was deleted; reposting on other errors would duplicate it. */
  private async tryEdit(
    channel: NotificationChannel,
    record: NotificationRecord,
    settings: GuildQuakeSettings,
    message: NoticeMessage,
    map: Buffer | null
  ): Promise<boolean> {
    try {
      await channel.messages.edit(record.messageId, {
        ...message,
        ...withMention(message.content, settings, record.mentioned),
        // Drops the previous map, which is out of date.
        attachments: [],
        files: mapFiles(map)
      });
      return true;
    } catch (error) {
      if (error instanceof DiscordAPIError && error.code === RESTJSONErrorCodes.UnknownMessage) {
        return false;
      }
      throw error;
    }
  }
}
