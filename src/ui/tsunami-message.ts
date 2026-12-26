import { EmbedBuilder } from "discord.js";
import { getHighestGrade } from "../domain/tsunami.js";
import type { Language } from "../types/quake.js";
import type { TsunamiArea, TsunamiEvent, TsunamiGrade } from "../types/tsunami.js";
import {
  INFO_COLOR,
  JMA_TSUNAMI_URL,
  MAP_FILE_NAME,
  NEUTRAL_COLOR,
  P2PQUAKE_URL,
  formatMoment,
  joinWithinLimit,
  type NoticeMessage
} from "./format.js";
import { getTexts, type Texts } from "./texts/index.js";

const COLORS: Readonly<Record<TsunamiGrade, number>> = {
  major: 0xc800ff,
  warning: 0xff2800,
  watch: 0xfaf500,
  unknown: INFO_COLOR
};

function formatForecast(texts: Texts, { height, arrival }: TsunamiArea): string {
  return [height && texts.tsunami.height(height), texts.tsunami.arrival(arrival)].filter(Boolean).join(texts.dot);
}

const listNames = (texts: Texts, areas: readonly TsunamiArea[]): string => texts.list(areas.map(({ name }) => texts.place(name)));

/** One line for all areas that share a height and an arrival time. */
function groupAreas(texts: Texts, areas: readonly TsunamiArea[]): string {
  const groups = new Map<string, TsunamiArea[]>();
  for (const area of areas) {
    const forecast = formatForecast(texts, area);
    groups.set(forecast, [...(groups.get(forecast) ?? []), area]);
  }
  return [...groups]
    .map(([forecast, members]) => (forecast ? texts.entry(forecast, listNames(texts, members)) : listNames(texts, members)))
    .join("\n");
}

/** Advisories are less urgent, so the names and the earliest arrival are enough. */
function summarizeAreas(texts: Texts, areas: readonly TsunamiArea[]): string {
  const getOrder = ({ arrival }: TsunamiArea): number => (arrival.condition ? 0 : (arrival.time ?? Infinity));
  const [first] = [...areas].sort((a, b) => getOrder(a) - getOrder(b));
  const arrival = first && texts.tsunami.arrival(first.arrival);
  const names = listNames(texts, areas);
  return arrival ? `${names}\n${texts.tsunami.earliest(arrival)}` : names;
}

function formatArea(texts: Texts, area: TsunamiArea): string {
  const { name } = area;
  const details = formatForecast(texts, area);
  return details ? texts.entry(texts.place(name), details) : `**${texts.place(name)}**`;
}

export function buildTsunamiMessage(tsunami: TsunamiEvent, language: Language, hasMap = false): NoticeMessage {
  const texts = getTexts(language);
  const { author, grades, advice, title, issued, areaCount, others, lifted, estimates } = texts.tsunami;
  const moment = formatMoment(texts, tsunami.issuedAt);
  const embed = new EmbedBuilder()
    .setFooter({ text: texts.officialNote })
    .setTimestamp(tsunami.issuedAt);

  if (tsunami.cancelled) {
    embed.setAuthor({ name: author }).setTitle(lifted.title).setColor(NEUTRAL_COLOR).setDescription(lifted.description(moment));
    return { content: lifted.preview, embeds: [embed] };
  }

  const highest = getHighestGrade(tsunami.areas);
  const [first, ...rest] = tsunami.areas.filter(({ grade }) => grade === highest);
  const place = first ? `${texts.place(first.name)}${rest.length > 0 ? others(rest.length) : ""}${texts.gap}` : "";
  const content = `⚠️ ${texts.label(grades[highest], `${place}${advice[highest]}`)}`;
  const sources = `[${texts.sourceNames.jma}](${JMA_TSUNAMI_URL})${texts.dot}[${texts.sourceNames.p2pquake}](${P2PQUAKE_URL})`;
  const byGrade = (["major", "warning", "watch", "unknown"] as const)
    .map((grade) => ({ grade, areas: tsunami.areas.filter((area) => area.grade === grade) }))
    .filter(({ areas }) => areas.length > 0);
  embed.setColor(COLORS[highest]);

  if (hasMap) {
    // The map already shows the grade, the advice and the time of issue.
    const sections = byGrade.map(
      ({ grade, areas }) =>
        `**${areaCount(grades[grade], areas.length)}**\n${grade === "watch" ? summarizeAreas(texts, areas) : groupAreas(texts, areas)}`
    );
    embed
      .setDescription([...sections, `-# ${estimates}${texts.dot}${texts.sources}: ${sources}`].join("\n\n"))
      .setImage(`attachment://${MAP_FILE_NAME}`);
    return { content, embeds: [embed] };
  }

  embed
    .setAuthor({ name: author })
    .setTitle(title(grades[highest]))
    .setDescription(`**${advice[highest]}**\n${issued(moment)}`)
    .addFields(
      ...byGrade.map(({ grade, areas }) => ({
        name: areaCount(grades[grade], areas.length),
        value: joinWithinLimit(
          areas.map((area) => formatArea(texts, area)),
          others
        )
      })),
      { name: texts.sources, value: sources }
    );
  return { content, embeds: [embed] };
}
