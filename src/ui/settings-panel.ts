import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelSelectMenuBuilder,
  EmbedBuilder,
  RoleSelectMenuBuilder,
  StringSelectMenuBuilder,
  type MessageActionRowComponentBuilder
} from "discord.js";
import { PREFECTURES } from "../domain/prefectures.js";
import { NOTIFICATION_CHANNEL_TYPES, type SettingsProblems } from "../services/channel-access.js";
import type { GuildQuakeSettings, Language } from "../types/quake.js";
import { NEUTRAL_COLOR, formatScale } from "./format.js";
import { LANGUAGE_NAMES, getTexts, type Texts } from "./texts/index.js";

export const PANEL_IDS = {
  channel: "quake-settings:channel",
  threshold: "quake-settings:threshold",
  regionsEast: "quake-settings:regions-east",
  regionsWest: "quake-settings:regions-west",
  shaking: "quake-settings:shaking",
  tsunami: "quake-settings:tsunami",
  overseas: "quake-settings:overseas",
  enabled: "quake-settings:enabled",
  test: "quake-settings:test",
  more: "quake-settings:more",
  back: "quake-settings:back",
  mentionRole: "quake-settings:mention-role",
  mentionThreshold: "quake-settings:mention-threshold",
  language: "quake-settings:language"
} as const;

export const SECOND_PAGE_IDS: readonly string[] = [
  PANEL_IDS.more,
  PANEL_IDS.overseas,
  PANEL_IDS.mentionRole,
  PANEL_IDS.mentionThreshold,
  PANEL_IDS.language
];

// A select menu holds at most 25 options.
export const EAST_PREFECTURES = PREFECTURES.slice(0, 24);
export const WEST_PREFECTURES = PREFECTURES.slice(24);

export const THRESHOLDS: readonly number[] = [0, 20, 30, 40, 45, 50, 55, 60, 70];
export const MENTION_THRESHOLDS: readonly number[] = THRESHOLDS.filter((value) => value >= 30);

const NO_PROBLEMS: SettingsProblems = { channel: null, mention: null };

function formatThreshold(texts: Texts, threshold: number): string {
  const { allQuakes, onlySeven, orAbove } = texts.settings;
  return threshold === 0 ? allQuakes : threshold === 70 ? onlySeven : orAbove(formatScale(texts, threshold));
}

function row(...components: MessageActionRowComponentBuilder[]) {
  return new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(components);
}

function buildToggle({ settings: labels }: Texts, customId: string, label: string, isOn: boolean) {
  return new ButtonBuilder()
    .setCustomId(customId)
    .setLabel(`${label}: ${isOn ? labels.on : labels.off}`)
    .setStyle(isOn ? ButtonStyle.Success : ButtonStyle.Secondary);
}

/** Overseas quakes have no intensity in Japan, so any narrower choice leaves them out. */
const canFollowOverseas = ({ thresholdIntensity, regions }: GuildQuakeSettings): boolean =>
  thresholdIntensity === 0 && regions.length === 0;

function buildThresholdSelect(
  customId: string,
  thresholds: readonly number[],
  selected: number,
  label: (threshold: number) => string
) {
  return new StringSelectMenuBuilder().setCustomId(customId).addOptions(
    thresholds.map((value) => ({ label: label(value), value: String(value), default: value === selected }))
  );
}

function buildRegionSelect(texts: Texts, customId: string, options: readonly string[], selected: string[]) {
  const labels = options.map(texts.place);
  return new StringSelectMenuBuilder()
    .setCustomId(customId)
    .setPlaceholder(texts.settings.regionPlaceholder(labels[0] ?? "", labels.at(-1) ?? ""))
    .setMinValues(0)
    .setMaxValues(options.length)
    .addOptions(
      options.map((value) => ({ label: texts.place(value), value, default: selected.includes(value) }))
    );
}

