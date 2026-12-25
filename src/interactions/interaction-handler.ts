import type pino from "pino";
import { Locale, MessageFlags, type Client, type Interaction } from "discord.js";
import { QuakeCommandHandler } from "../commands/quake-command-handler.js";
import { getTexts } from "../ui/texts/index.js";
import { SettingsPanelHandler } from "../commands/settings-panel-handler.js";

const EPHEMERAL_FLAG = MessageFlags.Ephemeral as const;

export class InteractionHandler {
  constructor(
    private readonly client: Client,
    private readonly commandHandler: QuakeCommandHandler,
    private readonly settingsPanel: SettingsPanelHandler,
    private readonly logger: pino.Logger
  ) {}

  register(): void {
    this.client.on("interactionCreate", async (interaction: Interaction) => {
      if (!interaction.isChatInputCommand() && !interaction.isMessageComponent()) {
        return;
      }

      try {
        await (interaction.isChatInputCommand()
          ? this.commandHandler.handle(interaction)
          : this.settingsPanel.handle(interaction));
      } catch (error) {
        const name = interaction.isChatInputCommand() ? interaction.commandName : interaction.customId;
        this.logger.error({ err: error, name }, "Interaction failed");
        const { failed } = getTexts(interaction.locale === Locale.Japanese ? "ja" : "en").replies;
        const payload = { content: failed, flags: EPHEMERAL_FLAG };
        if (interaction.deferred || interaction.replied) {
          await interaction.followUp(payload).catch(() => undefined);
        } else {
          await interaction.reply(payload).catch(() => undefined);
        }
      }
    });
  }
}
