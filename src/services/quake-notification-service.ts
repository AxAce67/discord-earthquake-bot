import type pino from "pino";
import {
  DiscordAPIError,
  RESTJSONErrorCodes,
  type Client
} from "discord.js";
import { GuildSettingsRepository, QuakeNotificationRepository } from "../storage/repositories.js";
import type { AlertState, GuildQuakeSettings, Language, NotificationRecord, QuakeEvent } from "../types/quake.js";
import type { TsunamiEvent } from "../types/tsunami.js";
import { MAP_FILE_NAME, type NoticeMessage } from "../ui/format.js";
import { buildTestMessage, createTestEvent } from "../ui/quake-message.js";
import { KeyedQueue, resolveWithin } from "../utils/async.js";
import { DeliveryQueue } from "../utils/delivery-queue.js";
import { canAttachFiles, isNotificationChannel, type NotificationChannel } from "./channel-access.js";
import { DeliveryFailureReporter } from "./delivery-failure-reporter.js";
import { TimingRecorder, type Arrival, type DeliveryTiming } from "./delivery-timing.js";
import { createQuakeNotice, createTsunamiNotice, type Notice } from "./notices.js";

const DELIVERY_CONCURRENCY = 20;
/** Updates wait briefly so that text and map change together. */
const MAP_WAIT_MS = 1500;
const PRIORITY = { update: 0, first: 1, alert: 2 } as const;

export interface MapRenderers {
  quake(event: QuakeEvent, language: Language, isTest?: boolean): Promise<Buffer | null>;
  tsunami(tsunami: TsunamiEvent, language: Language): Promise<Buffer | null>;
}

interface Delivery {
  settings: GuildQuakeSettings;
  channelId: string;
  notice: Notice;
  timing?: DeliveryTiming | undefined;
  /** Set when the text is already out and only the map is missing. */
  isFollowUp?: boolean;
}

interface Reply {
  state: AlertState;
  message: string;
  mentions: boolean;
}

