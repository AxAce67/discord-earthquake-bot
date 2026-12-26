import {
  MessageFlags,
  PermissionFlagsBits,
  type ChatInputCommandInteraction,
  type MessageComponentInteraction
} from "discord.js";
import { PREFECTURES } from "../domain/prefectures.js";
import { checkChannelAccess, findProblems } from "../services/channel-access.js";
import { QuakeConfigService, type GuildSettingsChanges } from "../services/quake-config-service.js";
import { QuakeNotificationService } from "../services/quake-notification-service.js";
import type { GuildQuakeSettings, Language } from "../types/quake.js";
import {
  EAST_PREFECTURES,
  MENTION_THRESHOLDS,
  PANEL_IDS,
  SECOND_PAGE_IDS,
  THRESHOLDS,
  WEST_PREFECTURES,
  buildSecondPage,
  buildSettingsPanel
} from "../ui/settings-panel.js";
import { LANGUAGE_NAMES, getTexts } from "../ui/texts/index.js";

type PanelInteraction = MessageComponentInteraction<"cached">;

export class SettingsPanelHandler {
  constructor(
    private readonly configService: QuakeConfigService,
    private readonly notificationService: QuakeNotificationService
  ) {}

  async open(interaction: ChatInputCommandInteraction<"cached">): Promise<void> {
    const settings = await this.configService.get(interaction.guildId);
    const problems = await findProblems(interaction.guild, settings);
    await interaction.reply({ ...buildSettingsPanel(settings, problems), flags: MessageFlags.Ephemeral });
  }

  async handle(interaction: MessageComponentInteraction): Promise<boolean> {
    if (!(Object.values(PANEL_IDS) as string[]).includes(interaction.customId) || !interaction.inCachedGuild()) {
      return false;
    }

    const current = await this.configService.get(interaction.guildId);
    const { replies } = getTexts(current.language);
    // The panel stays usable after its owner loses the permission.
    if (!interaction.memberPermissions.has(PermissionFlagsBits.ManageGuild)) {
      await this.explain(interaction, replies.needsManager);
      return true;
    }

    await interaction.deferUpdate();
    if (interaction.customId === PANEL_IDS.test) {
      await this.sendTest(interaction, current);
      return true;
    }

    const result = await this.resolveChanges(interaction, current);
    let settings = current;
    if (typeof result === "string") {
      await this.explain(interaction, result);
    } else if (Object.keys(result).length > 0) {
      settings = await this.configService.update(interaction.guildId, result);
    }

    const problems = await findProblems(interaction.guild, settings);
    const buildPage = SECOND_PAGE_IDS.includes(interaction.customId) ? buildSecondPage : buildSettingsPanel;
    await interaction.editReply(buildPage(settings, problems));
    return true;
  }

  /** Returns a message for the user when the change cannot be applied. */
  private async resolveChanges(
    interaction: PanelInteraction,
    current: GuildQuakeSettings
  ): Promise<GuildSettingsChanges | string> {
    const values: readonly string[] = interaction.isAnySelectMenu() ? interaction.values : [];
    const [value] = values;

    switch (interaction.customId) {
      case PANEL_IDS.channel: {
        if (!value) {
          return {};
        }
        // Choosing the first channel also starts notifications; later changes keep them as they are.
        const enabled = current.enabled || current.channelId === null;
        return this.withAccess(interaction, current, value, { channelId: value, enabled });
      }
      case PANEL_IDS.threshold:
        return THRESHOLDS.includes(Number(value)) ? { thresholdIntensity: Number(value) } : {};
      case PANEL_IDS.regionsEast:
      case PANEL_IDS.regionsWest: {
        // Each menu covers half of the country, so keep what the other one selected.
        const covered = interaction.customId === PANEL_IDS.regionsEast ? EAST_PREFECTURES : WEST_PREFECTURES;
        return {
          regions: PREFECTURES.filter((name) => (covered.includes(name) ? values : current.regions).includes(name))
        };
      }
      case PANEL_IDS.shaking:
        return { notifyShaking: !current.notifyShaking };
      case PANEL_IDS.tsunami:
        return { notifyTsunami: !current.notifyTsunami };
      case PANEL_IDS.overseas:
        return { notifyOverseas: !current.notifyOverseas };
      case PANEL_IDS.mentionRole:
        // The ID of @everyone equals the server ID.
        return { mentionRoleId: value && value !== interaction.guildId ? value : null };
      case PANEL_IDS.mentionThreshold:
        return MENTION_THRESHOLDS.includes(Number(value)) ? { mentionThreshold: Number(value) } : {};
      case PANEL_IDS.language:
        return value && Object.hasOwn(LANGUAGE_NAMES, value) ? { language: value as Language } : {};
      case PANEL_IDS.enabled:
        if (current.enabled) {
          return { enabled: false };
        }
        return current.channelId
          ? this.withAccess(interaction, current, current.channelId, { enabled: true })
          : getTexts(current.language).replies.chooseChannelFirst;
      default:
        return {};
    }
  }

  private async withAccess(
    interaction: PanelInteraction,
    { language }: GuildQuakeSettings,
    channelId: string,
    changes: GuildSettingsChanges
  ): Promise<GuildSettingsChanges | string> {
    const access = await checkChannelAccess(interaction.guild, channelId);
    return access.ok ? changes : getTexts(language).describeChannelProblem(access.problem);
  }

  private async sendTest(
    interaction: PanelInteraction,
    { channelId, language }: GuildQuakeSettings
  ): Promise<void> {
    const texts = getTexts(language);
    if (!channelId) {
      await this.explain(interaction, texts.replies.chooseChannelFirst);
      return;
    }

    const access = await checkChannelAccess(interaction.guild, channelId);
    if (access.ok) {
      await this.notificationService.sendTestNotification(access.channel, language);
    }
    await this.explain(
      interaction,
      access.ok ? texts.replies.testSent(`<#${channelId}>`) : texts.describeChannelProblem(access.problem)
    );
  }

  private async explain(interaction: MessageComponentInteraction, content: string): Promise<void> {
    const payload = { content, flags: MessageFlags.Ephemeral } as const;
    await (interaction.deferred ? interaction.followUp(payload) : interaction.reply(payload));
  }
}
