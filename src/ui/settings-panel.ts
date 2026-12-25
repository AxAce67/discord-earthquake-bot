import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelSelectMenuBuilder,
  ChannelType,
  EmbedBuilder,
  StringSelectMenuBuilder,
  type MessageActionRowComponentBuilder
} from "discord.js";
import { PREFECTURES } from "../domain/prefectures.js";
import type { GuildQuakeSettings } from "../types/quake.js";
import { formatScaleLabel } from "./format.js";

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
  return threshold === 0 ? "すべての地震" : threshold === 70 ? "震度7のみ" : `${formatScaleLabel(threshold)}以上`;
}

function buildRegionSelect(customId: string, options: readonly string[], selected: string[]) {
  return new StringSelectMenuBuilder()
    .setCustomId(customId)
    .setPlaceholder(`地域を絞り込む（${options[0]}〜${options.at(-1)}）`)
    .setMinValues(0)
    .setMaxValues(options.length)
    .addOptions(options.map((name) => ({ label: name, value: name, default: selected.includes(name) })));
}

export function buildSettingsEmbed(settings: GuildQuakeSettings): EmbedBuilder {
  return new EmbedBuilder()
    .setTitle("地震通知の設定")
    .setColor(settings.enabled ? 0x2b8a3e : 0x868e96)
    .addFields(
      { name: "通知", value: settings.enabled ? "有効" : "停止中", inline: true },
      { name: "通知先", value: settings.channelId ? `<#${settings.channelId}>` : "未設定", inline: true },
      { name: "通知する震度", value: formatThreshold(settings.thresholdIntensity), inline: true },
      {
        name: "対象の地域",
        value:
          settings.regions.length > 0
            ? `${settings.regions.join("、")}\n「通知する震度」は、この地域の震度で判定します。`
            : "全国"
      },
      {
        name: "揺れ検知（未確認）",
        value: settings.notifyShaking
          ? "オン: 気象庁の発表前に知らせます。震度が分かる前なので、「通知する震度」に関係なく届きます。"
          : "オフ: 気象庁の発表と緊急地震速報だけを知らせます。"
      },
      { name: "津波の警報・注意報", value: settings.notifyTsunami ? "オン" : "オフ" }
    )
    .setFooter({ text: "緊急地震速報（警報）は震度5弱以上として扱います" });
}

export function buildSettingsPanel(settings: GuildQuakeSettings) {
  const channel = new ChannelSelectMenuBuilder()
    .setCustomId(PANEL_IDS.channel)
    .setPlaceholder("通知先のチャンネルを選ぶ")
    .setChannelTypes(ChannelType.GuildText);
  if (settings.channelId) {
    channel.setDefaultChannels(settings.channelId);
  }

  const threshold = new StringSelectMenuBuilder().setCustomId(PANEL_IDS.threshold).addOptions(
    THRESHOLDS.map((value) => ({
      label: formatThreshold(value),
      value: String(value),
      default: value === settings.thresholdIntensity
    }))
  );

  const canSend = settings.channelId !== null;
  const buttons = [
    new ButtonBuilder()
      .setCustomId(PANEL_IDS.shaking)
      .setLabel(settings.notifyShaking ? "揺れ検知をオフにする" : "揺れ検知をオンにする")
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId(PANEL_IDS.tsunami)
      .setLabel(settings.notifyTsunami ? "津波をオフにする" : "津波をオンにする")
      .setStyle(ButtonStyle.Secondary),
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
    embeds: [buildSettingsEmbed(settings)],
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
