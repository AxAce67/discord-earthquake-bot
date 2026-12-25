import type { Client, Guild } from "discord.js";
import type pino from "pino";
import { GuildSettingsRepository } from "../storage/repositories.js";
import { getTexts } from "../ui/texts/index.js";
import { checkChannelAccess } from "./channel-access.js";

/** Tells a server once when its notifications cannot be delivered. */
export class DeliveryFailureReporter {
  constructor(
    private readonly client: Client,
    private readonly settings: GuildSettingsRepository,
    private readonly logger: pino.Logger
  ) {}

  async report(guildId: string, channelId: string): Promise<void> {
    try {
      const guild = this.client.guilds.cache.get(guildId);
      if (!guild) {
        return;
      }
      // Other failures are temporary and need no action from the server.
      const access = await checkChannelAccess(guild, channelId);
      if (access.ok || !(await this.settings.markDeliveryFailed(guildId))) {
        return;
      }

      const texts = getTexts((await this.settings.load(guildId)).language);
      const reason = texts.describeChannelProblem(access.problem);
      const isTold = await this.tell(guild, texts.replies.deliveryFailed(guild.name, reason));
      this.logger.warn({ guildId, channelId, isTold }, "Notifications cannot be delivered");
    } catch (error) {
      this.logger.error({ err: error, guildId }, "Failed to report a delivery failure");
    }
  }

  private async tell(guild: Guild, content: string): Promise<boolean> {
    const message = { content, allowedMentions: { parse: [] } };
    try {
      await (await guild.fetchOwner()).send(message);
      return true;
    } catch {
      // Owners can block direct messages.
      const sent = await guild.systemChannel?.send(message).catch(() => null);
      return !!sent;
    }
  }
}
