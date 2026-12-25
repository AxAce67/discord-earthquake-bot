import {
  MessageFlags,
  PermissionFlagsBits,
  type ChatInputCommandInteraction,
  type MessageComponentInteraction
} from "discord.js";
import { checkChannelAccess, findChannelProblem } from "../services/channel-access.js";
import { QuakeConfigService, type GuildSettingsChanges } from "../services/quake-config-service.js";
import { QuakeNotificationService } from "../services/quake-notification-service.js";
import { PREFECTURES } from "../domain/prefectures.js";
import {
  EAST_PREFECTURES,
  PANEL_IDS,
  THRESHOLDS,
  WEST_PREFECTURES,
  buildSettingsPanel
} from "../ui/settings-panel.js";

export class SettingsPanelHandler {
  constructor(
    private readonly configService: QuakeConfigService,
    private readonly notificationService: QuakeNotificationService
  ) {}

  async open(interaction: ChatInputCommandInteraction<"cached">): Promise<void> {
    const settings = await this.configService.get(interaction.guildId);
    const problem = await findChannelProblem(interaction.guild, settings.channelId);
    await interaction.reply({ ...buildSettingsPanel(settings, problem), flags: MessageFlags.Ephemeral });
  }

  async handle(interaction: MessageComponentInteraction): Promise<boolean> {
    if (!(Object.values(PANEL_IDS) as string[]).includes(interaction.customId) || !interaction.inCachedGuild()) {
      return false;
    }

    // The panel stays usable after its owner loses the permission.
    if (!interaction.memberPermissions.has(PermissionFlagsBits.ManageGuild)) {
      await this.explain(interaction, "設定の変更には「サーバー管理」権限が必要です。");
      return true;
    }

    await interaction.deferUpdate();
    if (interaction.customId === PANEL_IDS.test) {
      await this.sendTest(interaction);
      return true;
    }

    const result = await this.resolveChanges(interaction);
    if (typeof result === "string") {
      await this.explain(interaction, result);
    }
    const settings =
      typeof result === "string"
        ? await this.configService.get(interaction.guildId)
        : await this.configService.update(interaction.guildId, result);
    const problem = await findChannelProblem(interaction.guild, settings.channelId);
    await interaction.editReply(buildSettingsPanel(settings, problem));
    return true;
  }

  /** Returns a message for the user when the change cannot be applied. */
  private async resolveChanges(
    interaction: MessageComponentInteraction<"cached">
  ): Promise<GuildSettingsChanges | string> {
    const current = await this.configService.get(interaction.guildId);

    if (interaction.isChannelSelectMenu()) {
      const channelId = interaction.values[0];
      if (!channelId) {
        return {};
      }
      const access = await checkChannelAccess(interaction.guild, channelId);
      // Choosing the first channel also starts notifications; later changes keep them as they are.
      return access.ok ? { channelId, enabled: current.enabled || current.channelId === null } : access.reason;
    }

    if (interaction.customId === PANEL_IDS.regionsEast || interaction.customId === PANEL_IDS.regionsWest) {
      // Each menu covers half of the country, so keep what the other one selected.
      const covered = interaction.customId === PANEL_IDS.regionsEast ? EAST_PREFECTURES : WEST_PREFECTURES;
      const selected = interaction.isStringSelectMenu() ? interaction.values : [];
      const regions = PREFECTURES.filter((name) =>
        (covered.includes(name) ? selected : current.regions).includes(name)
      );
      return { regions };
    }

    if (interaction.isStringSelectMenu()) {
      const threshold = Number(interaction.values[0]);
      return (THRESHOLDS as readonly number[]).includes(threshold) ? { thresholdIntensity: threshold } : {};
    }

    if (interaction.customId === PANEL_IDS.shaking) {
      return { notifyShaking: !current.notifyShaking };
    }
    if (interaction.customId === PANEL_IDS.tsunami) {
      return { notifyTsunami: !current.notifyTsunami };
    }

    if (current.enabled) {
      return { enabled: false };
    }
    if (!current.channelId) {
      return "先に通知先のチャンネルを選んでください。";
    }
    const access = await checkChannelAccess(interaction.guild, current.channelId);
    return access.ok ? { enabled: true } : access.reason;
  }

  private async sendTest(interaction: MessageComponentInteraction<"cached">): Promise<void> {
    const { channelId } = await this.configService.get(interaction.guildId);
    if (!channelId) {
      await this.explain(interaction, "先に通知先のチャンネルを選んでください。");
      return;
    }

    const access = await checkChannelAccess(interaction.guild, channelId);
    if (access.ok) {
      await this.notificationService.sendTestNotification(access.channel);
    }
    await this.explain(interaction, access.ok ? `<#${channelId}> にテスト通知を送信しました。` : access.reason);
  }

  private async explain(interaction: MessageComponentInteraction, content: string): Promise<void> {
    const payload = { content, flags: MessageFlags.Ephemeral } as const;
    await (interaction.deferred ? interaction.followUp(payload) : interaction.reply(payload));
  }
}
