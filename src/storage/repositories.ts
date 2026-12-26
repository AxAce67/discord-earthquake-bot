import type { SqliteDatabase } from "./database.js";
import type {
  GuildQuakeSettings,
  QuakeEvent,
  NotificationRecord,
  QuakeSummary,
  QuakeSourceName
} from "../types/quake.js";
import type { TsunamiArea, TsunamiEvent } from "../types/tsunami.js";
import type { DeliveryTiming } from "../services/delivery-timing.js";
import { createDefaultGuildQuakeSettings } from "../domain/quake-event.js";

function parseJson<T>(value: unknown, fallback: T): T {
  if (typeof value !== "string" || value.length === 0) {
    return fallback;
  }

  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

function toNullableNumber(value: unknown): number | null {
  return value === null || value === undefined ? null : Number(value);
}

function toNullableString(value: unknown): string | null {
  return value ? String(value) : null;
}

function mapSettings(row: Record<string, unknown>): GuildQuakeSettings {
  return {
    guildId: String(row.guild_id),
    enabled: Number(row.enabled) === 1,
    channelId: toNullableString(row.channel_id),
    thresholdIntensity: Number(row.threshold_intensity ?? 0),
    regions: parseJson<string[]>(row.regions, []),
    notifyShaking: Number(row.notify_shaking) === 1,
    notifyTsunami: Number(row.notify_tsunami) === 1,
    notifyOverseas: Number(row.notify_overseas) === 1,
    mentionRoleId: toNullableString(row.mention_role_id),
    mentionThreshold: Number(row.mention_threshold),
    language: row.language === "en" ? "en" : "ja",
    deliveryFailedAt: toNullableNumber(row.delivery_failed_at),
    imageMode: "yahoo_best_effort",
    updatedAt: Number(row.updated_at)
  };
}

function mapEvent(row: Record<string, unknown>): QuakeEvent {
  return {
    id: String(row.id),
    canonicalEventId: toNullableString(row.canonical_event_id),
    temporaryEventKey: String(row.temporary_event_key),
    sourceFirst: row.source_first as QuakeSourceName,
    occurredAt: Number(row.occurred_at),
    hypocenterName: toNullableString(row.hypocenter_name),
    latitude: toNullableNumber(row.latitude),
    longitude: toNullableNumber(row.longitude),
    depthKm: toNullableNumber(row.depth_km),
    magnitude: toNullableNumber(row.magnitude),
    maxIntensity: toNullableNumber(row.max_intensity),
    tsunamiStatus: toNullableString(row.tsunami_status),
    issueType: toNullableString(row.issue_type),
    status: String(row.status) as QuakeEvent["status"],
    rawFastPayload: String(row.raw_fast_payload),
    rawAuthoritativePayload: toNullableString(row.raw_authoritative_payload),
    sourcesSeen: parseJson<QuakeSourceName[]>(row.sources_seen, []),
    jmaEventId: toNullableString(row.jma_event_id),
    intensities: parseJson<Record<string, number>>(row.intensities, {}),
    areaIntensities: parseJson<Record<string, number>>(row.area_intensities, {}),
    eew: parseJson<QuakeEvent["eew"]>(row.eew, null),
    feltAreas: parseJson<string[]>(row.felt_areas, []),
    lastIssuedAt: toNullableNumber(row.last_issued_at),
    imageUrl: toNullableString(row.image_url),
    sourceUrl: toNullableString(row.source_url),
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at)
  };
}

function mapNotification(row: Record<string, unknown>): NotificationRecord {
  return {
    eventId: String(row.event_id),
    guildId: String(row.guild_id),
    channelId: String(row.channel_id),
    messageId: String(row.message_id),
    lastRenderHash: String(row.last_render_hash),
    imageUrl: toNullableString(row.image_url),
    sourceUrl: toNullableString(row.source_url),
    imageStatus: String(row.image_status) as NotificationRecord["imageStatus"],
    alertState: String(row.alert_state) as NotificationRecord["alertState"],
    mentioned: Number(row.mentioned) === 1,
    updatedAt: Number(row.updated_at)
  };
}

export class GuildSettingsRepository {
  constructor(private readonly db: SqliteDatabase) {}

