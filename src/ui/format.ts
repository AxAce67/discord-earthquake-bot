import type { EmbedBuilder } from "discord.js";

/** The content line is what push notifications and message previews show. */
export interface NoticeMessage {
  content: string;
  embeds: [EmbedBuilder];
}

export const OFFICIAL_NOTE = "必ず気象庁などの公式情報も確認してください";
export const NEUTRAL_COLOR = 0x868e96;
export const FIELD_LIMIT = 1024;

const momentFormat = new Intl.DateTimeFormat("ja-JP", {
  month: "long",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
  timeZone: "Asia/Tokyo"
});

export function formatMoment(timestamp: number): string {
  return `${momentFormat.format(timestamp)}ごろ（<t:${Math.floor(timestamp / 1000)}:R>）`;
}

/** Colors follow the JMA intensity palette. */
const SCALES: Readonly<Record<number, { value: string; color: number }>> = {
  10: { value: "1", color: 0xc8d2e6 },
  20: { value: "2", color: 0x00aaff },
  30: { value: "3", color: 0x0041ff },
  40: { value: "4", color: 0xfae696 },
  45: { value: "5弱", color: 0xffe600 },
  46: { value: "5弱以上（推定）", color: 0xffe600 },
  50: { value: "5強", color: 0xff9900 },
  55: { value: "6弱", color: 0xff2800 },
  60: { value: "6強", color: 0xa50021 },
  70: { value: "7", color: 0xb40068 }
};

export function formatScaleLabel(scale: number | null): string {
  const known = scale === null ? undefined : SCALES[scale];
  return known ? `震度${known.value}` : "震度不明";
}

export function getScaleColor(scale: number | null): number {
  return (scale === null ? undefined : SCALES[scale]?.color) ?? NEUTRAL_COLOR;
}
