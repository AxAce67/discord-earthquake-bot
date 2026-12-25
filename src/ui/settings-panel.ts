import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelSelectMenuBuilder,
  EmbedBuilder,
  StringSelectMenuBuilder,
  type MessageActionRowComponentBuilder
} from "discord.js";
import { PREFECTURES } from "../domain/prefectures.js";
import { NOTIFICATION_CHANNEL_TYPES } from "../services/channel-access.js";
import type { GuildQuakeSettings } from "../types/quake.js";
import { NEUTRAL_COLOR, formatScaleLabel } from "./format.js";

export const PANEL_IDS = {
  channel: "quake-settings:channel",
  threshold: "quake-settings:threshold",
  regionsEast: "quake-settings:regions-east",
  regionsWest: "quake-settings:regions-west",
  shaking: "quake-settings:shaking",
  tsunami: "quake-settings:tsunami",
  enabled: "quake-settings:enabled",
  test: "quake-settings:test"
} as const;

// A select menu holds at most 25 options.
export const EAST_PREFECTURES = PREFECTURES.slice(0, 24);
export const WEST_PREFECTURES = PREFECTURES.slice(24);

export const THRESHOLDS = [0, 20, 30, 40, 45, 50, 55, 60, 70] as const;

function formatThreshold(threshold: number): string {
  return threshold === 0 ? "すべての地震" : threshold === 70 ? "震度7だけ" : `${formatScaleLabel(threshold)}以上`;
}

function buildRegionSelect(customId: string, options: readonly string[], selected: string[]) {
  return new StringSelectMenuBuilder()
    .setCustomId(customId)
    .setPlaceholder(`地域を絞り込む（${options[0]}〜${options.at(-1)}）`)
    .setMinValues(0)
    .setMaxValues(options.length)
    .addOptions(options.map((name) => ({ label: name, value: name, default: selected.includes(name) })));
}

export function buildSettingsEmbed(settings: GuildQuakeSettings, problem: string | null = null): EmbedBuilder {
  const { enabled, channelId, regions, notifyShaking, notifyTsunami } = settings;
  const summary = !channelId
    ? "まず、通知先のチャンネルを選んでください。"
    : enabled
      ? `<#${channelId}> に通知しています。`
      : `通知は止まっています（通知先: <#${channelId}>）。`;

  return new EmbedBuilder()
    .setTitle("地震通知の設定")
    .setColor(problem ? 0xf08c00 : enabled ? 0x2b8a3e : NEUTRAL_COLOR)
    .setDescription(problem ? `⚠️ **このままでは通知が届きません**\n${problem}` : summary)
    .addFields(
      { name: "通知する震度", value: formatThreshold(settings.thresholdIntensity), inline: true },
      { name: "揺れの検知", value: notifyShaking ? "オン" : "オフ", inline: true },
      { name: "津波", value: notifyTsunami ? "オン" : "オフ", inline: true },
      {
        name: "対象の地域",
        value:
          regions.length > 0 ? `${regions.join("、")}\n「通知する震度」は、この地域の震度で判定します。` : "全国"
      }
    )
    .setFooter({
      text: "揺れの検知は気象庁の発表前に届く未確認の情報で、震度の設定に関係なく届きます。緊急地震速報（警報）は震度5弱以上として扱います。"
    });
}

export function buildSettingsPanel(settings: GuildQuakeSettings, problem: string | null = null) {
  const channel = new ChannelSelectMenuBuilder()
    .setCustomId(PANEL_IDS.channel)
    .setPlaceholder("通知先のチャンネルを選ぶ")
    .setChannelTypes(...NOTIFICATION_CHANNEL_TYPES);
  if (settings.channelId && !problem) {
    channel.setDefaultChannels(settings.channelId);
  }

  const threshold = new StringSelectMenuBuilder().setCustomId(PANEL_IDS.threshold).addOptions(
    THRESHOLDS.map((value) => ({
      label: `${formatThreshold(value)}を通知`,
      value: String(value),
      default: value === settings.thresholdIntensity
    }))
  );

  const canSend = settings.channelId !== null;
  const buttons = [
    new ButtonBuilder()
      .setCustomId(PANEL_IDS.shaking)
      .setLabel(`揺れの検知: ${settings.notifyShaking ? "オン" : "オフ"}`)
      .setStyle(settings.notifyShaking ? ButtonStyle.Success : ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId(PANEL_IDS.tsunami)
      .setLabel(`津波: ${settings.notifyTsunami ? "オン" : "オフ"}`)
      .setStyle(settings.notifyTsunami ? ButtonStyle.Success : ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId(PANEL_IDS.test)
      .setLabel("テスト送信")
      .setStyle(ButtonStyle.Primary)
      .setDisabled(!canSend),
    new ButtonBuilder()
      .setCustomId(PANEL_IDS.enabled)
      .setLabel(settings.enabled ? "通知を止める" : "通知を始める")
      .setStyle(settings.enabled ? ButtonStyle.Danger : ButtonStyle.Success)
      .setDisabled(!settings.enabled && !canSend)
  ];

  return {
    embeds: [buildSettingsEmbed(settings, problem)],
    components: [
      new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(channel),
      new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(threshold),
      new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
        buildRegionSelect(PANEL_IDS.regionsEast, EAST_PREFECTURES, settings.regions)
      ),
      new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
        buildRegionSelect(PANEL_IDS.regionsWest, WEST_PREFECTURES, settings.regions)
      ),
      new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(buttons)
    ]
  };
}
