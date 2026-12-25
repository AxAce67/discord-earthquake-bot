import { EmbedBuilder } from "discord.js";
import { getHighestGrade } from "../domain/tsunami.js";
import type { TsunamiArea, TsunamiEvent, TsunamiGrade } from "../types/tsunami.js";
import { FIELD_LIMIT, NEUTRAL_COLOR, OFFICIAL_NOTE, formatMoment, type NoticeMessage } from "./format.js";

export const TSUNAMI_LABELS: Readonly<Record<TsunamiGrade, string>> = {
  major: "大津波警報",
  warning: "津波警報",
  watch: "津波注意報",
  unknown: "津波予報"
};

const COLORS: Readonly<Record<TsunamiGrade, number>> = {
  major: 0x7b2cbf,
  warning: 0xe03131,
  watch: 0xf08c00,
  unknown: 0x1c7ed6
};

const EVACUATE = "沿岸部や川沿いにいる人は、ただちに高台や避難ビルなど安全な場所へ避難してください。";
export const TSUNAMI_ADVICE: Readonly<Record<TsunamiGrade, string>> = {
  major: EVACUATE,
  warning: EVACUATE,
  watch: "海の中にいる人はただちに海から上がり、海岸から離れてください。",
  unknown: "今後の情報に注意してください。"
};

function formatAreas(areas: TsunamiArea[]): string {
  const lines = areas.map(({ name, height, arrival }) => {
    const details = [height, arrival].filter(Boolean).join("・");
    return details ? `**${name}**　${details}` : `**${name}**`;
  });

  let text = "";
  for (const [index, line] of lines.entries()) {
    const rest = `\nほか${lines.length - index}地域`;
    if (text.length + line.length + 1 + rest.length > FIELD_LIMIT) {
      return text + rest;
    }
    text += text ? `\n${line}` : line;
  }
  return text;
}

export function buildTsunamiMessage(tsunami: TsunamiEvent): NoticeMessage {
  const moment = formatMoment(tsunami.issuedAt);
  const embed = new EmbedBuilder().setFooter({ text: OFFICIAL_NOTE }).setTimestamp(tsunami.issuedAt);

  if (tsunami.cancelled) {
    embed
      .setAuthor({ name: "津波予報" })
      .setTitle("津波の警報・注意報は解除されました")
      .setColor(NEUTRAL_COLOR)
      .setDescription(`${moment}に解除\n海面の変動が続く場合があります。海に入るときは、引き続き注意してください。`);
    return { content: "【解除】津波の警報・注意報は解除されました", embeds: [embed] };
  }

  const highest = getHighestGrade(tsunami.areas);
  const label = TSUNAMI_LABELS[highest];
  embed
    .setAuthor({ name: "津波予報" })
    .setTitle(`${label}が発表されています`)
    .setColor(COLORS[highest])
    .setDescription(`**${TSUNAMI_ADVICE[highest]}**\n${moment}の発表。予想される高さと到達時刻は目安です。`);
  for (const grade of ["major", "warning", "watch", "unknown"] as const) {
    const areas = tsunami.areas.filter((area) => area.grade === grade);
    if (areas.length > 0) {
      embed.addFields({ name: `${TSUNAMI_LABELS[grade]}（${areas.length}地域）`, value: formatAreas(areas) });
    }
  }
  embed.addFields({
    name: "情報源",
    value: "[気象庁](https://www.jma.go.jp/bosai/map.html#contents=tsunami)・[P2P地震情報](https://www.p2pquake.net/)"
  });

  const [first, ...others] = tsunami.areas.filter(({ grade }) => grade === highest);
  const place = first ? `${first.name}${others.length > 0 ? `ほか${others.length}地域` : ""}　` : "";
  return { content: `⚠️【${label}】${place}${TSUNAMI_ADVICE[highest]}`, embeds: [embed] };
}
