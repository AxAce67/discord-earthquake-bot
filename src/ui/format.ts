import type { EmbedBuilder } from "discord.js";
import type { Texts } from "./texts/index.js";

/** The content line is what push notifications and message previews show. */
export interface NoticeMessage {
  content: string;
  embeds: [EmbedBuilder];
  /** Describes the map to screen readers, including what only the map shows. */
  alt?: string;
}

export const MAP_FILE_NAME = "map.png";
export const NEUTRAL_COLOR = 0x868e96;
export const INFO_COLOR = 0x1c7ed6;
export const FIELD_LIMIT = 1024;

export const JMA_QUAKE_URL = "https://www.jma.go.jp/bosai/map.html#contents=earthquake_map";
export const JMA_TSUNAMI_URL = "https://www.jma.go.jp/bosai/map.html#contents=tsunami";
export const P2PQUAKE_URL = "https://www.p2pquake.net/";

/** Follows the JMA intensity palette. */
const SCALE_COLORS: Readonly<Record<number, number>> = {
  10: 0xc8d2e6,
  20: 0x00aaff,
  30: 0x0041ff,
  40: 0xfae696,
  45: 0xffe600,
  46: 0xffe600,
  50: 0xff9900,
  55: 0xff2800,
  60: 0xa50021,
  70: 0xb40068
};

export function getScaleColor(scale: number | null): number {
  return (scale === null ? undefined : SCALE_COLORS[scale]) ?? NEUTRAL_COLOR;
}

export function formatScale(texts: Texts, scale: number): string {
  return texts.scales[scale] ?? texts.unknownScale;
}

export function formatMoment(texts: Texts, timestamp: number): string {
  return texts.moment(timestamp, `<t:${Math.floor(timestamp / 1000)}:R>`);
}

/** Joins as many lines as fit in an embed field and counts the rest. */
export function joinWithinLimit(lines: string[], describeRest: (count: number) => string): string {
  let text = "";
  for (const [index, line] of lines.entries()) {
    const rest = `\n${describeRest(lines.length - index).trim()}`;
    if (text.length + line.length + 1 + rest.length > FIELD_LIMIT) {
      return text + rest;
    }
    text += text ? `\n${line}` : line;
  }
  return text;
}
