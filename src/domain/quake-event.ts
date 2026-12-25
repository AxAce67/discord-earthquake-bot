import type { RawP2PQuakeEvent, RawUserquakeEvaluation } from "../types/p2pquake.js";
import type { GuildQuakeSettings, QuakeEvent, QuakeEventDraft, QuakeSourceName } from "../types/quake.js";
import { parseP2PQuakeTimestamp } from "../utils/time.js";
import { findPrefecture } from "./area-codes.js";

const MIN_AREA_CONFIDENCE = 0.4;

export function createDefaultGuildQuakeSettings(guildId: string): GuildQuakeSettings {
  return {
    guildId,
    enabled: false,
    channelId: null,
    thresholdIntensity: 0,
    notifyShaking: true,
    notifyTsunami: true,
    imageMode: "yahoo_best_effort",
    updatedAt: Date.now()
  };
}

function normalizeScale(scale: number | null | undefined): number | null {
  if (typeof scale !== "number" || Number.isNaN(scale) || scale < 0) {
    return null;
  }

  return scale;
}

function buildTemporaryEventKey(input: {
  occurredAt: number;
  hypocenterName: string | null;
  maxIntensity: number | null;
  latitude: number | null;
  longitude: number | null;
  depthKm: number | null;
}): string {
  const latitude = input.latitude === null ? "na" : input.latitude.toFixed(1);
  const longitude = input.longitude === null ? "na" : input.longitude.toFixed(1);
  const depth = input.depthKm === null ? "na" : String(Math.round(input.depthKm));

  return [
    String(input.occurredAt),
    input.hypocenterName ?? "unknown",
    input.maxIntensity === null ? "na" : String(input.maxIntensity),
    latitude,
    longitude,
    depth
  ].join("|");
}

function buildCanonicalEventId(input: {
  occurredAt: number;
  hypocenterName: string | null;
  latitude: number | null;
  longitude: number | null;
  depthKm: number | null;
  magnitude: number | null;
  maxIntensity: number | null;
}): string | null {
  if (input.hypocenterName === null || input.latitude === null || input.longitude === null) {
    return null;
  }

  const depth = input.depthKm === null ? "na" : String(Math.round(input.depthKm));
  const magnitude = input.magnitude === null ? "na" : input.magnitude.toFixed(1);
  const maxIntensity = input.maxIntensity === null ? "na" : String(input.maxIntensity);

  return [
    String(input.occurredAt),
    input.hypocenterName,
    input.latitude.toFixed(2),
    input.longitude.toFixed(2),
    depth,
    magnitude,
    maxIntensity
  ].join("|");
}

export function getStatusRank(status: QuakeEvent["status"]): number {
  switch (status) {
    case "detected":
      return 1;
    case "detailed":
      return 2;
    case "final":
      return 3;
    default:
      return 0;
  }
}

export function getIssueRank(issueType: string | null): number {
  switch (issueType) {
    case "ScalePrompt":
      return 1;
    case "Destination":
      return 2;
    case "ScaleAndDestination":
      return 3;
    case "DetailScale":
      return 4;
    case "Foreign":
      return 5;
    case "Other":
      return 6;
    default:
      return 0;
  }
}

export function isPreliminary(event: Pick<QuakeEvent, "status">): boolean {
  return (
    event.status === "suspected" ||
    event.status === "withdrawn" ||
    event.status === "warning" ||
    event.status === "cancelled"
  );
}

export function hasActiveWarning(event: QuakeEvent): boolean {
  return event.eew !== null && !event.eew.cancelled;
}

export function normalizeHypocenterName(value: string | undefined): string | null {
  if (typeof value !== "string") {
    return null;
  }

  const normalized = value.trim();
  return normalized.length > 0 ? normalized : null;
}

function parseTimestampOrNull(value: string): number | null {
  const timestamp = parseP2PQuakeTimestamp(value);
  return Number.isNaN(timestamp) ? null : timestamp;
}

