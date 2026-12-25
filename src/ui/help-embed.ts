import { EmbedBuilder } from "discord.js";
import { INFO_COLOR } from "./format.js";
import type { Texts } from "./texts/index.js";

export function buildHelpEmbed({ help }: Texts): EmbedBuilder {
  return new EmbedBuilder()
    .setTitle(help.title)
    .setColor(INFO_COLOR)
    .setDescription(help.description)
    .addFields(help.sections.map(({ name, lines }) => ({ name, value: lines.join("\n") })));
}
