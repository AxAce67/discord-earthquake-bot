import { ChannelType, PermissionFlagsBits, type Guild, type NewsChannel, type TextChannel } from "discord.js";

const REQUIRED_PERMISSIONS = {
  view: PermissionFlagsBits.ViewChannel,
  send: PermissionFlagsBits.SendMessages,
  embed: PermissionFlagsBits.EmbedLinks,
  history: PermissionFlagsBits.ReadMessageHistory
} as const;

export const NOTIFICATION_CHANNEL_TYPES = [ChannelType.GuildText, ChannelType.GuildAnnouncement] as const;
export type NotificationChannel = TextChannel | NewsChannel;

export type RequiredPermission = keyof typeof REQUIRED_PERMISSIONS;
export type ChannelProblem =
  | { kind: "unreachable" | "type"; channelId: string }
  | { kind: "permissions"; channelId: string; missing: RequiredPermission[] };
export type MentionProblem = "missing" | "forbidden";

export type ChannelAccess = { ok: true; channel: NotificationChannel } | { ok: false; problem: ChannelProblem };

export function isNotificationChannel(channel: unknown): channel is NotificationChannel {
  const types: readonly unknown[] = NOTIFICATION_CHANNEL_TYPES;
  return !!channel && typeof channel === "object" && "type" in channel && types.includes(channel.type);
}

/** Optional: without it, quakes are still delivered but without our own map. */
export function canAttachFiles(channel: NotificationChannel): boolean {
  const me = channel.guild?.members.me;
  return !!me && channel.permissionsFor(me).has(PermissionFlagsBits.AttachFiles);
}

export async function checkChannelAccess(guild: Guild, channelId: string): Promise<ChannelAccess> {
  const channel = await guild.channels.fetch(channelId).catch(() => null);
  if (!channel) {
    return { ok: false, problem: { kind: "unreachable", channelId } };
  }
  if (!isNotificationChannel(channel)) {
    return { ok: false, problem: { kind: "type", channelId } };
  }

  const permissions = channel.permissionsFor(guild.members.me ?? (await guild.members.fetchMe()));
  const missing = (Object.keys(REQUIRED_PERMISSIONS) as RequiredPermission[]).filter(
    (key) => !permissions.has(REQUIRED_PERMISSIONS[key])
  );
  return missing.length === 0
    ? { ok: true, channel }
    : { ok: false, problem: { kind: "permissions", channelId, missing } };
}

export interface SettingsProblems {
  channel: ChannelProblem | null;
  mention: MentionProblem | null;
}

export async function findProblems(
  guild: Guild,
  { channelId, mentionRoleId }: { channelId: string | null; mentionRoleId: string | null }
): Promise<SettingsProblems> {
  const access = channelId ? await checkChannelAccess(guild, channelId) : null;
  return {
    channel: access && !access.ok ? access.problem : null,
    mention: mentionRoleId ? await findMentionProblem(guild, mentionRoleId, access) : null
  };
}

async function findMentionProblem(
  guild: Guild,
  roleId: string,
  access: ChannelAccess | null
): Promise<MentionProblem | null> {
  const role = await guild.roles.fetch(roleId).catch(() => null);
  if (!role) {
    return "missing";
  }
  const me = guild.members.me ?? (await guild.members.fetchMe());
  const permissions = access?.ok ? access.channel.permissionsFor(me) : me.permissions;
  return role.mentionable || permissions.has(PermissionFlagsBits.MentionEveryone) ? null : "forbidden";
}