function mapDraftStatus(issueType: string | null): QuakeEvent["status"] {
  switch (issueType) {
    case "ScalePrompt":
      return "detected";
    case "DetailScale":
      return "final";
    case "Destination":
    case "ScaleAndDestination":
    case "Foreign":
    case "Other":
      return "detailed";
    default:
      return "detected";
  }
}

export function createDraftFromRawP2PQuakeEvent(
  raw: RawP2PQuakeEvent,
  source: QuakeSourceName
): QuakeEventDraft {
  const occurredAt = parseP2PQuakeTimestamp(raw.earthquake?.time ?? raw.time);
  const hypocenterName = normalizeHypocenterName(raw.earthquake?.hypocenter?.name);
  const latitude =
    raw.earthquake?.hypocenter?.latitude !== undefined && raw.earthquake.hypocenter.latitude > -200
      ? raw.earthquake.hypocenter.latitude
      : null;
  const longitude =
    raw.earthquake?.hypocenter?.longitude !== undefined && raw.earthquake.hypocenter.longitude > -200
      ? raw.earthquake.hypocenter.longitude
      : null;
  const depthKm =
    raw.earthquake?.hypocenter?.depth !== undefined && raw.earthquake.hypocenter.depth >= 0
      ? raw.earthquake.hypocenter.depth
      : null;
  const magnitude =
    raw.earthquake?.hypocenter?.magnitude !== undefined && raw.earthquake.hypocenter.magnitude >= 0
      ? raw.earthquake.hypocenter.magnitude
      : null;
  const maxIntensity = normalizeScale(raw.earthquake?.maxScale ?? null);
  const issueType = raw.issue?.type ?? null;

  return {
    issuedAt: raw.issue?.time ? parseTimestampOrNull(raw.issue.time) : null,
    temporaryEventKey: buildTemporaryEventKey({
      occurredAt,
      hypocenterName,
      maxIntensity,
      latitude,
      longitude,
      depthKm
    }),
    canonicalEventId: buildCanonicalEventId({
      occurredAt,
      hypocenterName,
      latitude,
      longitude,
      depthKm,
      magnitude,
      maxIntensity
    }),
    occurredAt,
    hypocenterName,
    latitude,
    longitude,
    depthKm,
    magnitude,
    maxIntensity,
    tsunamiStatus: raw.earthquake?.domesticTsunami ?? raw.earthquake?.foreignTsunami ?? null,
    issueType,
    status: mapDraftStatus(issueType),
    source,
    rawPayload: JSON.stringify(raw)
  };
}

export function createPreliminaryEvent(id: string, occurredAt: number, rawPayload: string): QuakeEvent {
  const now = Date.now();
  return {
    id,
    canonicalEventId: null,
    temporaryEventKey: id,
    jmaEventId: null,
    sourceFirst: "p2pquake",
    occurredAt,
    hypocenterName: null,
    latitude: null,
    longitude: null,
    depthKm: null,
    magnitude: null,
    maxIntensity: null,
    tsunamiStatus: null,
    issueType: null,
    status: "suspected",
    rawFastPayload: rawPayload,
    rawAuthoritativePayload: null,
    sourcesSeen: ["p2pquake"],
    eew: null,
    feltAreas: [],
    lastIssuedAt: null,
    imageUrl: null,
    sourceUrl: null,
    createdAt: now,
    updatedAt: now
  };
}

export function listFeltPrefectures(raw: RawUserquakeEvaluation): string[] {
  const counts = new Map<string, number>();
  for (const [code, { confidence, count }] of Object.entries(raw.area_confidences ?? {})) {
    const prefecture = findPrefecture(code);
    if (prefecture && confidence >= MIN_AREA_CONFIDENCE) {
      counts.set(prefecture, (counts.get(prefecture) ?? 0) + count);
    }
  }
  return [...counts].sort((a, b) => b[1] - a[1]).map(([prefecture]) => prefecture);
}
