import { describe, expect, it, vi } from "vitest";
import { ChannelType, PermissionsBitField, type ChatInputCommandInteraction } from "discord.js";
import { QuakeCommandHandler } from "../src/commands/quake-command-handler.js";
import { QuakeConfigService } from "../src/services/quake-config-service.js";
import type { QuakeNotificationService } from "../src/services/quake-notification-service.js";
import { createDatabase } from "../src/storage/database.js";
import { GuildSettingsRepository, QuakeEventRepository } from "../src/storage/repositories.js";

async function run(subcommand: string, permissions: bigint) {
  const database = await createDatabase(":memory:");
  const config = new QuakeConfigService(new GuildSettingsRepository(database));
  const sendTestNotification = vi.fn(async () => undefined);
  const handler = new QuakeCommandHandler(config, new QuakeEventRepository(database), {
    sendTestNotification
  } as unknown as QuakeNotificationService);
  const reply = vi.fn(async (_payload: { content?: string }) => undefined);
  await handler.handle({
    commandName: "quake",
    guildId: "guild",
    channelId: "channel",
    channel: { type: ChannelType.GuildText },
    memberPermissions: new PermissionsBitField(permissions),
    options: { getSubcommand: () => subcommand, getInteger: () => null },
    reply,
    deferReply: async () => undefined,
    editReply: async () => undefined
  } as unknown as ChatInputCommandInteraction);
  return { enabled: (await config.get("guild")).enabled, sendTestNotification, content: reply.mock.calls[0]?.[0].content };
}

describe("QuakeCommandHandler permissions", () => {
  it.each(["setup", "disable", "test"])("rejects %s without Manage Server", async (subcommand) => {
    const result = await run(subcommand, 0n);
    expect(result.content).toContain("サーバー管理");
    expect(result.enabled).toBe(false);
    expect(result.sendTestNotification).not.toHaveBeenCalled();
  });

  it("lets a manager run setup", async () => {
    expect((await run("setup", PermissionsBitField.Flags.ManageGuild)).enabled).toBe(true);
  });

  it.each(["status", "latest"])("leaves %s open to everyone", async (subcommand) => {
    expect((await run(subcommand, 0n)).content ?? "").not.toContain("サーバー管理");
  });
});
