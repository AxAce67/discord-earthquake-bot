import {
  EmbedBuilder,
  InteractionContextType,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
  type ChatInputCommandInteraction
} from "discord.js";
import { checkChannelAccess, findChannelProblem } from "../services/channel-access.js";
import { QuakeConfigService } from "../services/quake-config-service.js";
import { QuakeEventRepository } from "../storage/repositories.js";
import { QuakeNotificationService } from "../services/quake-notification-service.js";
import { buildHelpEmbed } from "../ui/help-embed.js";
import { buildQuakeMessage, formatQuakeDetails, formatQuakeTitle } from "../ui/quake-message.js";
import { buildSettingsEmbed } from "../ui/settings-panel.js";
import { SettingsPanelHandler } from "./settings-panel-handler.js";

const EPHEMERAL_FLAG = MessageFlags.Ephemeral as const;
const MANAGER_SUBCOMMANDS: ReadonlySet<string> = new Set(["setup", "settings", "disable", "test"]);

export const quakeCommands = [
  new SlashCommandBuilder()
    .setName("quake")
    .setDescription("地震通知の設定と確認を行います")
    .addSubcommand((subcommand) =>
      subcommand.setName("setup").setDescription("このチャンネルを地震通知チャンネルに設定します")
    )
    .addSubcommand((subcommand) =>
      subcommand.setName("settings").setDescription("通知先、震度、地域などをまとめて設定します")
    )
    .addSubcommand((subcommand) =>
      subcommand.setName("disable").setDescription("このサーバーでの地震通知を無効化します")
    )
    .addSubcommand((subcommand) =>
      subcommand.setName("status").setDescription("地震通知の現在の設定を表示します")
    )
    .addSubcommand((subcommand) =>
      subcommand.setName("test").setDescription("テスト用の地震通知を送信します")
    )
    .addSubcommand((subcommand) => subcommand.setName("help").setDescription("使い方と、届く情報の種類を説明します"))
    .addSubcommand((subcommand) =>
      subcommand
        .setName("latest")
        .setDescription("最近の地震情報を表示します")
        .addIntegerOption((option) =>
          option.setName("count").setDescription("表示件数（省略すると最新の1件を詳しく表示）").setMinValue(1).setMaxValue(5)
        )
    )
    .setContexts(InteractionContextType.Guild)
].map((command) => command.toJSON());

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
      await interaction.reply({
        content: "このコマンドは、bot が参加しているサーバー内でのみ使えます。",
        flags: EPHEMERAL_FLAG
      });
      return true;
    }

    const subcommand = interaction.options.getSubcommand();
    if (
      MANAGER_SUBCOMMANDS.has(subcommand) &&
      !interaction.memberPermissions.has(PermissionFlagsBits.ManageGuild)
    ) {
      await interaction.reply({
        content: "このコマンドには「サーバー管理」権限が必要です。",
        flags: EPHEMERAL_FLAG
      });
      return true;
    }

    switch (subcommand) {
      case "setup":
        await this.handleSetup(interaction);
        return true;
      case "settings":
        await this.settingsPanel.open(interaction);
        return true;
      case "disable":
        await this.handleDisable(interaction);
        return true;
      case "status":
        await this.handleStatus(interaction);
        return true;
      case "test":
        await this.handleTest(interaction);
        return true;
      case "help":
        await interaction.reply({ embeds: [buildHelpEmbed()], flags: EPHEMERAL_FLAG });
        return true;
      case "latest":
        await this.handleLatest(interaction);
        return true;
      default:
        return false;
    }
  }

  private async handleSetup(interaction: ChatInputCommandInteraction<"cached">): Promise<void> {
    await interaction.deferReply({ flags: EPHEMERAL_FLAG });
    const access = await checkChannelAccess(interaction.guild, interaction.channelId);
    if (!access.ok) {
      await interaction.editReply({ content: access.reason });
      return;
    }

    await this.configService.update(interaction.guildId, { enabled: true, channelId: interaction.channelId });
    await interaction.editReply({
      content: "このチャンネルに地震を通知します。\n震度や地域などの設定は `/quake settings` で変えられます。"
    });
  }

  private async handleDisable(interaction: ChatInputCommandInteraction<"cached">): Promise<void> {
    await this.configService.update(interaction.guildId, { enabled: false });
    await interaction.reply({
      content: "地震通知を止めました。再開するには `/quake settings` を使ってください。",
      flags: EPHEMERAL_FLAG
    });
  }

  private async handleStatus(interaction: ChatInputCommandInteraction<"cached">): Promise<void> {
    const settings = await this.configService.get(interaction.guildId);
    const problem = await findChannelProblem(interaction.guild, settings.channelId);
    await interaction.reply({ embeds: [buildSettingsEmbed(settings, problem)], flags: EPHEMERAL_FLAG });
  }

  private async handleTest(interaction: ChatInputCommandInteraction<"cached">): Promise<void> {
    // Interactions expire after 3 seconds.
    await interaction.deferReply({ flags: EPHEMERAL_FLAG });
    const access = await checkChannelAccess(interaction.guild, interaction.channelId);
    if (access.ok) {
      await this.notificationService.sendTestNotification(access.channel);
    }
    await interaction.editReply({ content: access.ok ? "テスト通知を送信しました。" : access.reason });
  }

  private async handleLatest(interaction: ChatInputCommandInteraction): Promise<void> {
    const count = interaction.options.getInteger("count") ?? 1;
    const events = await this.events.listLatest(count);

    if (events.length === 0) {
      await interaction.reply({
        content: "まだ地震情報を受け取っていません。",
        flags: EPHEMERAL_FLAG
      });
      return;
    }

    const [latest] = events;
    const detail = count === 1 && latest ? await this.events.findById(latest.id) : null;
    if (detail) {
      await interaction.reply({ embeds: buildQuakeMessage(detail).embeds, flags: EPHEMERAL_FLAG });
      return;
    }

    const embed = new EmbedBuilder()
      .setTitle("最近の地震")
      .setColor(0x1c7ed6)
      .addFields(events.map((event) => ({ name: formatQuakeTitle(event), value: formatQuakeDetails(event) })));
    await interaction.reply({ embeds: [embed], flags: EPHEMERAL_FLAG });
  }
}
