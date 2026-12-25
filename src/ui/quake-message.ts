import { EmbedBuilder } from "discord.js";
import type { EewWarning, QuakeEvent, QuakeSummary } from "../types/quake.js";
import { isPreliminary } from "../domain/quake-event.js";
import {
  FIELD_LIMIT,
  NEUTRAL_COLOR,
  OFFICIAL_NOTE,
  formatMoment,
  formatScaleLabel,
  getScaleColor,
  type NoticeMessage
} from "./format.js";

const MAX_FELT_AREAS = 5;

const REPORT_LABELS: Readonly<Record<string, string>> = {
  ScalePrompt: "震度速報",
  Destination: "震源に関する情報",
  ScaleAndDestination: "震源・震度に関する情報",
  DetailScale: "震源・震度情報",
  Foreign: "遠地地震に関する情報"
};

interface TsunamiText {
  short: string;
  full: string;
}

const UNKNOWN_TSUNAMI: TsunamiText = {
  short: "津波は気象庁の発表を確認",
  full: "津波の情報はまだありません。沿岸部では気象庁の発表を確認してください。"
};

const TSUNAMI_TEXTS: Readonly<Record<string, TsunamiText>> = {
  None: { short: "津波の心配なし", full: "この地震による津波の心配はありません。" },
  Checking: { short: "津波は調査中", full: "津波の有無を調査中です。" },
  NonEffective: {
    short: "津波被害の心配なし",
    full: "若干の海面変動があるかもしれませんが、被害の心配はありません。"
  },
  Watch: {
    short: "津波注意報あり",
    full: "**この地震で津波注意報が発表されました。海から上がり、海岸から離れてください。**"
  },
  Warning: {
    short: "津波の警報・注意報あり",
    full: "**この地震で津波の警報または注意報が発表されました。海岸や川沿いから離れてください。**"
  }
};

function formatDepth(depthKm: number | null): string {
  if (depthKm === null) {
    return "不明";
  }
  return depthKm === 0 ? "ごく浅い" : `約${Math.round(depthKm)}km`;
}

function formatMagnitude(magnitude: number | null): string {
  return magnitude === null ? "不明" : `M${magnitude.toFixed(1)}`;
}

export function formatQuakeTitle({ maxIntensity, hypocenterName }: QuakeSummary | QuakeEvent): string {
  const intensity = maxIntensity === null ? null : `最大${formatScaleLabel(maxIntensity)}`;
  // Naming the place as the origin keeps it from reading as where the intensity was measured.
  if (hypocenterName) {
    return `${hypocenterName}で地震${intensity ? `　${intensity}` : ""}`;
  }
  return intensity ? `${intensity}の地震　震源は調査中` : "地震が発生";
}

export function formatQuakeDetails(event: QuakeSummary): string {
  return `${formatMoment(event.occurredAt)}\n${formatMagnitude(event.magnitude)}・深さ ${formatDepth(event.depthKm)}`;
}

function formatIntensities(intensities: Record<string, number>): string {
  const byScale = new Map<number, string[]>();
  for (const [prefecture, scale] of Object.entries(intensities)) {
    byScale.set(scale, [...(byScale.get(scale) ?? []), prefecture]);
  }
  return [...byScale]
    .sort(([a], [b]) => b - a)
    .map(([scale, prefectures]) => `**${formatScaleLabel(scale)}**　${prefectures.join("、")}`)
    .join("\n");
}

function formatWarningAreas(eew: EewWarning): string {
  const byPref = new Map<string, string[]>();
  for (const { pref, name } of eew.areas) {
    byPref.set(pref, [...(byPref.get(pref) ?? []), name]);
  }
  const detailed = [...byPref].map(([pref, names]) => `**${pref}**　${names.join("、")}`).join("\n");
  const text = detailed.length <= FIELD_LIMIT ? detailed : [...byPref.keys()].join("、").slice(0, FIELD_LIMIT);
  return text || "不明";
}

function formatSources(event: QuakeEvent): string {
  const links = ["[気象庁](https://www.jma.go.jp/bosai/map.html#contents=earthquake_map)"];
  if (event.sourcesSeen.includes("p2pquake")) {
    links.push("[P2P地震情報](https://www.p2pquake.net/)");
  }
  if (event.sourceUrl) {
    links.push(`[Yahoo!天気・災害](${event.sourceUrl})`);
  }
  return links.join("・");
}

