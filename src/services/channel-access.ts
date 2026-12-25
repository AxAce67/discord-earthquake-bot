import { ChannelType, PermissionFlagsBits, type Guild, type TextChannel } from "discord.js";

const REQUIRED_PERMISSIONS = [
  { flag: PermissionFlagsBits.ViewChannel, label: "チャンネルを見る" },
  { flag: PermissionFlagsBits.SendMessages, label: "メッセージを送信" },
  { flag: PermissionFlagsBits.EmbedLinks, label: "埋め込みリンク" },
  { flag: PermissionFlagsBits.ReadMessageHistory, label: "メッセージ履歴を読む" }
];

export type ChannelAccess = { ok: true; channel: TextChannel } | { ok: false; reason: string };

export async function checkChannelAccess(guild: Guild, channelId: string): Promise<ChannelAccess> {
  const channel = await guild.channels.fetch(channelId).catch(() => null);
  if (!channel) {
    return { ok: false, reason: `<#${channelId}> を確認できません。bot に「チャンネルを見る」権限があるか確認してください。` };
  }
  if (channel.type !== ChannelType.GuildText) {
    return { ok: false, reason: "通知先に使えるのはテキストチャンネルだけです。" };
  }

  const permissions = channel.permissionsFor(guild.members.me ?? (await guild.members.fetchMe()));
  const missing = REQUIRED_PERMISSIONS.filter(({ flag }) => !permissions.has(flag)).map(({ label }) => `「${label}」`);
  return missing.length === 0
    ? { ok: true, channel }
    : { ok: false, reason: `<#${channelId}> で bot に次の権限が必要です: ${missing.join("")}` };
}
