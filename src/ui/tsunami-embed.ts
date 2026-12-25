import { EmbedBuilder } from "discord.js";
import { getHighestGrade } from "../domain/tsunami.js";
import type { TsunamiArea, TsunamiEvent, TsunamiGrade } from "../types/tsunami.js";
import { dateTimeFormat } from "./format.js";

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

const FIELD_LIMIT = 1024;

function formatAreas(areas: TsunamiArea[]): string {
  const lines = areas.map(({ name, height, arrival }) => {
    const details = [height && `高さ ${height}`, arrival].filter(Boolean).join(" / ");
    return details ? `**${name}** ${details}` : `**${name}**`;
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

export function buildTsunamiEmbed(tsunami: TsunamiEvent): EmbedBuilder {
  const highest = getHighestGrade(tsunami.areas);
  const embed = new EmbedBuilder()
    .setFooter({ text: "気象庁などの公式情報も確認してください" })
    .setTimestamp(new Date(tsunami.issuedAt));

  if (tsunami.cancelled) {
    return embed
      .setTitle("津波の警報・注意報は解除されました")
      .setColor(0x868e96)
      .setDescription("海面の変動が続く場合があります。海に入るときは、引き続き注意してください。")
      .addFields({ name: "解除時刻", value: dateTimeFormat.format(tsunami.issuedAt) });
  }

  embed
    .setTitle(TSUNAMI_LABELS[highest])
    .setColor(COLORS[highest])
    .setDescription(`**${TSUNAMI_ADVICE[highest]}**`)
    .addFields({ name: "発表時刻", value: dateTimeFormat.format(tsunami.issuedAt) });
  for (const grade of ["major", "warning", "watch", "unknown"] as const) {
    const areas = tsunami.areas.filter((area) => area.grade === grade);
    if (areas.length > 0) {
      embed.addFields({ name: TSUNAMI_LABELS[grade], value: formatAreas(areas) });
    }
  }
  return embed;
}