function buildPreliminaryMessage(event: QuakeEvent): NoticeMessage {
  const embed = new EmbedBuilder().setColor(NEUTRAL_COLOR).setFooter({ text: OFFICIAL_NOTE });
  const moment = formatMoment(event.occurredAt);

  switch (event.status) {
    case "suspected": {
      const areas = event.feltAreas.slice(0, MAX_FELT_AREAS).join("、") || "不明";
      embed
        .setAuthor({ name: "揺れの検知（未確認）" })
        .setTitle("地震が発生した可能性があります")
        .setDescription(
          `${moment}\n利用者の報告を自動で解析したもので、誤検知の場合があります。気象庁の発表が届きしだい、このメッセージを更新します。`
        )
        .addFields({ name: "揺れの報告が多い地域", value: areas });
      return { content: `【未確認】揺れを検知しました　${areas}`, embeds: [embed] };
    }
    case "withdrawn":
      embed
        .setAuthor({ name: "揺れの検知（発表なし）" })
        .setTitle("地震の発表はありませんでした")
        .setDescription(`${moment}\n気象庁の地震情報を確認できませんでした。誤検知だった可能性があります。`);
      return { content: "【発表なし】先ほどの揺れの検知は、誤検知の可能性があります", embeds: [embed] };
    case "cancelled":
      embed
        .setAuthor({ name: "緊急地震速報（取消）" })
        .setTitle("緊急地震速報は取り消されました")
        .setDescription(`${moment}\n先ほどの緊急地震速報（警報）は取り消されました。`);
      return { content: "【取消】緊急地震速報（警報）は取り消されました", embeds: [embed] };
    default: {
      const hypocenter = event.eew?.hypocenterName;
      embed
        .setAuthor({ name: `緊急地震速報（警報）${event.eew ? `　第${event.eew.serial}報` : ""}` })
        .setTitle("強い揺れに警戒してください")
        .setColor(0xe03131)
        .setDescription(
          `**頭を守り、丈夫な机の下などに隠れてください。あわてて外に飛び出さないでください。**\n${moment}に地震が発生したと推定`
        )
        .addFields({ name: "強い揺れなどが予想される地域", value: event.eew ? formatWarningAreas(event.eew) : "不明" });
      if (hypocenter) {
        embed.addFields({ name: "推定される震源", value: hypocenter });
      }
      return {
        content: `⚠️【緊急地震速報】強い揺れに警戒${hypocenter ? `　${hypocenter}で地震` : ""}`,
        embeds: [embed]
      };
    }
  }
}

function buildReportMessage(event: QuakeEvent): NoticeMessage {
  const title = formatQuakeTitle(event);
  const label = REPORT_LABELS[event.issueType ?? ""] ?? "地震情報";
  const tsunami = TSUNAMI_TEXTS[event.tsunamiStatus ?? ""] ?? UNKNOWN_TSUNAMI;
  const lines = [formatMoment(event.occurredAt), tsunami.full];
  if (event.eew) {
    lines.push(`緊急地震速報（警報）は${event.eew.cancelled ? "取り消されました" : "発表されました"}。`);
  }

  const embed = new EmbedBuilder()
    .setAuthor({ name: label })
    .setTitle(title)
    .setColor(getScaleColor(event.maxIntensity))
    .setDescription(lines.join("\n"))
    .setFooter({ text: event.status === "final" ? OFFICIAL_NOTE : `続報で更新します・${OFFICIAL_NOTE}` });
  if (event.magnitude !== null || event.depthKm !== null) {
    embed.addFields(
      { name: "規模", value: formatMagnitude(event.magnitude), inline: true },
      { name: "深さ", value: formatDepth(event.depthKm), inline: true }
    );
  }
  const intensities = formatIntensities(event.intensities);
  if (intensities) {
    embed.addFields({ name: "各地の震度", value: intensities });
  }
  embed.addFields({ name: "情報源", value: formatSources(event) });
  if (event.imageUrl) {
    embed.setImage(event.imageUrl);
  }

  return { content: `【${label}】${title}　${tsunami.short}`, embeds: [embed] };
}

export function buildQuakeMessage(event: QuakeEvent): NoticeMessage {
  const message = isPreliminary(event) ? buildPreliminaryMessage(event) : buildReportMessage(event);
  message.embeds[0].setTimestamp(event.updatedAt);
  return message;
}

export function buildTestMessage(): NoticeMessage {
  const now = Date.now();
  const message = buildReportMessage({
    id: "test",
    canonicalEventId: null,
    jmaEventId: null,
    temporaryEventKey: "test",
    sourceFirst: "p2pquake",
    occurredAt: now,
    hypocenterName: "架空の場所",
    latitude: null,
    longitude: null,
    depthKm: 10,
    magnitude: 4.2,
    maxIntensity: 30,
    tsunamiStatus: "None",
    issueType: "DetailScale",
    status: "final",
    rawFastPayload: "{}",
    rawAuthoritativePayload: null,
    sourcesSeen: ["p2pquake"],
    eew: null,
    feltAreas: [],
    intensities: { 東京: 30, 千葉: 20, 神奈川: 20, 埼玉: 10 },
    lastIssuedAt: now,
    imageUrl: null,
    sourceUrl: null,
    createdAt: now,
    updatedAt: now
  });
  const [embed] = message.embeds;
  embed.setAuthor({ name: "テスト通知" }).setTitle(`【テスト】${embed.data.title}`);
  return { content: "【テスト】これはテスト通知です。実際の地震ではありません。", embeds: [embed] };
}
