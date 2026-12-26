export type QuakeEventStatus =
  | "suspected"
  | "withdrawn"
  | "warning"
  | "cancelled"
  | "detected"
  | "detailed"
  | "final";
export type AlertState = "none" | "watch" | "warning" | "major" | "cancelled";
export type QuakeImageStatus = "pending" | "attached" | "unavailable";
export type Language = "ja" | "en";
export type ImageMode = "yahoo_best_effort";
export type QuakeSourceName = "p2pquake" | "jma" | "yahoo";

export interface GuildQuakeSettings {
  guildId: string;
  enabled: boolean;
  channelId: string | null;
  thresholdIntensity: number;
  /** Prefectures to follow. Empty means all of Japan. */
  regions: string[];
  notifyShaking: boolean;
  notifyTsunami: boolean;
  mentionRoleId: string | null;
  mentionThreshold: number;
  language: Language;
  imageMode: ImageMode;
  /** Set while a delivery problem has been reported to the server. */
  deliveryFailedAt: number | null;
  updatedAt: number;
}

export interface EewArea {
  pref: string;
  name: string;
}

/** Predicted intensity and magnitude are omitted on purpose: they must not be shown to the public. */
export interface EewWarning {
  eventId: string;
  serial: number;
  issuedAt: number;
  cancelled: boolean;
  /** Null when JMA only assumed a hypocenter. */
  hypocenterName: string | null;
  latitude: number | null;
  longitude: number | null;
  areas: EewArea[];
}

export interface QuakeEvent {
  id: string;
  canonicalEventId: string | null;
  temporaryEventKey: string;
  jmaEventId: string | null;
  sourceFirst: QuakeSourceName;
  occurredAt: number;
  hypocenterName: string | null;
  latitude: number | null;
  longitude: number | null;
  depthKm: number | null;
  magnitude: number | null;
  maxIntensity: number | null;
  tsunamiStatus: string | null;
  issueType: string | null;
  status: QuakeEventStatus;
  rawFastPayload: string;
  rawAuthoritativePayload: string | null;
  sourcesSeen: QuakeSourceName[];
  eew: EewWarning | null;
  feltAreas: string[];
  /** Maximum intensity per prefecture. */
  intensities: Record<string, number>;
  /** Maximum intensity per JMA seismic area. Empty when the source only gives prefectures. */
  areaIntensities: Record<string, number>;
  lastIssuedAt: number | null;
  imageUrl: string | null;
  sourceUrl: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface NotificationRecord {
  eventId: string;
  guildId: string;
  channelId: string;
  messageId: string;
  lastRenderHash: string;
  imageUrl: string | null;
  sourceUrl: string | null;
  imageStatus: QuakeImageStatus;
  alertState: AlertState;
  /** Whether the configured role has been pinged for this event. */
  mentioned: boolean;
  updatedAt: number;
}

export interface QuakeEventDraft {
  issuedAt: number | null;
  temporaryEventKey: string;
  canonicalEventId: string | null;
  occurredAt: number;
  hypocenterName: string | null;
  latitude: number | null;
  longitude: number | null;
  depthKm: number | null;
  magnitude: number | null;
  maxIntensity: number | null;
  tsunamiStatus: string | null;
  issueType: string | null;
  intensities: Record<string, number>;
  areaIntensities: Record<string, number>;
  status: QuakeEventStatus;
  source: QuakeSourceName;
  rawPayload: string;
}

export interface QuakeImageResult {
  imageUrl: string | null;
  detailUrl: string | null;
}

export interface YahooListEntry {
  detailPath: string;
  occurredAt: number;
  hypocenterName: string;
  magnitude: number | null;
  maxIntensity: number | null;
}

export interface QuakeSummary {
  id: string;
  occurredAt: number;
  hypocenterName: string | null;
  depthKm: number | null;
  magnitude: number | null;
  maxIntensity: number | null;
  issueType: string | null;
  status: QuakeEventStatus;
}
