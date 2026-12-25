import { mkdir } from "node:fs/promises";
import path from "node:path";
import { DatabaseSync, type SQLInputValue, type StatementSync } from "node:sqlite";

/** node:sqlite の薄いラッパー。同じ SQL の prepare 結果を使い回す。 */
export class SqliteDatabase {
  private readonly db: DatabaseSync;
  private readonly statements = new Map<string, StatementSync>();

  constructor(filename: string) {
    this.db = new DatabaseSync(filename);
  }

  exec(sql: string): void {
    this.db.exec(sql);
  }

  async get(sql: string, ...params: SQLInputValue[]): Promise<Record<string, unknown> | undefined> {
    return this.prepare(sql).get(...params);
  }

  async all(sql: string, ...params: SQLInputValue[]): Promise<Record<string, unknown>[]> {
    return this.prepare(sql).all(...params);
  }

  async run(sql: string, ...params: SQLInputValue[]): Promise<void> {
    this.prepare(sql).run(...params);
  }

  async close(): Promise<void> {
    this.statements.clear();
    this.db.close();
  }

  private prepare(sql: string): StatementSync {
    let statement = this.statements.get(sql);
    if (!statement) {
      statement = this.db.prepare(sql);
      this.statements.set(sql, statement);
    }
    return statement;
  }
}

export async function createDatabase(databaseUrl: string): Promise<SqliteDatabase> {
  const resolvedPath = databaseUrl === ":memory:" ? ":memory:" : path.resolve(databaseUrl);
  if (resolvedPath !== ":memory:") {
    await mkdir(path.dirname(resolvedPath), { recursive: true });
  }

  const db = new SqliteDatabase(resolvedPath);
  db.exec(`
    PRAGMA journal_mode = WAL;

    CREATE TABLE IF NOT EXISTS guild_quake_settings (
      guild_id TEXT PRIMARY KEY,
      enabled INTEGER NOT NULL,
      channel_id TEXT,
      threshold_intensity INTEGER NOT NULL DEFAULT 0,
      image_mode TEXT NOT NULL DEFAULT 'yahoo_best_effort',
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS quake_events (
      id TEXT PRIMARY KEY,
      canonical_event_id TEXT,
      temporary_event_key TEXT NOT NULL,
      source_first TEXT NOT NULL,
      occurred_at INTEGER NOT NULL,
      hypocenter_name TEXT,
      latitude REAL,
      longitude REAL,
      depth_km REAL,
      magnitude REAL,
      max_intensity INTEGER,
      tsunami_status TEXT,
      issue_type TEXT,
      status TEXT NOT NULL,
      raw_fast_payload TEXT NOT NULL,
      raw_authoritative_payload TEXT,
      sources_seen TEXT NOT NULL DEFAULT '[]',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_quake_events_occurred_at ON quake_events (occurred_at DESC);
    CREATE INDEX IF NOT EXISTS idx_quake_events_temporary_event_key ON quake_events (temporary_event_key);
    CREATE INDEX IF NOT EXISTS idx_quake_events_canonical_event_id ON quake_events (canonical_event_id);

    CREATE TABLE IF NOT EXISTS quake_notifications (
      event_id TEXT NOT NULL,
      guild_id TEXT NOT NULL,
      channel_id TEXT NOT NULL,
      message_id TEXT NOT NULL,
      last_render_hash TEXT NOT NULL,
      image_url TEXT,
      source_url TEXT,
      image_status TEXT NOT NULL,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (event_id, guild_id)
    );
  `);

  const notificationColumns = await db.all(`PRAGMA table_info(quake_notifications)`);
  if (!notificationColumns.some((column) => column.name === "source_url")) {
    db.exec(`ALTER TABLE quake_notifications ADD COLUMN source_url TEXT`);
  }

  return db;
}
