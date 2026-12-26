import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import pino from "pino";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createDefaultGuildQuakeSettings } from "../src/domain/quake-event.js";
import { DatabaseBackup } from "../src/services/database-backup.js";
import { HealthServer } from "../src/services/health-server.js";
import { createDatabase } from "../src/storage/database.js";
import { GuildSettingsRepository } from "../src/storage/repositories.js";

const logger = pino({ enabled: false });
const DAY_MS = 24 * 60 * 60 * 1000;

describe("database backups", () => {
  let directory: string;

  beforeEach(async () => {
    directory = await mkdtemp(path.join(tmpdir(), "pwave-"));
  });
  afterEach(() => rm(directory, { recursive: true }));

  it("keeps a usable copy of each of the last seven days and leaves other files alone", async () => {
    const url = path.join(directory, "bot.sqlite");
    const database = await createDatabase(url);
    const settings = new GuildSettingsRepository(database);
    await settings.save({ ...createDefaultGuildQuakeSettings("guild"), enabled: true, channelId: "channel" });
    const backup = new DatabaseBackup(database, url, logger);

    // 15:00 UTC is already the next day in Japan.
    const start = Date.parse("2026-12-01T15:00:00Z");
    await backup.run(start);
    await writeFile(path.join(directory, "backups", "mine.sqlite"), "");
    for (let day = 0; day < 9; day += 1) {
      await backup.run(start + day * DAY_MS);
    }
    await database.close();

    const names = (await readdir(path.join(directory, "backups"))).sort();
    expect(names).toHaveLength(8);
    expect(names).toContain("mine.sqlite");
    expect(names.filter((name) => name.startsWith("pwave-"))[0]).toBe("pwave-2026-12-04.sqlite");

    const restored = await createDatabase(path.join(directory, "backups", "pwave-2026-12-10.sqlite"));
    expect(await new GuildSettingsRepository(restored).load("guild")).toMatchObject({ channelId: "channel" });
    await restored.close();
  });
});

describe("health server", () => {
  it("reports a lost connection without calling the process dead", async () => {
    let isConnected = true;
    const server = new HealthServer({ discord: () => true, p2pquake: () => isConnected }, logger);
    const url = `http://127.0.0.1:${await server.start(0)}`;
    expect((await fetch(`${url}/ready`)).status).toBe(200);

    isConnected = false;
    const response = await fetch(`${url}/ready`);
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ ok: false, discord: true, p2pquake: false });
    expect((await fetch(`${url}/live`)).status).toBe(200);
    expect((await fetch(`${url}/other`)).status).toBe(404);
    server.stop();
  });
});