  /** Returns false when the failure was already recorded. */
  async markDeliveryFailed(guildId: string): Promise<boolean> {
    const row = await this.db.get(
      `UPDATE guild_quake_settings SET delivery_failed_at = ?
       WHERE guild_id = ? AND delivery_failed_at IS NULL RETURNING guild_id`,
      Date.now(),
      guildId
    );
    return !!row;
  }

  async clearDeliveryFailure(guildId: string): Promise<void> {
    await this.db.run(`UPDATE guild_quake_settings SET delivery_failed_at = NULL WHERE guild_id = ?`, guildId);
  }

  async load(guildId: string): Promise<GuildQuakeSettings> {
    const row = await this.db.get(
      `SELECT * FROM guild_quake_settings WHERE guild_id = ?`,
      guildId
    );

    if (!row) {
      const settings = createDefaultGuildQuakeSettings(guildId);
      await this.save(settings);
      return settings;
    }

    return mapSettings(row);
  }

  async save(settings: GuildQuakeSettings): Promise<void> {
    await this.db.run(
      `INSERT INTO guild_quake_settings (
        guild_id,
        enabled,
        channel_id,
        threshold_intensity,
        regions,
        notify_shaking,
        notify_tsunami,
        notify_overseas,
        mention_role_id,
        mention_threshold,
        language,
        image_mode,
        updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(guild_id) DO UPDATE SET
        enabled = excluded.enabled,
        channel_id = excluded.channel_id,
        threshold_intensity = excluded.threshold_intensity,
        regions = excluded.regions,
        notify_shaking = excluded.notify_shaking,
        notify_tsunami = excluded.notify_tsunami,
        notify_overseas = excluded.notify_overseas,
        mention_role_id = excluded.mention_role_id,
        mention_threshold = excluded.mention_threshold,
        language = excluded.language,
        image_mode = excluded.image_mode,
        delivery_failed_at = NULL,
        updated_at = excluded.updated_at`,
      settings.guildId,
      settings.enabled ? 1 : 0,
      settings.channelId,
      settings.thresholdIntensity,
      JSON.stringify(settings.regions),
      settings.notifyShaking ? 1 : 0,
      settings.notifyTsunami ? 1 : 0,
      settings.notifyOverseas ? 1 : 0,
      settings.mentionRoleId,
      settings.mentionThreshold,
      settings.language,
      settings.imageMode,
      settings.updatedAt
    );
  }

  async listEnabled(): Promise<GuildQuakeSettings[]> {
    const rows = await this.db.all(`SELECT * FROM guild_quake_settings WHERE enabled = 1`);
    return rows.map(mapSettings);
  }
}

export class QuakeEventRepository {
  constructor(private readonly db: SqliteDatabase) {}

  async findById(id: string): Promise<QuakeEvent | null> {
    const row = await this.db.get(`SELECT * FROM quake_events WHERE id = ?`, id);
    return row ? mapEvent(row) : null;
  }

  async findByTemporaryEventKey(key: string): Promise<QuakeEvent | null> {
    const row = await this.db.get(
      `SELECT * FROM quake_events WHERE temporary_event_key = ? ORDER BY updated_at DESC LIMIT 1`,
      key
    );
    return row ? mapEvent(row) : null;
  }

  async findByEewEventId(eewEventId: string): Promise<QuakeEvent | null> {
    const row = await this.db.get(
      `SELECT * FROM quake_events WHERE eew_event_id = ? ORDER BY updated_at DESC LIMIT 1`,
      eewEventId
    );
    return row ? mapEvent(row) : null;
  }

  async findByJmaEventId(jmaEventId: string): Promise<QuakeEvent | null> {
    const row = await this.db.get(
      `SELECT * FROM quake_events WHERE jma_event_id = ? ORDER BY updated_at DESC LIMIT 1`,
      jmaEventId
    );
    return row ? mapEvent(row) : null;
  }

  async listSuspected(): Promise<QuakeEvent[]> {
    const rows = await this.db.all(`SELECT * FROM quake_events WHERE status = 'suspected'`);
    return rows.map(mapEvent);
  }

  async findRecentCandidates(occurredAt: number, windowMs: number): Promise<QuakeEvent[]> {
    const rows = await this.db.all(
      `SELECT * FROM quake_events WHERE occurred_at BETWEEN ? AND ? ORDER BY occurred_at DESC`,
      occurredAt - windowMs,
      occurredAt + windowMs
    );
    return rows.map(mapEvent);
  }

