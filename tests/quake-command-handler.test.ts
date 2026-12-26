import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  ChannelType,
  PermissionFlagsBits,
  PermissionsBitField,
  type ChatInputCommandInteraction,
  type Guild,
  type MessageComponentInteraction
} from "discord.js";
import { QuakeCommandHandler, quakeCommands } from "../src/commands/quake-command-handler.js";
import { SettingsPanelHandler } from "../src/commands/settings-panel-handler.js";
import { LATEST_MENU_ID, LatestQuakesHandler } from "../src/commands/latest-quakes-handler.js";
import type { QuakeEvent } from "../src/types/quake.js";
import { quakeEvent } from "./fixtures.js";
import { PREFECTURES } from "../src/domain/prefectures.js";
import { findProblems } from "../src/services/channel-access.js";
import { QuakeConfigService } from "../src/services/quake-config-service.js";
import type { QuakeNotificationService } from "../src/services/quake-notification-service.js";
import { createDatabase } from "../src/storage/database.js";
import { GuildSettingsRepository, QuakeEventRepository } from "../src/storage/repositories.js";
import { PANEL_IDS, buildSettingsPanel } from "../src/ui/settings-panel.js";

const MANAGER = PermissionFlagsBits.ManageGuild;
const BOT_PERMISSIONS =
  PermissionFlagsBits.ViewChannel |
  PermissionFlagsBits.SendMessages |
  PermissionFlagsBits.EmbedLinks |
  PermissionFlagsBits.ReadMessageHistory;