export function buildSettingsEmbed(settings: GuildQuakeSettings, problems = NO_PROBLEMS): EmbedBuilder {
  const { enabled, channelId, regions, mentionRoleId } = settings;
  const texts = getTexts(settings.language);
  const { settings: labels } = texts;

  const channel = `<#${channelId}>`;
  const summary = !channelId ? labels.chooseChannel : enabled ? labels.active(channel) : labels.paused(channel);
  const role = `<@&${mentionRoleId}>`;
  const warnings = [
    problems.channel && `⚠️ **${labels.broken}**\n${texts.describeChannelProblem(problems.channel)}`,
    problems.mention && `⚠️ **${labels.mentionBroken}**\n${texts.describeMentionProblem(problems.mention, role)}`
  ].filter((text) => text !== null);

  return new EmbedBuilder()
    .setTitle(labels.title)
    .setColor(warnings.length > 0 ? 0xf08c00 : enabled ? 0x2b8a3e : NEUTRAL_COLOR)
    .setDescription([...(problems.channel ? [] : [summary]), ...warnings].join("\n"))
    .addFields(
      { name: labels.threshold, value: formatThreshold(texts, settings.thresholdIntensity), inline: true },
      { name: labels.shaking, value: settings.notifyShaking ? labels.on : labels.off, inline: true },
      { name: labels.tsunami, value: settings.notifyTsunami ? labels.on : labels.off, inline: true },
      {
        name: labels.overseas,
        value: !canFollowOverseas(settings) ? labels.overseasNote : settings.notifyOverseas ? labels.on : labels.off,
        inline: true
      },
      {
        name: labels.regions,
        value: regions.length > 0 ? `${texts.list(regions.map(texts.place))}\n${labels.regionNote}` : labels.allRegions
      },
      {
        name: labels.mention,
        value: mentionRoleId
          ? labels.mentionSummary(role, formatThreshold(texts, settings.mentionThreshold))
          : labels.noMention
      }
    )
    .setFooter({ text: labels.footer });
}

export function buildSettingsPanel(settings: GuildQuakeSettings, problems = NO_PROBLEMS) {
  const texts = getTexts(settings.language);
  const { settings: labels } = texts;

  const channel = new ChannelSelectMenuBuilder()
    .setCustomId(PANEL_IDS.channel)
    .setPlaceholder(labels.channelPlaceholder)
    .setChannelTypes(...NOTIFICATION_CHANNEL_TYPES);
  if (settings.channelId && !problems.channel) {
    channel.setDefaultChannels(settings.channelId);
  }

  const canSend = settings.channelId !== null;

  return {
    embeds: [buildSettingsEmbed(settings, problems)],
    components: [
      row(channel),
      row(
        buildThresholdSelect(PANEL_IDS.threshold, THRESHOLDS, settings.thresholdIntensity, (value) =>
          labels.notifyOption(formatThreshold(texts, value))
        )
      ),
      row(buildRegionSelect(texts, PANEL_IDS.regionsEast, EAST_PREFECTURES, settings.regions)),
      row(buildRegionSelect(texts, PANEL_IDS.regionsWest, WEST_PREFECTURES, settings.regions)),
      row(
        buildToggle(texts, PANEL_IDS.shaking, labels.shaking, settings.notifyShaking),
        buildToggle(texts, PANEL_IDS.tsunami, labels.tsunami, settings.notifyTsunami),
        new ButtonBuilder().setCustomId(PANEL_IDS.more).setLabel(labels.more).setStyle(ButtonStyle.Secondary),
        new ButtonBuilder()
          .setCustomId(PANEL_IDS.test)
          .setLabel(labels.test)
          .setStyle(ButtonStyle.Primary)
          .setDisabled(!canSend),
        new ButtonBuilder()
          .setCustomId(PANEL_IDS.enabled)
          .setLabel(settings.enabled ? labels.stop : labels.start)
          .setStyle(settings.enabled ? ButtonStyle.Danger : ButtonStyle.Success)
          .setDisabled(!settings.enabled && !canSend)
      )
    ]
  };
}

export function buildSecondPage(settings: GuildQuakeSettings, problems = NO_PROBLEMS) {
  const texts = getTexts(settings.language);
  const { settings: labels } = texts;

  const role = new RoleSelectMenuBuilder()
    .setCustomId(PANEL_IDS.mentionRole)
    .setPlaceholder(labels.mentionPlaceholder)
    .setMinValues(0)
    .setMaxValues(1);
  if (settings.mentionRoleId && problems.mention !== "missing") {
    role.setDefaultRoles(settings.mentionRoleId);
  }

  const languages = new StringSelectMenuBuilder().setCustomId(PANEL_IDS.language).addOptions(
    (Object.keys(LANGUAGE_NAMES) as Language[]).map((value) => ({
      // Both words, so that it can be found in either language.
      label: `言語 / Language: ${LANGUAGE_NAMES[value]}`,
      value,
      default: value === settings.language
    }))
  );

  return {
    embeds: [buildSettingsEmbed(settings, problems).setFooter({ text: labels.mentionNote })],
    components: [
      row(role),
      row(
        buildThresholdSelect(PANEL_IDS.mentionThreshold, MENTION_THRESHOLDS, settings.mentionThreshold, (value) =>
          labels.mentionOption(formatThreshold(texts, value))
        )
      ),
      row(languages),
      row(
        new ButtonBuilder().setCustomId(PANEL_IDS.back).setLabel(labels.back).setStyle(ButtonStyle.Secondary),
        buildToggle(texts, PANEL_IDS.overseas, labels.overseas, settings.notifyOverseas).setDisabled(!canFollowOverseas(settings))
      )
    ]
  };
}
