import {
  ActionRowBuilder,
  EmbedBuilder,
  MessageFlags,
  StringSelectMenuBuilder,
  type ChatInputCommandInteraction,
  type MessageComponentInteraction
} from "discord.js";
import { QuakeConfigService } from "../services/quake-config-service.js";
import { QuakeNotificationService } from "../services/quake-notification-service.js";
import { QuakeEventRepository } from "../storage/repositories.js";
import type { QuakeSummary } from "../types/quake.js";
import { INFO_COLOR } from "../ui/format.js";
import { formatQuakeDetails, formatQuakeTitle } from "../ui/quake-message.js";
import { getTexts, type Texts } from "../ui/texts/index.js";

export const LATEST_MENU_ID = "quake-latest:choose";
const MENU_SIZE = 10;
const LABEL_LIMIT = 100;

function buildMenu(texts: Texts, events: QuakeSummary[], selected: string | null) {
  const menu = new StringSelectMenuBuilder()
    .setCustomId(LATEST_MENU_ID)
    .setPlaceholder(texts.replies.chooseQuake)
    .addOptions(
      events.map((event) => ({
        label: formatQuakeTitle(texts, event).slice(0, LABEL_LIMIT),
        description: texts.map.moment(event.occurredAt),
        value: event.id,
        default: event.id === selected
      }))
    );
  return new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(menu);
}

/** Shows recent quakes only to the person who asked. */
export class LatestQuakesHandler {
  constructor(
    private readonly configService: QuakeConfigService,
    private readonly events: QuakeEventRepository,
    private readonly notificationService: QuakeNotificationService
  ) {}

  async open(interaction: ChatInputCommandInteraction<"cached">): Promise<void> {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const { language } = await this.configService.get(interaction.guildId);
    const texts = getTexts(language);
    const events = await this.events.listLatest(MENU_SIZE);
    const [latest] = events;
    if (!latest) {
      await interaction.editReply({ content: texts.replies.noQuakes });
      return;
    }

    const count = interaction.options.getInteger("count") ?? 1;
    if (count === 1) {
      await this.show(interaction, latest.id, events);
      return;
    }
    const embed = new EmbedBuilder()
      .setTitle(texts.replies.recentQuakes)
      .setColor(INFO_COLOR)
      .addFields(
        events
          .slice(0, count)
          .map((event) => ({ name: formatQuakeTitle(texts, event), value: formatQuakeDetails(texts, event) }))
      );
    await interaction.editReply({ embeds: [embed], components: [buildMenu(texts, events, null)] });
  }

  async handle(interaction: MessageComponentInteraction): Promise<boolean> {
    if (interaction.customId !== LATEST_MENU_ID || !interaction.isStringSelectMenu() || !interaction.inCachedGuild()) {
      return false;
    }
    await interaction.deferUpdate();
    await this.show(interaction, interaction.values[0] ?? "", await this.events.listLatest(MENU_SIZE));
    return true;
  }

  private async show(
    interaction: ChatInputCommandInteraction<"cached"> | MessageComponentInteraction<"cached">,
    id: string,
    events: QuakeSummary[]
  ): Promise<void> {
    const { language, regions } = await this.configService.get(interaction.guildId);
    const texts = getTexts(language);
    const event = await this.events.findById(id);
    const components = events.length > 0 ? [buildMenu(texts, events, id)] : [];
    // Old quakes are deleted after a week, while the menu may still list them.
    const { content, embeds, files } = event
      ? await this.notificationService.renderQuake(event, language, regions)
      : { content: texts.replies.quakeGone, embeds: [], files: [] };
    await interaction.editReply({ content, embeds, files, components, attachments: [] });
  }
}
