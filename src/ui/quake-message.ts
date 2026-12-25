import { EmbedBuilder } from "discord.js";
import type { EewWarning, Language, QuakeEvent, QuakeSummary } from "../types/quake.js";
import { createPreliminaryEvent, isPreliminary } from "../domain/quake-event.js";
import {
  JMA_QUAKE_URL,
  NEUTRAL_COLOR,
  P2PQUAKE_URL,
  formatMoment,
  formatScale,
  getScaleColor,
  joinWithinLimit,
  type NoticeMessage
} from "./format.js";
import { getTexts, type Texts } from "./texts/index.js";

const MAX_FELT_AREAS = 5;

function formatDepth(texts: Texts, depthKm: number | null): string {
  if (depthKm === null) {
    return texts.unknown;
  }
  return depthKm === 0 ? texts.quake.shallow : texts.quake.depthValue(Math.round(depthKm));
}

function formatMagnitude(texts: Texts, magnitude: number | null): string {
  return magnitude === null ? texts.unknown : `M${magnitude.toFixed(1)}`;
}

export function formatQuakeTitle(texts: Texts, { maxIntensity, hypocenterName }: QuakeSummary | QuakeEvent): string {
  return texts.quake.title(
    hypocenterName === null ? null : texts.place(hypocenterName),
    maxIntensity === null ? null : formatScale(texts, maxIntensity)
  );
}

export function formatQuakeDetails(texts: Texts, event: QuakeSummary): string {
  const depth = `${texts.quake.depth} ${formatDepth(texts, event.depthKm)}`;
  return `${formatMoment(texts, event.occurredAt)}\n${formatMagnitude(texts, event.magnitude)}${texts.dot}${depth}`;
}

function formatIntensities(texts: Texts, intensities: Record<string, number>): string {
  const byScale = new Map<number, string[]>();
  for (const [prefecture, scale] of Object.entries(intensities)) {
    byScale.set(scale, [...(byScale.get(scale) ?? []), texts.place(prefecture)]);
  }
  return [...byScale]
    .sort(([a], [b]) => b - a)
    .map(([scale, prefectures]) => texts.entry(formatScale(texts, scale), texts.list(prefectures)))
    .join("\n");
}

function formatWarningAreas(texts: Texts, eew: EewWarning): string {
  const byPref = new Map<string, string[]>();
  for (const { pref, name } of eew.areas) {
    byPref.set(pref, [...(byPref.get(pref) ?? []), texts.place(name)]);
  }
  const lines = [...byPref].map(([pref, names]) => texts.entry(texts.place(pref), texts.list(names)));
  return joinWithinLimit(lines, texts.tsunami.others) || texts.unknown;
}

function formatSources(texts: Texts, event: QuakeEvent): string {
  const links = [`[${texts.sourceNames.jma}](${JMA_QUAKE_URL})`];
  if (event.sourcesSeen.includes("p2pquake")) {
    links.push(`[${texts.sourceNames.p2pquake}](${P2PQUAKE_URL})`);
  }
  if (event.sourceUrl) {
    links.push(`[${texts.sourceNames.yahoo}](${event.sourceUrl})`);
  }
  return links.join(texts.dot);
}

function buildPreliminaryMessage(texts: Texts, event: QuakeEvent): NoticeMessage {
  const embed = new EmbedBuilder().setColor(NEUTRAL_COLOR).setFooter({ text: texts.officialNote });
  const moment = formatMoment(texts, event.occurredAt);

  switch (event.status) {
    case "suspected": {
      const { author, title, description, areas, preview } = texts.shaking;
      const felt = texts.list(event.feltAreas.slice(0, MAX_FELT_AREAS).map(texts.place)) || texts.unknown;
      embed
        .setAuthor({ name: author })
        .setTitle(title)
        .setDescription(`${moment}\n${description}`)
        .addFields({ name: areas, value: felt });
      return { content: preview(felt), embeds: [embed] };
    }
    case "withdrawn":
    case "cancelled": {
      const { author, title, description, preview } =
        event.status === "withdrawn" ? texts.withdrawn : texts.warningCancelled;
      embed.setAuthor({ name: author }).setTitle(title).setDescription(`${moment}\n${description}`);
      return { content: preview, embeds: [embed] };
    }
    default: {
      const { author, title, advice, estimated, areas, hypocenter, preview } = texts.warning;
      const place = event.eew?.hypocenterName ? texts.place(event.eew.hypocenterName) : null;
      embed
        .setAuthor({ name: author(event.eew?.serial ?? null) })
        .setTitle(title)
        .setColor(0xe03131)
        .setDescription(`**${advice}**\n${estimated(moment)}`)
        .addFields({ name: areas, value: event.eew ? formatWarningAreas(texts, event.eew) : texts.unknown });
      if (place) {
        embed.addFields({ name: hypocenter, value: place });
      }
      return { content: preview(place), embeds: [embed] };
    }
  }
}

function buildReportMessage(texts: Texts, event: QuakeEvent): NoticeMessage {
  const title = formatQuakeTitle(texts, event);
  const label = texts.quake.reports[event.issueType ?? ""] ?? texts.quake.otherReport;
  const tsunami = texts.quake.tsunami[event.tsunamiStatus ?? ""] ?? texts.quake.unknownTsunami;
  const lines = [formatMoment(texts, event.occurredAt), tsunami.full];
  if (event.eew) {
    lines.push(event.eew.cancelled ? texts.quake.warningCancelled : texts.quake.warningIssued);
  }

  const embed = new EmbedBuilder()
    .setAuthor({ name: label })
    .setTitle(title)
    .setColor(getScaleColor(event.maxIntensity))
    .setDescription(lines.join("\n"))
    .setFooter({
      text: event.status === "final" ? texts.officialNote : `${texts.updatesNote}${texts.dot}${texts.officialNote}`
    });
  if (event.magnitude !== null || event.depthKm !== null) {
    embed.addFields(
      { name: texts.quake.magnitude, value: formatMagnitude(texts, event.magnitude), inline: true },
      { name: texts.quake.depth, value: formatDepth(texts, event.depthKm), inline: true }
    );
  }
  const intensities = formatIntensities(texts, event.intensities);
  if (intensities) {
    embed.addFields({ name: texts.quake.intensities, value: intensities });
  }
  embed.addFields({ name: texts.sources, value: formatSources(texts, event) });
  if (event.imageUrl) {
    embed.setImage(event.imageUrl);
  }

  return { content: texts.label(label, `${title}${texts.gap}${tsunami.short}`), embeds: [embed] };
}

export function buildQuakeMessage(event: QuakeEvent, language: Language): NoticeMessage {
  const texts = getTexts(language);
  const message = isPreliminary(event) ? buildPreliminaryMessage(texts, event) : buildReportMessage(texts, event);
  message.embeds[0].setTimestamp(event.updatedAt);
  return message;
}

export function buildTestMessage(language: Language): NoticeMessage {
  const texts = getTexts(language);
  const message = buildReportMessage(texts, {
    ...createPreliminaryEvent("test", Date.now(), "{}"),
    hypocenterName: texts.test.place,
    depthKm: 10,
    magnitude: 4.2,
    maxIntensity: 30,
    tsunamiStatus: "None",
    issueType: "DetailScale",
    status: "final",
    intensities: { 東京: 30, 千葉: 20, 神奈川: 20, 埼玉: 10 }
  });
  const [embed] = message.embeds;
  embed.setAuthor({ name: texts.test.author }).setTitle(texts.test.title(embed.data.title ?? ""));
  return { content: texts.test.preview, embeds: [embed] };
}
