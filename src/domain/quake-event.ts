import type { RawP2PQuakeEvent, RawUserquakeEvaluation } from "../types/p2pquake.js";
import type { GuildQuakeSettings, QuakeEvent, QuakeEventDraft, QuakeSourceName } from "../types/quake.js";
import { parseP2PQuakeTimestamp } from "../utils/time.js";
import { PREFECTURES, findPrefecture, isAreaInRegions, listAreaPrefectures } from "./prefectures.js";
import { summarizeAreaIntensities } from "./seismic-areas.js";

const MIN_AREA_CONFIDENCE = 0.4;
/** Warnings are issued when intensity 5-lower or more is expected. */
const WARNING_INTENSITY = 45;

export function createDefaultGuildQuakeSettings(guildId: string): GuildQuakeSettings {
  return {
    guildId,
    enabled: false,
    channelId: null,
    thresholdIntensity: 0,
    regions: [],
    notifyShaking: true,
    notifyTsunami: true,
    notifyOverseas: true,
    mentionRoleId: null,
    mentionThreshold: WARNING_INTENSITY,
    language: "ja",
    imageMode: "yahoo_best_effort",
    deliveryFailedAt: null,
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
    case "Eruption":
      return 6;
    case "Other":
      return 7;
    default:
      return 0;
  }
}

/** JMA reports large eruptions abroad as distant earthquakes, and only the comment tells them apart. */
function getIssueType({ issue, comments }: RawP2PQuakeEvent): string | null {
  const isVolcanic = issue?.type === "Foreign" && comments?.freeFormComment?.includes("大規模な噴火");
  return isVolcanic ? "Eruption" : (issue?.type ?? null);
}

export const isEruption = (issueType: string | null): boolean => issueType === "Eruption";
export const isOverseas = (issueType: string | null): boolean => issueType === "Foreign" || isEruption(issueType);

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

/** Highest known or warned intensity in the given prefectures, or 0. An empty list means all of Japan. */
export function getIntensityIn(event: QuakeEvent, regions: readonly string[]): number {
  const isWarned =
    hasActiveWarning(event) &&
    (event.eew?.areas.length === 0 || event.eew?.areas.some(({ pref }) => isAreaInRegions(pref, regions)));
  const hasBreakdown = Object.keys(event.intensities).length > 0;
  const reported =
    regions.length === 0 || !hasBreakdown
      ? (event.maxIntensity ?? 0)
      : Math.max(...regions.map((region) => event.intensities[region] ?? 0));
  return Math.max(reported, isWarned ? WARNING_INTENSITY : 0);
}

function summarizeIntensities(points: { pref: string; scale: number }[]): Record<string, number> {
  const highest = new Map<string, number>();
  for (const { pref, scale } of points) {
    const [prefecture] = listAreaPrefectures(pref);
    if (prefecture && scale > (highest.get(prefecture) ?? 0)) {
      highest.set(prefecture, scale);
    }
  }
  // A fixed order keeps equal results from different sources identical.
  return Object.fromEntries(
    PREFECTURES.filter((name) => highest.has(name)).map((name) => [name, highest.get(name) as number])
  );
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
    case "Eruption":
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
  const issueType = getIssueType(raw);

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
    intensities: summarizeIntensities(raw.points ?? []),
    areaIntensities: summarizeAreaIntensities(raw.points ?? []),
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
    intensities: {},
    areaIntensities: {},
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