const RECENT_MAPS = 20;
const ALT_LIMIT = 1024;
const mapFiles = (map: Buffer | null, { alt, content }: NoticeMessage) =>
  map ? [{ attachment: map, name: MAP_FILE_NAME, description: (alt ?? content).replaceAll("*", "").slice(0, ALT_LIMIT) }] : [];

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
  private readonly recentMaps = new Map<string, Promise<Buffer | null>>();
  private readonly followUps = new Set<Promise<void>>();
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
    private readonly maps: MapRenderers,
    private readonly timings: TimingRecorder,
    private readonly logger: pino.Logger
  ) {}

  notify(event: QuakeEvent, arrival?: Arrival): Promise<void> {
    return this.publish(this.createNotice(event), arrival);
  }

  notifyTsunami(tsunami: TsunamiEvent, arrival?: Arrival): Promise<void> {
    const render = (language: Language) => this.draw(tsunami.id, () => this.maps.tsunami(tsunami, language));
    return this.publish(createTsunamiNotice(tsunami, render), arrival);
  }

  async idle(): Promise<void> {
    await this.deliveries.idle();
    while (this.followUps.size > 0) {
      await Promise.all(this.followUps);
      await this.deliveries.idle();
    }
  }

  /** The message as servers see it, for replying to a command. */
  async renderQuake(event: QuakeEvent, language: Language, regions: string[] = []) {
    const { drawMap, view } = this.createNotice(event);
    const map = (drawMap && (await this.drawOnce(`${event.id}:${event.updatedAt}:${language}`, () => drawMap(language)))) ?? null;
    const { message } = view({ language, regions }, map);
    return { ...message, files: mapFiles(map, message) };
  }

  /** Many people ask for the same quake at once. */
  private async drawOnce(key: string, draw: () => Promise<Buffer | null>): Promise<Buffer | null> {
    const recent = this.recentMaps.get(key);
    if (recent) {
      return recent;
    }
    const drawing = draw();
    this.recentMaps.set(key, drawing);
    const [oldest] = this.recentMaps.keys();
    if (oldest !== undefined && this.recentMaps.size > RECENT_MAPS) {
      this.recentMaps.delete(oldest);
    }
    const map = await drawing;
    if (!map) {
      this.recentMaps.delete(key);
    }
    return map;
  }

  private createNotice(event: QuakeEvent): Notice {
    return createQuakeNotice(event, (language) => this.draw(event.id, () => this.maps.quake(event, language)));
  }

  async sendTestNotification(channel: NotificationChannel, language: Language): Promise<void> {
    const event = createTestEvent(language);
    const map = canAttachFiles(channel) ? await this.draw(event.id, () => this.maps.quake(event, language, true)) : null;
    const message = buildTestMessage(event, language, map !== null);
    await channel.send({
      ...message,
      files: mapFiles(map, message),
      allowedMentions: NO_MENTIONS
    });
  }

  private async draw(id: string, render: () => Promise<Buffer | null>): Promise<Buffer | null> {
    const startedAt = performance.now();
    try {
      const map = await render();
      this.logger.info({ id, bytes: map?.length ?? 0, ms: Math.round(performance.now() - startedAt) }, "Drew map");
      return map;
    } catch (error) {
      this.logger.error({ err: error, id }, "Failed to draw map");
      return null;
    }
  }

  private publish(notice: Notice, arrival?: Arrival): Promise<void> {
    return this.publishQueue.run(notice.id, () => this.enqueue(notice, arrival));
  }

  private async enqueue(notice: Notice, arrival?: Arrival): Promise<void> {
    const timing = arrival && this.timings.start(notice.id, arrival);
    const [guildSettings, records] = await Promise.all([
      this.settings.listEnabled(),
      this.notifications.listByEvent(notice.id)
    ]);
    const recordsByGuild = new Map(records.map((record) => [record.guildId, record]));
    const updates: [key: string, delivery: Delivery][] = [];

    for (const settings of guildSettings) {
      const { guildId, channelId } = settings;
      const key = `${notice.id}:${guildId}`;
      const record = recordsByGuild.get(guildId);
      // Keep updating anything already sent, even if the settings would no longer select it.
      const isTracked = record !== undefined || this.deliveries.has(key);
      if (!channelId || (!isTracked && !notice.isWanted(settings))) {
        continue;
      }

      const isAlert = record ? planReply(notice, settings, record) !== null : notice.isUrgent;
      const delivery = { settings, channelId, notice, timing };
      if (record && !isAlert) {
        updates.push([key, delivery]);
      } else {
        this.deliveries.push(key, delivery, isAlert ? PRIORITY.alert : PRIORITY.first);
      }
    }

    // Waiting here rather than while delivering keeps the queue free for urgent messages.
    const languages = new Set(updates.map(([, { settings }]) => settings.language));
    await Promise.all([...languages].map((language) => notice.drawMap && resolveWithin(notice.drawMap(language), MAP_WAIT_MS)));
    for (const [key, delivery] of updates) {
      this.deliveries.push(key, delivery, notice.isUrgent ? PRIORITY.alert : PRIORITY.update);
    }
    if (timing) {
      void this.idle()
        .then(() => this.timings.save(timing))
        .catch((error: unknown) => this.logger.warn({ err: error }, "Failed to record delivery times"));
    }
  }

  private async deliver(delivery: Delivery): Promise<void> {
    const { settings, channelId, notice, timing, isFollowUp = false } = delivery;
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
      this.timings.markPosted(timing, false, false);
      existing.alertState = reply.state;
      existing.mentioned ||= reply.mentions;
      await this.notifications.save(existing);
    }

    const drawing = canAttachFiles(channel) ? notice.drawMap?.(language) : undefined;
    // Never waits: a map that is not ready yet follows in an edit.
    const drawn = drawing && (await resolveWithin(drawing, 0));
    const map = drawn ?? null;
    if (drawing && drawn === undefined && !isFollowUp) {
      this.followUpWhenDrawn(drawing, delivery);
    }
    const { message, fingerprint } = notice.view(settings, map);
    if (isSameChannel && existing.lastRenderHash === fingerprint) {
      return;
    }

    const edited = isSameChannel && (await this.tryEdit(channel, existing, settings, message, map));
    const mentions = !edited && !existing?.mentioned && notice.mentionText(settings) !== null;
    const messageId = edited
      ? existing.messageId
      : (await channel.send({ ...message, ...withMention(message.content, settings, mentions), files: mapFiles(map, message) })).id;

    // A reply already carried the news, so the edit after it only counts for the map.
    this.timings.markPosted(timing, map !== null, isFollowUp || (reply !== null && isSameChannel));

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
    if (settings.deliveryFailedAt !== null) {
      await this.settings.clearDeliveryFailure(guildId);
    }
    this.logger.info(
      { guildId, noticeId: notice.id, messageId },
      edited ? "Updated notification" : existing ? "Recreated notification" : "Sent notification"
    );
  }

  private followUpWhenDrawn(drawing: Promise<Buffer | null>, delivery: Delivery): void {
    const key = `${delivery.notice.id}:${delivery.settings.guildId}`;
    const followUp = drawing.then((map) => {
      this.followUps.delete(followUp);
      if (map) {
        this.deliveries.pushIfAbsent(key, { ...delivery, isFollowUp: true }, PRIORITY.update);
      }
    });
    this.followUps.add(followUp);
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
        files: mapFiles(map, message)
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