  async save(event: QuakeEvent): Promise<void> {
    await this.db.run(
      `INSERT INTO quake_events (
        id,
        canonical_event_id,
        temporary_event_key,
        source_first,
        occurred_at,
        hypocenter_name,
        latitude,
        longitude,
        depth_km,
        magnitude,
        max_intensity,
        tsunami_status,
        issue_type,
        status,
        raw_fast_payload,
        raw_authoritative_payload,
        sources_seen,
        jma_event_id,
        intensities,
        area_intensities,
        eew,
        eew_event_id,
        felt_areas,
        last_issued_at,
        image_url,
        source_url,
        created_at,
        updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        canonical_event_id = excluded.canonical_event_id,
        temporary_event_key = excluded.temporary_event_key,
        occurred_at = excluded.occurred_at,
        hypocenter_name = excluded.hypocenter_name,
        latitude = excluded.latitude,
        longitude = excluded.longitude,
        depth_km = excluded.depth_km,
        magnitude = excluded.magnitude,
        max_intensity = excluded.max_intensity,
        tsunami_status = excluded.tsunami_status,
        issue_type = excluded.issue_type,
        status = excluded.status,
        raw_fast_payload = excluded.raw_fast_payload,
        raw_authoritative_payload = excluded.raw_authoritative_payload,
        sources_seen = excluded.sources_seen,
        jma_event_id = excluded.jma_event_id,
        intensities = excluded.intensities,
        area_intensities = excluded.area_intensities,
        eew = excluded.eew,
        eew_event_id = excluded.eew_event_id,
        felt_areas = excluded.felt_areas,
        last_issued_at = excluded.last_issued_at,
        image_url = excluded.image_url,
        source_url = excluded.source_url,
        updated_at = excluded.updated_at`,
      event.id,
      event.canonicalEventId,
      event.temporaryEventKey,
      event.sourceFirst,
      event.occurredAt,
      event.hypocenterName,
      event.latitude,
      event.longitude,
      event.depthKm,
      event.magnitude,
      event.maxIntensity,
      event.tsunamiStatus,
      event.issueType,
      event.status,
      event.rawFastPayload,
      event.rawAuthoritativePayload,
      JSON.stringify(event.sourcesSeen),
      event.jmaEventId,
      JSON.stringify(event.intensities),
      JSON.stringify(event.areaIntensities),
      event.eew ? JSON.stringify(event.eew) : null,
      event.eew?.eventId ?? null,
      JSON.stringify(event.feltAreas),
      event.lastIssuedAt,
      event.imageUrl,
      event.sourceUrl,
      event.createdAt,
      event.updatedAt
    );
  }

  async listLatest(limit: number): Promise<QuakeSummary[]> {
    const rows = await this.db.all(
      `SELECT id, occurred_at, hypocenter_name, depth_km, magnitude, max_intensity, issue_type, status
       FROM quake_events
       WHERE status NOT IN ('suspected', 'withdrawn', 'cancelled')
       ORDER BY occurred_at DESC LIMIT ?`,
      limit
    );
    return rows.map((row) => ({
      id: String(row.id),
      occurredAt: Number(row.occurred_at),
      hypocenterName: toNullableString(row.hypocenter_name),
      depthKm: toNullableNumber(row.depth_km),
      magnitude: toNullableNumber(row.magnitude),
      maxIntensity: toNullableNumber(row.max_intensity),
      issueType: toNullableString(row.issue_type),
      status: String(row.status) as QuakeSummary["status"]
    }));
  }

  async pruneOlderThan(thresholdMs: number): Promise<void> {
    await this.db.run(`DELETE FROM quake_events WHERE updated_at < ?`, thresholdMs);
    await this.db.run(`DELETE FROM tsunami_events WHERE updated_at < ?`, thresholdMs);
    await this.db.run(
      `DELETE FROM quake_notifications
       WHERE event_id NOT IN (SELECT id FROM quake_events UNION ALL SELECT id FROM tsunami_events)`
    );
  }
}

export class TsunamiRepository {
  constructor(private readonly db: SqliteDatabase) {}

