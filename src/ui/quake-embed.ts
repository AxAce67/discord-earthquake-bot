import { EmbedBuilder } from "discord.js";
import type { EewWarning, QuakeEvent } from "../types/quake.js";
import { isPreliminary } from "../domain/quake-event.js";
import { dateTimeFormat, formatScaleLabel } from "./format.js";

function formatDepth(depthKm: number | null): string {
  if (depthKm === null) {
    return "不明";
  }

  if (depthKm === 0) {
    return "ごく浅い";
  }

  return `${Math.round(depthKm)}km`;
}

function formatMagnitude(magnitude: number | null): string {
  if (magnitude === null || magnitude < 0) {
    return "不明";
  }

  return magnitude.toFixed(1);
}

function formatTsunamiStatus(status: string | null): string {
  switch (status) {
    case "None":
      return "津波の心配なし";
    case "Checking":
      return "津波調査中";
    case "NonEffective":
      return "若干の海面変動の可能性あり";
    case "Watch":
      return "津波注意報";
    case "Warning":
      return "津波予報あり";
    default:
      return "不明";
  }
}

const PRELIMINARY_LABELS: Partial<Record<QuakeEvent["status"], string>> = {
  suspected: "未確認",
  withdrawn: "発表なし",
  warning: "警報",
  cancelled: "取消"
};

export function formatStatusLabel(event: Pick<QuakeEvent, "status" | "issueType">): string {
  const preliminary = PRELIMINARY_LABELS[event.status];
  if (preliminary) {
    return preliminary;
  }

  if (event.status === "final") {
    return "詳細確定";
  }

  if (event.status === "detailed") {
    if (event.issueType === "Destination" || event.issueType === "ScaleAndDestination") {
      return "震源確定";
    }

    return "更新";
  }

  return "速報";
}

function getEmbedColor(event: QuakeEvent): number {
  const isUnconfirmed =
    event.status === "detected" ||
    event.hypocenterName === null ||
    event.magnitude === null ||
    event.depthKm === null;

  if (isUnconfirmed) {
    return 0x868e96;
  }

  const intensity = event.maxIntensity ?? 0;

  if (intensity >= 60) {
    return 0x9c1c1c;
  }

  if (intensity >= 50) {
    return 0xc92a2a;
  }

  if (intensity >= 45) {
    return 0xd9480f;
  }

  if (intensity >= 40) {
    return 0xf08c00;
  }

  if (intensity >= 30) {
    return 0xf59f00;
  }

  if (intensity >= 20) {
    return 0x2b8a3e;
  }

  return 0x1c7ed6;
}

function buildSourceFieldValue(event: QuakeEvent): string {
  const links: string[] = [];

  if (event.sourcesSeen.includes("p2pquake")) {
    links.push("[P2PQuake](https://www.p2pquake.net/)");
  }

  if (event.sourceUrl) {
    links.push(`[Yahoo 地震詳細](${event.sourceUrl})`);
  } else if (event.sourcesSeen.includes("yahoo")) {
    links.push("[Yahoo 地震情報](https://typhoon.yahoo.co.jp/weather/jp/earthquake/list/)");
  }

  if (event.sourcesSeen.includes("jma")) {
    links.push("[気象庁](https://www.jma.go.jp/)");
  }

  return links.length > 0 ? links.join(" / ") : "不明";
}

function formatHypocenter(event: QuakeEvent): string {
  if (event.hypocenterName) {
    return event.hypocenterName;
  }
  return event.eew?.hypocenterName ? `${event.eew.hypocenterName}（推定）` : "不明";
}

function formatWarningAreas(eew: EewWarning): string {
  const byPref = new Map<string, string[]>();
  for (const { pref, name } of eew.areas) {
    byPref.set(pref, [...(byPref.get(pref) ?? []), name]);
  }

  const detailed = [...byPref].map(([pref, names]) => `**${pref}**: ${names.join("、")}`).join("\n");
  // Embed fields are limited to 1024 characters.
  const text = detailed.length <= 1024 ? detailed : [...byPref.keys()].join("、").slice(0, 1024);
  return text || "不明";
}

