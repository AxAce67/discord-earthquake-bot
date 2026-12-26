import {
  EmbedBuilder,
  InteractionContextType,
  Locale,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
  type ChatInputCommandInteraction,
  type SlashCommandSubcommandsOnlyBuilder
} from "discord.js";
import { checkChannelAccess, findProblems } from "../services/channel-access.js";
import { QuakeConfigService } from "../services/quake-config-service.js";
import { QuakeEventRepository } from "../storage/repositories.js";
import { QuakeNotificationService } from "../services/quake-notification-service.js";
import type { Language } from "../types/quake.js";
import { INFO_COLOR } from "../ui/format.js";
import { getTexts, type Texts } from "../ui/texts/index.js";
import { buildHelpEmbed } from "../ui/help-embed.js";
import { formatQuakeDetails, formatQuakeTitle } from "../ui/quake-message.js";
import { buildSettingsEmbed } from "../ui/settings-panel.js";
import { SettingsPanelHandler } from "./settings-panel-handler.js";

const EPHEMERAL_FLAG = MessageFlags.Ephemeral as const;
const MANAGER_SUBCOMMANDS: ReadonlySet<string> = new Set(["setup", "settings", "disable", "test"]);

// Discord shows the Japanese descriptions to Japanese clients and the English ones to everyone else.
const SUBCOMMANDS = [
  ["setup", "Send earthquake alerts to this channel", "このチャンネルを地震通知チャンネルに設定します"],
  ["settings", "Change the channel, intensity, regions, mentions and language", "通知先、震度、地域、メンションなどをまとめて設定します"],
  ["disable", "Turn off earthquake alerts in this server", "このサーバーでの地震通知を止めます"],
  ["status", "Show the current alert settings", "地震通知の現在の設定を表示します"],
  ["test", "Send a test alert to this channel", "このチャンネルにテスト通知を送信します"],
  ["help", "Explain how to use the bot and what it sends", "使い方と、届く情報の種類を説明します"]
] as const;

function buildQuakeCommand(): SlashCommandSubcommandsOnlyBuilder {
  const command = new SlashCommandBuilder()
    .setName("quake")
    .setDescription("Earthquake alerts")
    .setDescriptionLocalizations({ ja: "地震通知の設定と確認を行います" })
    .setContexts(InteractionContextType.Guild)
    .addSubcommand((subcommand) =>
      subcommand
        .setName("latest")
        .setDescription("Show recent earthquakes")
        .setDescriptionLocalizations({ ja: "最近の地震情報を表示します" })
        .addIntegerOption((option) =>
          option
            .setName("count")
            .setDescription("How many to list (omit for the latest one in detail)")
            .setDescriptionLocalizations({ ja: "表示件数（省略すると最新の1件を詳しく表示）" })
            .setMinValue(1)
            .setMaxValue(5)
        )
    );
  for (const [name, description, japanese] of SUBCOMMANDS) {
    command.addSubcommand((subcommand) =>
      subcommand.setName(name).setDescription(description).setDescriptionLocalizations({ ja: japanese })
    );
  }
  return command;
}

export const quakeCommands = [buildQuakeCommand().toJSON()];

export class QuakeCommandHandler {
  constructor(
    private readonly configService: QuakeConfigService,
    private readonly events: QuakeEventRepository,
    private readonly notificationService: QuakeNotificationService,
    private readonly settingsPanel: SettingsPanelHandler
  ) {}

  async handle(interaction: ChatInputCommandInteraction): Promise<boolean> {
    if (interaction.commandName !== "quake") {
      return false;
    }

    if (!interaction.inCachedGuild()) {
      const { guildOnly } = getTexts(interaction.locale === Locale.Japanese ? "ja" : "en").replies;
      await interaction.reply({ content: guildOnly, flags: EPHEMERAL_FLAG });
      return true;
    }

    const settings = await this.configService.get(interaction.guildId);
    const texts = getTexts(settings.language);
    const subcommand = interaction.options.getSubcommand();
    if (
      MANAGER_SUBCOMMANDS.has(subcommand) &&
      !interaction.memberPermissions.has(PermissionFlagsBits.ManageGuild)
    ) {
      await interaction.reply({ content: texts.replies.needsManager, flags: EPHEMERAL_FLAG });
      return true;
    }

    switch (subcommand) {
      case "setup":
        await this.handleSetup(interaction, texts);
        return true;
      case "settings":
        await this.settingsPanel.open(interaction);
        return true;
      case "disable":
        await this.configService.update(interaction.guildId, { enabled: false });
        await interaction.reply({ content: texts.replies.disabled, flags: EPHEMERAL_FLAG });
        return true;
      case "status": {
        const problems = await findProblems(interaction.guild, settings);
        await interaction.reply({ embeds: [buildSettingsEmbed(settings, problems)], flags: EPHEMERAL_FLAG });
        return true;
      }
      case "test":
        await this.handleTest(interaction, settings.language);
        return true;
      case "help":
        await interaction.reply({ embeds: [buildHelpEmbed(texts)], flags: EPHEMERAL_FLAG });
        return true;
      case "latest":
        await this.handleLatest(interaction, settings.language);
        return true;
      default:
        return false;
    }
  }

  private async handleSetup(interaction: ChatInputCommandInteraction<"cached">, texts: Texts): Promise<void> {
    await interaction.deferReply({ flags: EPHEMERAL_FLAG });
    const access = await checkChannelAccess(interaction.guild, interaction.channelId);
    if (access.ok) {
      await this.configService.update(interaction.guildId, { enabled: true, channelId: interaction.channelId });
    }
    await interaction.editReply({
      content: access.ok ? texts.replies.setUp : texts.describeChannelProblem(access.problem)
    });
  }

  private async handleTest(interaction: ChatInputCommandInteraction<"cached">, language: Language): Promise<void> {
    // Interactions expire after 3 seconds.
    await interaction.deferReply({ flags: EPHEMERAL_FLAG });
    const texts = getTexts(language);
    const access = await checkChannelAccess(interaction.guild, interaction.channelId);
    if (access.ok) {
      await this.notificationService.sendTestNotification(access.channel, language);
    }
    await interaction.editReply({
      content: access.ok
        ? texts.replies.testSent(`<#${interaction.channelId}>`)
        : texts.describeChannelProblem(access.problem)
    });
  }

  private async handleLatest(interaction: ChatInputCommandInteraction, language: Language): Promise<void> {
    const texts = getTexts(language);
    const count = interaction.options.getInteger("count") ?? 1;
    const events = await this.events.listLatest(count);
    const [latest] = events;
    if (!latest) {
      await interaction.reply({ content: texts.replies.noQuakes, flags: EPHEMERAL_FLAG });
      return;
    }

    const detail = count === 1 ? await this.events.findById(latest.id) : null;
    if (detail) {
      await interaction.deferReply({ flags: EPHEMERAL_FLAG });
      await interaction.editReply(await this.notificationService.renderQuake(detail, language));
      return;
    }

    const embed = new EmbedBuilder()
      .setTitle(texts.replies.recentQuakes)
      .setColor(INFO_COLOR)
      .addFields(
        events.map((event) => ({ name: formatQuakeTitle(texts, event), value: formatQuakeDetails(texts, event) }))
      );
    await interaction.reply({ embeds: [embed], flags: EPHEMERAL_FLAG });
  }
}
