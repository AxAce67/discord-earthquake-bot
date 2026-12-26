import { GuildSettingsRepository } from "../storage/repositories.js";
import type { GuildQuakeSettings } from "../types/quake.js";

export type GuildSettingsChanges = Partial<
  Pick<
    GuildQuakeSettings,
    | "enabled"
    | "channelId"
    | "thresholdIntensity"
    | "regions"
    | "notifyShaking"
    | "notifyTsunami"
    | "notifyOverseas"
    | "mentionRoleId"
    | "mentionThreshold"
    | "language"
  >
>;

export class QuakeConfigService {
  constructor(private readonly settings: GuildSettingsRepository) {}

  get(guildId: string): Promise<GuildQuakeSettings> {
    return this.settings.load(guildId);
  }

  async update(guildId: string, changes: GuildSettingsChanges): Promise<GuildQuakeSettings> {
    const updated = { ...(await this.settings.load(guildId)), ...changes, updatedAt: Date.now() };
    await this.settings.save(updated);
    return updated;
  }
}