function buildPreliminaryEmbed(event: QuakeEvent): EmbedBuilder {
  const embed = new EmbedBuilder();
  const time = dateTimeFormat.format(event.occurredAt);
  const feltAreas = event.feltAreas.join("、") || "不明";

  if (event.status === "suspected") {
    return embed
      .setTitle("揺れを検知（未確認）")
      .setColor(0x868e96)
      .setDescription(
        "地震が発生した可能性があります。利用者の報告を自動で解析したもので、誤検知の場合があります。\n気象庁の発表が届きしだい、このメッセージを更新します。"
      )
      .addFields(
        { name: "検知時刻", value: time, inline: true },
        { name: "報告が多い地域", value: feltAreas, inline: true }
      );
  }

  if (event.status === "withdrawn") {
    return embed
      .setTitle("揺れの検知（発表なし）")
      .setColor(0xced4da)
      .setDescription("対応する気象庁の地震情報を確認できませんでした。誤検知だった可能性があります。")
      .addFields({ name: "検知時刻", value: time, inline: true });
  }

  if (event.status === "cancelled") {
    return embed
      .setTitle("緊急地震速報（取消）")
      .setColor(0x868e96)
      .setDescription("先ほどの緊急地震速報（警報）は取り消されました。")
      .addFields({ name: "推定発生時刻", value: time, inline: true });
  }

  embed
    .setTitle("緊急地震速報（警報）")
    .setColor(0xe03131)
    .setDescription("**強い揺れに警戒し、身の安全を確保してください。**\n推定に基づく情報のため、更新や取り消しの場合があります。")
    .addFields(
      { name: "推定発生時刻", value: time, inline: true },
      { name: "震源", value: formatHypocenter(event), inline: true }
    );
  if (event.eew) {
    embed.addFields(
      { name: "第何報", value: `第${event.eew.serial}報`, inline: true },
      { name: "強い揺れなどが予想される地域", value: formatWarningAreas(event.eew), inline: false }
    );
  }
  return embed;
}

function buildReportEmbed(event: QuakeEvent, updateReason: string): EmbedBuilder {
  const embed = new EmbedBuilder()
    .setTitle(event.status === "detected" ? "地震速報" : "地震情報")
    .setColor(getEmbedColor(event))
    .addFields(
      { name: "発生時刻", value: dateTimeFormat.format(event.occurredAt), inline: true },
      { name: "震源", value: formatHypocenter(event), inline: true },
      { name: "最大震度", value: formatScaleLabel(event.maxIntensity), inline: true },
      { name: "マグニチュード", value: formatMagnitude(event.magnitude), inline: true },
      { name: "深さ", value: formatDepth(event.depthKm), inline: true },
      { name: "津波", value: formatTsunamiStatus(event.tsunamiStatus), inline: true },
      { name: "状態", value: formatStatusLabel(event), inline: true },
      { name: "更新内容", value: updateReason, inline: true }
    );
  if (event.eew) {
    embed.addFields({
      name: "緊急地震速報（警報）",
      value: event.eew.cancelled ? "取り消されました" : "発表されました",
      inline: true
    });
  }
  embed.addFields({ name: "ソース", value: buildSourceFieldValue(event), inline: false });
  if (event.imageUrl) {
    embed.setImage(event.imageUrl);
  }
  return embed;
}

export function buildQuakeEmbed(event: QuakeEvent, updateReason = "情報更新"): EmbedBuilder {
  const embed = isPreliminary(event) ? buildPreliminaryEmbed(event) : buildReportEmbed(event, updateReason);
  return embed
    .setFooter({ text: `気象庁などの公式情報も確認してください | event_id: ${event.id}` })
    .setTimestamp(new Date(event.updatedAt));
}
