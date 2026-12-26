import { mkdir, readdir, rename, rm } from "node:fs/promises";
import path from "node:path";
import type pino from "pino";
import type { SqliteDatabase } from "../storage/database.js";

const CHECK_INTERVAL_MS = 60 * 60 * 1000;
const KEPT_BACKUPS = 7;
const JST_OFFSET_MS = 9 * 60 * 60 * 1000;
const BACKUP_NAME = /^pwave-\d{4}-\d{2}-\d{2}\.sqlite$/;

/** Keeps one copy of the database per day (JST), next to the database. */
export class DatabaseBackup {
  private readonly directory: string;
  private timer: NodeJS.Timeout | null = null;
  private running: Promise<void> = Promise.resolve();

  constructor(
    private readonly database: SqliteDatabase,
    databaseUrl: string,
    private readonly logger: pino.Logger
  ) {
    this.directory = path.join(path.dirname(path.resolve(databaseUrl)), "backups");
  }

  start(): void {
    const check = (): void => {
      this.running = this.run().catch((error: unknown) => {
        this.logger.error({ err: error }, "Failed to back up the database");
      });
    };
    check();
    this.timer = setInterval(check, CHECK_INTERVAL_MS);
    this.timer.unref();
  }

  async stop(): Promise<void> {
    if (this.timer) {
      clearInterval(this.timer);
    }
    await this.running;
  }

  async run(now = Date.now()): Promise<void> {
    await mkdir(this.directory, { recursive: true });
    const name = `pwave-${new Date(now + JST_OFFSET_MS).toISOString().slice(0, 10)}.sqlite`;
    if ((await this.list()).includes(name)) {
      return;
    }

    // Renamed when complete, so an interrupted copy is never taken for a backup.
    const target = path.join(this.directory, name);
    await rm(`${target}.tmp`, { force: true });
    await this.database.backup(`${target}.tmp`);
    await rename(`${target}.tmp`, target);
    for (const old of (await this.list()).slice(0, -KEPT_BACKUPS)) {
      await rm(path.join(this.directory, old));
    }
    this.logger.info({ name }, "Backed up the database");
  }

  private async list(): Promise<string[]> {
    return (await readdir(this.directory)).filter((name) => BACKUP_NAME.test(name)).sort();
  }
}