describe("commands and settings panel", () => {
  let config: QuakeConfigService;
  let commands: QuakeCommandHandler;
  let panel: SettingsPanelHandler;
  let botPermissions: bigint;
  let events: QuakeEventRepository;
  let latest: LatestQuakesHandler;
  const sendTestNotification = vi.fn(async () => undefined);
  const renderQuake = vi.fn(async ({ id }: QuakeEvent) => ({ content: id, embeds: [], files: [] }));

  beforeEach(async () => {
    const database = await createDatabase(":memory:");
    config = new QuakeConfigService(new GuildSettingsRepository(database));
    const notifications = { sendTestNotification, renderQuake } as unknown as QuakeNotificationService;
    panel = new SettingsPanelHandler(config, notifications);
    events = new QuakeEventRepository(database);
    latest = new LatestQuakesHandler(config, events, notifications);
    commands = new QuakeCommandHandler(config, notifications, panel, latest);
    botPermissions = BOT_PERMISSIONS;
    sendTestNotification.mockClear();
  });

  function base(permissions: bigint) {
    const messages: string[] = [];
    const respond = async (payload: { content?: string }) => void messages.push(payload.content ?? "");
    const interaction = {
      guildId: "guild",
      channelId: "channel",
      guild: {
        members: { me: { permissions: new PermissionsBitField(0n) } },
        roles: { fetch: async (id: string) => (id === "gone" ? null : { mentionable: id === "open" }) },
        channels: {
          fetch: async () => ({
            type: ChannelType.GuildText,
            permissionsFor: () => new PermissionsBitField(botPermissions)
          })
        }
      },
      memberPermissions: new PermissionsBitField(permissions),
      inCachedGuild: () => true,
      deferred: false,
      reply: respond,
      editReply: respond,
      followUp: respond,
      async deferReply() {
        this.deferred = true;
      },
      async deferUpdate() {
        this.deferred = true;
      }
    };
    return { interaction, messages };
  }

  async function command(subcommand: string, permissions: bigint) {
    const { interaction, messages } = base(permissions);
    await commands.handle({
      ...interaction,
      commandName: "quake",
      options: { getSubcommand: () => subcommand, getInteger: () => null }
    } as unknown as ChatInputCommandInteraction);
    return messages.join("\n");
  }

  async function press(customId: string, values: string[] = [], permissions = MANAGER) {
    const { interaction, messages } = base(permissions);
    await panel.handle({
      ...interaction,
      customId,
      values,
      isAnySelectMenu: () => true
    } as unknown as MessageComponentInteraction);
    return messages.join("\n");
  }

  it.each(["setup", "settings", "disable", "test"])("rejects %s without Manage Server", async (subcommand) => {
    expect(await command(subcommand, 0n)).toContain("サーバー管理");
    expect((await config.get("guild")).enabled).toBe(false);
    expect(sendTestNotification).not.toHaveBeenCalled();
  });

  it.each(["status", "latest", "help"])("leaves %s open to everyone", async (subcommand) => {
    expect(await command(subcommand, 0n)).not.toContain("サーバー管理");
  });

  it("lets anyone browse recent quakes, even after one was deleted", async () => {
    const save = (id: string, minute: number) =>
      events.save(quakeEvent({ id, temporaryEventKey: id, status: "final", occurredAt: minute * 60_000 }));
    await save("old", 1);
    await save("new", 2);
    expect(await command("latest", 0n)).toBe("new");

    const choose = async (value: string) => {
      const { interaction, messages } = base(0n);
      const handled = await latest.handle({
        ...interaction,
        customId: LATEST_MENU_ID,
        values: [value],
        isStringSelectMenu: () => true
      } as unknown as MessageComponentInteraction);
      expect(handled).toBe(true);
      return messages.join();
    };
    expect(await choose("old")).toBe("old");
    expect(await choose("gone")).toContain("もう残っていません");
  });

  it("sets up the channel only when the bot can post there", async () => {
    botPermissions = PermissionFlagsBits.ViewChannel;
    expect(await command("setup", MANAGER)).toContain("メッセージを送信");
    expect((await config.get("guild")).enabled).toBe(false);

    botPermissions = BOT_PERMISSIONS;
    await command("setup", MANAGER);
    expect(await config.get("guild")).toMatchObject({ enabled: true, channelId: "channel" });
  });

  it("applies each panel control", async () => {
    await press(PANEL_IDS.channel, ["alerts"]);
    await press(PANEL_IDS.threshold, ["40"]);
    await press(PANEL_IDS.shaking);
    expect(await config.get("guild")).toMatchObject({
      enabled: true,
      channelId: "alerts",
      thresholdIntensity: 40,
      notifyShaking: false
    });

    await press(PANEL_IDS.enabled);
    await press(PANEL_IDS.channel, ["other"]);
    expect(await config.get("guild")).toMatchObject({ enabled: false, channelId: "other" });
    await press(PANEL_IDS.test);
    expect(sendTestNotification).toHaveBeenCalledTimes(1);
  });

  it("combines both region menus and clears each on its own", async () => {
    await press(PANEL_IDS.regionsWest, ["沖縄", "大阪"]);
    await press(PANEL_IDS.regionsEast, ["東京"]);
    expect((await config.get("guild")).regions).toEqual(["東京", "大阪", "沖縄"]);
    await press(PANEL_IDS.regionsWest, []);
    expect((await config.get("guild")).regions).toEqual(["東京"]);
  });

  it("saves the mention and language, and points out roles that cannot be mentioned", async () => {
    await press(PANEL_IDS.mentionRole, ["closed"]);
    await press(PANEL_IDS.mentionThreshold, ["50"]);
    await press(PANEL_IDS.language, ["en"]);
    const settings = await config.get("guild");
    expect(settings).toMatchObject({ mentionRoleId: "closed", mentionThreshold: 50, language: "en" });
    expect(await command("help", 0n)).toBe("");
    expect(await command("setup", 0n)).toContain("Manage Server");

    const { guild } = base(MANAGER).interaction;
    const problemFor = (mentionRoleId: string) =>
      findProblems(guild as unknown as Guild, { channelId: "channel", mentionRoleId });
    expect(await problemFor("closed")).toEqual({ channel: null, mention: "forbidden" });
    expect((await problemFor("gone")).mention).toBe("missing");
    expect((await problemFor("open")).mention).toBeNull();

    await press(PANEL_IDS.mentionRole, []);
    expect((await config.get("guild")).mentionRoleId).toBeNull();
  });

  it("re-checks permissions on every panel action and ignores unknown values", async () => {
    expect(await press(PANEL_IDS.shaking, [], 0n)).toContain("サーバー管理");
    await press(PANEL_IDS.threshold, ["33"]);
    expect(await config.get("guild")).toMatchObject({ notifyShaking: true, thresholdIntensity: 0 });
  });

  it("does not start notifications without a usable channel", async () => {
    expect(await press(PANEL_IDS.enabled)).toContain("先に通知先");
    botPermissions = 0n;
    expect(await press(PANEL_IDS.channel, ["alerts"])).toContain("権限が必要");
    expect(await config.get("guild")).toMatchObject({ enabled: false, channelId: null });
  });

  it("builds payloads that pass Discord's validation", async () => {
    const settings = { ...(await config.get("guild")), channelId: "123456789012345678", regions: [...PREFECTURES] };
    const { embeds, components } = buildSettingsPanel(settings);
    expect(() => [...embeds, ...components].forEach((part) => part.toJSON())).not.toThrow();
    expect(components).toHaveLength(5);
    expect(quakeCommands[0]?.options?.map(({ name }) => name)).toContain("settings");
  });
});
