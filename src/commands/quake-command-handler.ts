import {
  EmbedBuilder,
  InteractionContextType,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
  type ChatInputCommandInteraction
} from "discord.js";
import { checkChannelAccess } from "../services/channel-access.js";
import { QuakeConfigService } from "../services/quake-config-service.js";
import { QuakeEventRepository } from "../storage/repositories.js";
import { QuakeNotificationService } from "../services/quake-notification-service.js";
import { dateTimeFormat, formatScaleValue } from "../ui/format.js";
import { formatStatusLabel } from "../ui/quake-embed.js";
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
      subcommand.setName("settings").setDescription("通知先、震度、揺れ検知などをまとめて設定します")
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
    .addSubcommand((subcommand) =>
      subcommand
        .setName("latest")
        .setDescription("保存されている最新の地震情報を表示します")
        .addIntegerOption((option) =>
          option.setName("count").setDescription("表示件数").setMinValue(1).setMaxValue(5)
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
      content: "このチャンネルに地震を通知します。\n震度や揺れ検知の設定は `/quake settings` で変えられます。"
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
    await interaction.reply({ embeds: [buildSettingsEmbed(settings)], flags: EPHEMERAL_FLAG });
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
        content: "保存されている地震情報はまだありません。",
        flags: EPHEMERAL_FLAG
      });
      return;
    }

    const embed = new EmbedBuilder().setTitle("最新の地震情報").setColor(0xe67700);
    for (const event of events) {
      embed.addFields({
        name: `${dateTimeFormat.format(event.occurredAt)} / ${event.hypocenterName ?? "震源不明"}`,
        value: `最大震度: ${formatScaleValue(event.maxIntensity)}\nM${event.magnitude?.toFixed(1) ?? "?"} / 深さ ${
          event.depthKm !== null ? `${event.depthKm}km` : "不明"
        }\n状態: ${formatStatusLabel(event)}`
      });
    }

    await interaction.reply({ embeds: [embed], flags: EPHEMERAL_FLAG });
  }
}
