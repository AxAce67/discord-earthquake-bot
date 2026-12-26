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

function formatArea(texts: Texts, { name, height, arrival }: TsunamiArea): string {
  const details = [height && texts.tsunami.height(height), texts.tsunami.arrival(arrival)].filter(Boolean).join(texts.dot);
  return details ? texts.entry(texts.place(name), details) : `**${texts.place(name)}**`;
}

export function buildTsunamiMessage(tsunami: TsunamiEvent, language: Language, hasMap = false): NoticeMessage {
  const texts = getTexts(language);
  const { author, grades, advice, title, issued, areaCount, others, lifted } = texts.tsunami;
  const moment = formatMoment(texts, tsunami.issuedAt);
  const embed = new EmbedBuilder()
    .setAuthor({ name: author })
    .setFooter({ text: texts.officialNote })
    .setTimestamp(tsunami.issuedAt);

  if (tsunami.cancelled) {
    embed.setTitle(lifted.title).setColor(NEUTRAL_COLOR).setDescription(lifted.description(moment));
    return { content: lifted.preview, embeds: [embed] };
  }

  const highest = getHighestGrade(tsunami.areas);
  embed
    .setTitle(title(grades[highest]))
    .setColor(COLORS[highest])
    .setDescription(`**${advice[highest]}**\n${issued(moment)}`);
  for (const grade of ["major", "warning", "watch", "unknown"] as const) {
    const areas = tsunami.areas.filter((area) => area.grade === grade);
    if (areas.length > 0) {
      embed.addFields({
        name: areaCount(grades[grade], areas.length),
        value: joinWithinLimit(
          areas.map((area) => formatArea(texts, area)),
          others
        )
      });
    }
  }
  embed.addFields({
    name: texts.sources,
    value: `[${texts.sourceNames.jma}](${JMA_TSUNAMI_URL})${texts.dot}[${texts.sourceNames.p2pquake}](${P2PQUAKE_URL})`
  });

  if (hasMap) {
    embed.setImage(`attachment://${MAP_FILE_NAME}`);
  }

  const [first, ...rest] = tsunami.areas.filter(({ grade }) => grade === highest);
  const place = first ? `${texts.place(first.name)}${rest.length > 0 ? others(rest.length) : ""}${texts.gap}` : "";
  return { content: `⚠️ ${texts.label(grades[highest], `${place}${advice[highest]}`)}`, embeds: [embed] };
}
