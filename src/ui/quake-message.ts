import { EmbedBuilder } from "discord.js";
import type { EewWarning, Language, QuakeEvent, QuakeSummary } from "../types/quake.js";
import { createPreliminaryEvent, isEruption, isOverseas, isPreliminary } from "../domain/quake-event.js";
import {
  INFO_COLOR,
  JMA_QUAKE_URL,
  MAP_FILE_NAME,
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
/** Weaker intensities share one line when the map shows them. */
const SEPARATE_STEPS = 3;

function formatDepth(texts: Texts, depthKm: number | null): string {
  if (depthKm === null) {
    return texts.unknown;
  }
  return depthKm === 0 ? texts.quake.shallow : texts.quake.depthValue(Math.round(depthKm));
}

function formatMagnitude(texts: Texts, magnitude: number | null): string {
  return magnitude === null ? texts.unknown : `M${magnitude.toFixed(1)}`;
}

export function formatQuakeTitle(texts: Texts, event: QuakeSummary | QuakeEvent): string {
  const { maxIntensity, hypocenterName, issueType, magnitude } = event;
  if (isOverseas(issueType) && hypocenterName !== null) {
    const place = texts.place(hypocenterName);
    return isEruption(issueType) ? texts.quake.eruption(place) : texts.quake.overseas(place, magnitude === null ? null : formatMagnitude(texts, magnitude));
  }
  return texts.quake.title(
    hypocenterName === null ? null : texts.place(hypocenterName),
    maxIntensity === null ? null : formatScale(texts, maxIntensity)
  );
}

export function formatQuakeDetails(texts: Texts, event: QuakeSummary): string {
  const depth = `${texts.quake.depth} ${formatDepth(texts, event.depthKm)}`;
  return `${formatMoment(texts, event.occurredAt)}\n${formatMagnitude(texts, event.magnitude)}${texts.dot}${depth}`;
}

function formatIntensities(texts: Texts, intensities: Record<string, number>, isShort: boolean): string {
  const byScale = new Map<number, string[]>();
  for (const [prefecture, scale] of Object.entries(intensities)) {
    byScale.set(scale, [...(byScale.get(scale) ?? []), texts.place(prefecture)]);
  }
  const steps = [...byScale].sort(([a], [b]) => b - a);
  const format = ([scale, places]: [number, string[]]) => texts.entry(formatScale(texts, scale), texts.list(places));
  if (!isShort || steps.length <= SEPARATE_STEPS + 1) {
    return steps.map(format).join("\n");
  }
  const rest = steps.slice(SEPARATE_STEPS);
  return [
    ...steps.slice(0, SEPARATE_STEPS).map(format),
    texts.entry(
      texts.orBelow(formatScale(texts, rest[0]?.[0] ?? 0)),
      texts.list(rest.flatMap(([, places]) => places))
    )
  ].join("\n");
}

function formatWarningAreas(texts: Texts, eew: EewWarning): string {
  const byPref = new Map<string, string[]>();
  for (const { pref, name } of eew.areas) {
    byPref.set(pref, [...(byPref.get(pref) ?? []), texts.place(name)]);
  }
  const lines = [...byPref].map(([pref, names]) => texts.entry(texts.place(pref), texts.list(names)));
  return joinWithinLimit(lines, texts.tsunami.others) || texts.unknown;
}

function formatSources(texts: Texts, event: QuakeEvent, hasMap: boolean): string {
  const links = [`[${texts.sourceNames.jma}](${JMA_QUAKE_URL})`];
  if (event.sourcesSeen.includes("p2pquake")) {
    links.push(`[${texts.sourceNames.p2pquake}](${P2PQUAKE_URL})`);
  }
  if (event.sourceUrl && !hasMap) {
    links.push(`[${texts.sourceNames.yahoo}](${event.sourceUrl})`);
  }
  return links.join(texts.dot);
}

function buildPreliminaryMessage(texts: Texts, event: QuakeEvent, hasMap: boolean): NoticeMessage {
  const embed = new EmbedBuilder().setColor(NEUTRAL_COLOR).setFooter({ text: texts.officialNote });
  const moment = formatMoment(texts, event.occurredAt);

  switch (event.status) {
    case "suspected": {
      const { author, title, description, areas, preview } = texts.shaking;
      const felt = texts.list(event.feltAreas.slice(0, MAX_FELT_AREAS).map(texts.place)) || texts.unknown;
      embed.setColor(0x20c997);
      if (hasMap) {
        embed.setDescription(description).setImage(`attachment://${MAP_FILE_NAME}`);
      } else {
        embed
          .setAuthor({ name: author })
          .setTitle(title)
          .setDescription(`${moment}\n${description}`)
          .addFields({ name: areas, value: felt });
      }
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
      const warnedAreas = event.eew ? formatWarningAreas(texts, event.eew) : texts.unknown;
      if (hasMap) {
        embed
          .setColor(0xff2800)
          .setDescription(`**${advice}**\n\n${warnedAreas}`)
          .setImage(`attachment://${MAP_FILE_NAME}`);
        return { content: preview(place), embeds: [embed], alt: `${preview(place)}\n${estimated(texts.map.moment(event.occurredAt))}` };
      }
      embed
        .setAuthor({ name: author(event.eew?.serial ?? null) })
        .setTitle(title)
        .setColor(0xff2800)
        .setDescription(`**${advice}**\n${estimated(moment)}`)
        .addFields({ name: areas, value: warnedAreas });
      if (place) {
        embed.addFields({ name: hypocenter, value: place });
      }
      return { content: preview(place), embeds: [embed] };
    }
  }
}

function buildReportMessage(texts: Texts, event: QuakeEvent, hasMap: boolean): NoticeMessage {
  const label = texts.quake.reports[event.issueType ?? ""] ?? texts.quake.otherReport;
  const tsunami = texts.quake.tsunami[event.tsunamiStatus ?? ""] ?? texts.quake.unknownTsunami;
  const depth = `${texts.quake.depth} ${formatDepth(texts, event.depthKm)}`;
  const isTsunamiExpected = event.tsunamiStatus === "Watch" || event.tsunamiStatus === "Warning";
  const lines = [
    isEruption(event.issueType) ? tsunami.short : tsunami.full,
    formatMoment(texts, event.occurredAt),
    event.magnitude !== null || event.depthKm !== null
      ? `${texts.quake.magnitude} ${formatMagnitude(texts, event.magnitude)}${texts.dot}${depth}`
      : null,
    event.eew && (event.eew.cancelled ? texts.quake.warningCancelled : texts.quake.warningIssued)
  ].filter((line) => line !== null);
  const intensities = formatIntensities(texts, event.intensities, hasMap);
  // The rest is on the map or in the content line.
  const shownLines = hasMap
    ? [isTsunamiExpected && tsunami.full, event.eew?.cancelled && texts.quake.warningCancelled].filter(Boolean)
    : lines;

  // The content line already works as the headline, so the embed does not repeat it.
  const embed = new EmbedBuilder()
    .setColor(isOverseas(event.issueType) ? INFO_COLOR : getScaleColor(event.maxIntensity))
    .setDescription(
      [shownLines.join("\n"), intensities, `-# ${texts.sources}: ${formatSources(texts, event, hasMap)}`]
        .filter(Boolean)
        .join("\n\n")
    )
    .setFooter({
      text: event.status === "final" ? texts.officialNote : `${texts.updatesNote}${texts.dot}${texts.officialNote}`
    });
  const imageUrl = hasMap ? `attachment://${MAP_FILE_NAME}` : event.imageUrl;
  if (imageUrl) {
    embed.setImage(imageUrl);
  }

  const content = `**${formatQuakeTitle(texts, event)}**\n${texts.label(label, tsunami.short)}`;
  const details = `${texts.quake.magnitude} ${formatMagnitude(texts, event.magnitude)}${texts.dot}${depth}`;
  return { content, embeds: [embed], alt: `${content}\n${details}\n${texts.map.moment(event.occurredAt)}` };
}

/** `hasMap` says that our own map is attached, which replaces the Yahoo image. */
export function buildQuakeMessage(event: QuakeEvent, language: Language, hasMap = false): NoticeMessage {
  const texts = getTexts(language);
  const message = isPreliminary(event) ? buildPreliminaryMessage(texts, event, hasMap) : buildReportMessage(texts, event, hasMap);
  message.embeds[0].setTimestamp(event.updatedAt);
  return message;
}

export function createTestEvent(language: Language): QuakeEvent {
  return {
    ...createPreliminaryEvent("test", Date.now(), "{}"),
    hypocenterName: getTexts(language).test.place,
    latitude: 35.4,
    longitude: 139.9,
    depthKm: 10,
    magnitude: 4.2,
    maxIntensity: 30,
    tsunamiStatus: "None",
    issueType: "DetailScale",
    status: "final",
    intensities: { 埼玉: 10, 千葉: 20, 東京: 30, 神奈川: 20 }
  };
}

export function buildTestMessage(event: QuakeEvent, language: Language, hasMap = false): NoticeMessage {
  const texts = getTexts(language);
  const { embeds, alt } = buildReportMessage(texts, event, hasMap);
  embeds[0].setTitle(texts.test.title(formatQuakeTitle(texts, event)));
  return { content: texts.test.preview, embeds, alt: `${texts.test.preview}\n${alt}` };
}
