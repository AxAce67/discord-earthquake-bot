import { mkdir } from "node:fs/promises";
import path from "node:path";
import { DatabaseSync, backup, type SQLInputValue, type StatementSync } from "node:sqlite";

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

  /** Copies a consistent state while the database stays in use. */
  async backup(filename: string): Promise<void> {
    await backup(this.db, filename);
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

    CREATE TABLE IF NOT EXISTS tsunami_events (
      id TEXT PRIMARY KEY,
      issued_at INTEGER NOT NULL,
      cancelled INTEGER NOT NULL,
      areas TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS delivery_timings (
      notice_id TEXT NOT NULL,
      source TEXT NOT NULL,
      kind TEXT NOT NULL,
      issued_at INTEGER,
      relayed_at INTEGER,
      received_at INTEGER NOT NULL,
      first_posted_at INTEGER NOT NULL,
      last_posted_at INTEGER NOT NULL,
      map_posted_at INTEGER,
      posted INTEGER NOT NULL
    );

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

  await addMissingColumns(db, "guild_quake_settings", {
    notify_shaking: "INTEGER NOT NULL DEFAULT 1",
    regions: "TEXT NOT NULL DEFAULT '[]'",
    notify_tsunami: "INTEGER NOT NULL DEFAULT 1",
    notify_overseas: "INTEGER NOT NULL DEFAULT 1",
    delivery_failed_at: "INTEGER",
    mention_role_id: "TEXT",
    mention_threshold: "INTEGER NOT NULL DEFAULT 45",
    language: "TEXT NOT NULL DEFAULT 'ja'"
  });
  await addMissingColumns(db, "quake_events", {
    jma_event_id: "TEXT",
    intensities: "TEXT",
    area_intensities: "TEXT",
    eew: "TEXT",
    eew_event_id: "TEXT",
    felt_areas: "TEXT NOT NULL DEFAULT '[]'",
    last_issued_at: "INTEGER",
    image_url: "TEXT",
    source_url: "TEXT"
  });
  await addMissingColumns(db, "quake_notifications", {
    source_url: "TEXT",
    alert_state: "TEXT NOT NULL DEFAULT 'none'",
    mentioned: "INTEGER NOT NULL DEFAULT 0"
  });
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_quake_events_eew_event_id ON quake_events (eew_event_id);
    CREATE INDEX IF NOT EXISTS idx_quake_events_jma_event_id ON quake_events (jma_event_id);
  `);

  return db;
}

/** Upgrades databases created by earlier versions. */
async function addMissingColumns(db: SqliteDatabase, table: string, columns: Record<string, string>): Promise<void> {
  const existing = new Set((await db.all(`PRAGMA table_info(${table})`)).map((column) => column.name));
  for (const [name, definition] of Object.entries(columns)) {
    if (!existing.has(name)) {
      db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${definition}`);
    }
  }
}
