import type { QuakeEvent, RawP2PQuakeEvent, RawP2PQuakeHypocenter } from "../src/types/quake.js";
import { loadConfig, type AppConfig } from "../src/config/env.js";

export function testConfig(env: Record<string, string> = {}): AppConfig {
  return loadConfig({ DISCORD_TOKEN: "token", DISCORD_CLIENT_ID: "client", ...env });
}

const UNKNOWN_HYPOCENTER = { name: "", latitude: -200, longitude: -200, depth: -1, magnitude: -1 };
export const KANAGAWA = { name: "神奈川県東部", latitude: 35.4, longitude: 139.6, depth: 20, magnitude: 4.3 };

/** 2026/12/25 08:00 の地震で実際に届いた報の形を再現する。 */
export function report(type: string, hypocenter: RawP2PQuakeHypocenter | null, maxScale = 30, id = type): RawP2PQuakeEvent {
  return {
    id,
    code: 551,
    time: "2026/12/25 08:02:08.372",
    issue: { source: "気象庁", time: "2026/12/25 08:02:00", type },
    earthquake: {
      time: "2026/12/25 08:00:00",
      hypocenter: hypocenter ?? UNKNOWN_HYPOCENTER,
      maxScale,
      domesticTsunami: "None"
    }
  };
}

export function quakeEvent(overrides: Partial<QuakeEvent> = {}): QuakeEvent {
  return {
    id: "event-1",
    canonicalEventId: null,
    temporaryEventKey: "key",
    sourceFirst: "p2pquake",
    occurredAt: Date.parse("2026-12-25T08:00:00+09:00"),
    hypocenterName: null,
    latitude: null,
    longitude: null,
    depthKm: null,
    magnitude: null,
    maxIntensity: 30,
    tsunamiStatus: "Checking",
    issueType: "ScalePrompt",
    status: "detected",
    rawFastPayload: "{}",
    rawAuthoritativePayload: null,
    sourcesSeen: ["p2pquake"],
    createdAt: 1,
    updatedAt: 1,
    ...overrides
  };
}