  async findLatest(): Promise<TsunamiEvent | null> {
    const row = await this.db.get(`SELECT * FROM tsunami_events ORDER BY issued_at DESC LIMIT 1`);
    return row
      ? {
          id: String(row.id),
          issuedAt: Number(row.issued_at),
          cancelled: Number(row.cancelled) === 1,
          areas: parseJson<TsunamiArea[]>(row.areas, []),
          updatedAt: Number(row.updated_at)
        }
      : null;
  }

  async save(tsunami: TsunamiEvent): Promise<void> {
    await this.db.run(
      `INSERT INTO tsunami_events (id, issued_at, cancelled, areas, updated_at)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        issued_at = excluded.issued_at,
        cancelled = excluded.cancelled,
        areas = excluded.areas,
        updated_at = excluded.updated_at`,
      tsunami.id,
      tsunami.issuedAt,
      tsunami.cancelled ? 1 : 0,
      JSON.stringify(tsunami.areas),
      tsunami.updatedAt
    );
  }
}

export class QuakeNotificationRepository {
  constructor(private readonly db: SqliteDatabase) {}

  async load(eventId: string, guildId: string): Promise<NotificationRecord | null> {
    const row = await this.db.get(
      `SELECT * FROM quake_notifications WHERE event_id = ? AND guild_id = ?`,
      eventId,
      guildId
    );
    return row ? mapNotification(row) : null;
  }

  async listByEvent(eventId: string): Promise<NotificationRecord[]> {
    const rows = await this.db.all(
      `SELECT * FROM quake_notifications WHERE event_id = ?`,
      eventId
    );
    return rows.map(mapNotification);
  }

  async save(record: NotificationRecord): Promise<void> {
    await this.db.run(
      `INSERT INTO quake_notifications (
        event_id,
        guild_id,
        channel_id,
        message_id,
        last_render_hash,
        image_url,
        source_url,
        image_status,
        alert_state,
        mentioned,
        updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(event_id, guild_id) DO UPDATE SET
        channel_id = excluded.channel_id,
        message_id = excluded.message_id,
        last_render_hash = excluded.last_render_hash,
        image_url = excluded.image_url,
        source_url = excluded.source_url,
        image_status = excluded.image_status,
        alert_state = excluded.alert_state,
        mentioned = excluded.mentioned,
        updated_at = excluded.updated_at`,
      record.eventId,
      record.guildId,
      record.channelId,
      record.messageId,
      record.lastRenderHash,
      record.imageUrl,
      record.sourceUrl,
      record.imageStatus,
      record.alertState,
      record.mentioned ? 1 : 0,
      record.updatedAt
    );
  }
}

export class DeliveryTimingRepository {
  constructor(private readonly db: SqliteDatabase) {}

  async save(timing: DeliveryTiming): Promise<void> {
    await this.db.run(
      `INSERT INTO delivery_timings (
        notice_id, source, kind, issued_at, relayed_at, received_at, first_posted_at, last_posted_at, map_posted_at, posted
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      timing.noticeId,
      timing.source,
      timing.kind,
      timing.issuedAt,
      timing.relayedAt,
      timing.receivedAt,
      timing.firstPostedAt,
      timing.lastPostedAt,
      timing.mapPostedAt,
      timing.posted
    );
  }

  async listSince(since: number): Promise<DeliveryTiming[]> {
    const rows = await this.db.all(`SELECT * FROM delivery_timings WHERE received_at >= ? ORDER BY received_at`, since);
    return rows.map((row) => ({
      noticeId: String(row.notice_id),
      source: row.source as DeliveryTiming["source"],
      kind: String(row.kind),
      issuedAt: toNullableNumber(row.issued_at),
      relayedAt: toNullableNumber(row.relayed_at),
      receivedAt: Number(row.received_at),
      firstPostedAt: toNullableNumber(row.first_posted_at),
      lastPostedAt: toNullableNumber(row.last_posted_at),
      mapPostedAt: toNullableNumber(row.map_posted_at),
      posted: Number(row.posted)
    }));
  }

  async pruneOlderThan(thresholdMs: number): Promise<void> {
    await this.db.run(`DELETE FROM delivery_timings WHERE received_at < ?`, thresholdMs);
  }
}
