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
import type { QuakeEvent, QuakeNotificationRecord } from "../types/quake.js";
import { buildQuakeEmbed } from "../ui/quake-embed.js";
import { KeyedQueue, forEachConcurrent } from "../utils/async.js";

const GUILD_CONCURRENCY = 10;

export interface QuakeNotificationExtras {
  imageUrl: string | null;
  sourceUrl: string | null;
}

function isSendableChannel(channel: unknown): channel is TextChannel {
  return !!channel && typeof channel === "object" && "type" in channel && channel.type === ChannelType.GuildText;
}

function determineUpdateReason(
  event: QuakeEvent,
  existing: QuakeNotificationRecord | null,
  imageUrl: string | null
): string {
  if (!existing) {
    return "初報";
  }

  if (imageUrl && existing.imageUrl !== imageUrl) {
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

/** 毎回変わる更新時刻と更新理由を除いて比較し、見た目が同じ編集を省く。 */
function hashVisibleContent(event: QuakeEvent, imageUrl: string | null, sourceUrl: string | null): string {
  const { timestamp: _timestamp, ...content } = buildQuakeEmbed(event, imageUrl, "-", sourceUrl).toJSON();
  return createHash("sha256").update(JSON.stringify(content)).digest("hex");
}

export class QuakeNotificationService {
  private readonly queue = new KeyedQueue();

  constructor(
    private readonly client: Client,
    private readonly settings: GuildSettingsRepository,
    private readonly notifications: QuakeNotificationRepository,
    private readonly logger: pino.Logger
  ) {}

  /** 同じ地震の通知は順番に処理する。二重送信と、古い内容での上書きを防ぐため。 */
  notify(event: QuakeEvent, extras: QuakeNotificationExtras = { imageUrl: null, sourceUrl: null }): Promise<void> {
    return this.queue.run(event.id, () => this.notifyGuilds(event, extras));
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
      createdAt: now,
      updatedAt: now
    };

    await channel.send({ embeds: [buildQuakeEmbed(event, null)] });
  }

  private async notifyGuilds(event: QuakeEvent, extras: QuakeNotificationExtras): Promise<void> {
    const [guildSettings, records] = await Promise.all([
      this.settings.listEnabled(),
      this.notifications.listByEvent(event.id)
    ]);
    const recordsByGuild = new Map(records.map((record) => [record.guildId, record]));

    await forEachConcurrent(guildSettings, GUILD_CONCURRENCY, async ({ guildId, channelId, thresholdIntensity }) => {
      if (!channelId || (event.maxIntensity ?? 0) < thresholdIntensity) {
        return;
      }

      try {
        await this.sendOrUpdate(guildId, channelId, event, recordsByGuild.get(guildId) ?? null, extras);
      } catch (error) {
        // 1 サーバーの失敗で、他のサーバーへの通知を止めない。
        this.logger.error({ err: error, guildId, channelId, eventId: event.id }, "Failed to deliver quake notification");
      }
    });
  }

  private async sendOrUpdate(
    guildId: string,
    channelId: string,
    event: QuakeEvent,
    existing: QuakeNotificationRecord | null,
    extras: QuakeNotificationExtras
  ): Promise<void> {
    const imageUrl = extras.imageUrl ?? existing?.imageUrl ?? null;
    const sourceUrl = extras.sourceUrl ?? existing?.sourceUrl ?? null;
    const renderHash = hashVisibleContent(event, imageUrl, sourceUrl);
    if (existing?.lastRenderHash === renderHash) {
      return;
    }

    const channel = await this.client.channels.fetch(channelId).catch(() => null);
    if (!isSendableChannel(channel)) {
      this.logger.warn({ guildId, channelId }, "Configured quake notification channel is not sendable");
      return;
    }

    const updateReason = determineUpdateReason(event, existing, extras.imageUrl);
    const embed = buildQuakeEmbed(event, imageUrl, updateReason, sourceUrl);
    const edited = existing?.channelId === channelId && (await this.tryEdit(channel, existing.messageId, embed));
    const messageId = edited ? existing.messageId : (await channel.send({ embeds: [embed] })).id;

    await this.notifications.save({
      eventId: event.id,
      guildId,
      channelId,
      messageId,
      lastRenderHash: renderHash,
      imageUrl,
      sourceUrl,
      imageStatus: imageUrl ? "attached" : (existing?.imageStatus ?? "pending"),
      updatedAt: Date.now()
    });
    this.logger.info(
      { guildId, eventId: event.id, messageId },
      edited ? "Updated quake notification" : existing ? "Recreated quake notification" : "Sent quake notification"
    );
  }

  /** メッセージが削除済みなら false。一時的なエラーは再送による重複を避けるため、そのまま投げる。 */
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
