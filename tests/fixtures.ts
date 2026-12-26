import type {
  RawEewEvent,
  RawP2PQuakeEvent,
  RawP2PQuakeHypocenter,
  RawTsunamiEvent,
  RawUserquakeEvaluation
} from "../src/types/p2pquake.js";
import type { QuakeEvent } from "../src/types/quake.js";
import { loadConfig, type AppConfig } from "../src/config/env.js";

export function testConfig(env: Record<string, string> = {}): AppConfig {
  return loadConfig({ DISCORD_TOKEN: "token", DISCORD_CLIENT_ID: "client", ...env });
}

const UNKNOWN_HYPOCENTER = { name: "", latitude: -200, longitude: -200, depth: -1, magnitude: -1 };
export const KANAGAWA = { name: "神奈川県東部", latitude: 35.4, longitude: 139.6, depth: 20, magnitude: 4.3 };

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
    jmaEventId: null,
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
    eew: null,
    feltAreas: [],
    intensities: {},
    areaIntensities: {},
    lastIssuedAt: null,
    imageUrl: null,
    sourceUrl: null,
    createdAt: 1,
    updatedAt: 1,
    ...overrides
  };
}

export function warning(serial: number, overrides: Partial<RawEewEvent> = {}): RawEewEvent {
  return {
    id: `warning-${serial}`,
    code: 556,
    time: "2026/12/25 08:00:45.000",
    cancelled: false,
    issue: { time: "2026/12/25 08:00:44", eventId: "20261225080035", serial: String(serial) },
    earthquake: { originTime: "2026/12/25 08:00:21", arrivalTime: "2026/12/25 08:00:35", hypocenter: KANAGAWA },
    areas: [{ pref: "神奈川", name: "神奈川県東部" }],
    ...overrides
  };
}

export function userquake(overrides: Partial<RawUserquakeEvaluation> = {}): RawUserquakeEvaluation {
  return {
    id: "userquake-1",
    code: 9611,
    time: "2026/12/25 08:00:50.000",
    started_at: "2026/12/25 08:00:45.011",
    confidence: 0.98052,
    area_confidences: { "270": { confidence: 1, count: 47 }, "151": { confidence: 0.01, count: 1 } },
    ...overrides
  };
}

export function tsunami(minute: number, grade: string | null, id = `tsunami-${minute}`): RawTsunamiEvent {
  const time = `2026/12/25 08:${String(minute).padStart(2, "0")}:00`;
  return {
    id,
    code: 552,
    time: `${time}.123`,
    cancelled: grade === null,
    issue: { source: "気象庁", time, type: "Focus" },
    areas:
      grade === null
        ? []
        : [
            {
              name: "福島県",
              grade,
              immediate: false,
              firstHeight: { arrivalTime: "2026/12/25 08:40:00" },
              maxHeight: { description: "３ｍ", value: 3 }
            }
          ]
  };
}
