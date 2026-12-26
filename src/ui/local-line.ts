import { isAreaInRegions, listAreaPrefectures } from "../domain/prefectures.js";
import { getGradeRank, getHighestGrade } from "../domain/tsunami.js";
import type { Language, QuakeEvent } from "../types/quake.js";
import type { TsunamiEvent } from "../types/tsunami.js";
import { formatScale, type NoticeMessage } from "./format.js";
import { getTexts } from "./texts/index.js";

const MAX_REGIONS = 3;

/** Puts what matters to the chosen regions first, where push notifications show it. */
export function addLocalLine(message: NoticeMessage, line: string | null): NoticeMessage {
  return line ? { ...message, content: `📍 **${line}**\n${message.content}` } : message;
}

export function describeLocalQuake(event: QuakeEvent, language: Language, regions: readonly string[]): string | null {
  const texts = getTexts(language);
  const join = (items: string[]): string =>
    texts.list(items.slice(0, MAX_REGIONS)) +
    (items.length > MAX_REGIONS ? texts.tsunami.others(items.length - MAX_REGIONS) : "");

  if (event.status === "warning") {
    const warned = regions.filter((region) => event.eew?.areas.some(({ pref }) => listAreaPrefectures(pref).includes(region)));
    return warned.length > 0 ? texts.warning.local(join(warned.map(texts.place))) : null;
  }
  // Early reports only list strong shaking, so a missing region does not mean that it was not felt there.
  const felt = regions
    .flatMap((region) => {
      const scale = event.intensities[region];
      return scale ? [{ region, scale }] : [];
    })
    .sort((a, b) => b.scale - a.scale);
  return felt.length > 0 ? join(felt.map(({ region, scale }) => `${texts.place(region)} ${formatScale(texts, scale)}`)) : null;
}

export function describeLocalTsunami(
  { areas, cancelled }: TsunamiEvent,
  language: Language,
  regions: readonly string[]
): string | null {
  const local = areas.filter(({ name }) => isAreaInRegions(name, regions));
  if (regions.length === 0 || cancelled || local.length === 0) {
    return null;
  }
  const { place, tsunami } = getTexts(language);
  const highest = getHighestGrade(local);
  const [first, ...rest] = local.filter(({ grade }) => getGradeRank(grade) === getGradeRank(highest));
  const names = first ? place(first.name) + (rest.length > 0 ? tsunami.others(rest.length) : "") : "";
  return tsunami.local(names, tsunami.grades[highest]);
}
