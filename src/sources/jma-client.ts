import type { AppConfig } from "../config/env.js";
import { findPrefectureByJisCode } from "../domain/prefectures.js";
import type { RawP2PQuakeEvent } from "../types/p2pquake.js";

export interface JmaReport {
  key: string;
  eventId: string;
  report: RawP2PQuakeEvent;
}

export interface RawJmaEntry {
  eid: string;
  ctt: string;
  ttl: string;
  ift: string;
  at: string;
  anm: string;
  cod: string;
  mag: string;
  maxi: string;
  int?: { code: string; maxi: string }[];
}

const ISSUE_TYPES: Readonly<Record<string, string>> = {
  震度速報: "ScalePrompt",
  震源に関する情報: "Destination",
  "震源・震度情報": "DetailScale",
  遠地地震に関する情報: "Foreign"
};

const SCALES: Readonly<Record<string, number>> = {
  "1": 10,
  "2": 20,
  "3": 30,
  "4": 40,
  "5-": 45,
  "5+": 50,
  "6-": 55,
  "6+": 60,
  "7": 70
};

export class JmaClient {
  private etag: string | null = null;

  constructor(private readonly config: AppConfig) {}

  /** Returns null when nothing changed since the last call. */
  async fetchReports(): Promise<JmaReport[] | null> {
    const response = await fetch(this.config.JMA_LIST_URL, {
      headers: this.etag ? { "if-none-match": this.etag } : {},
      signal: AbortSignal.timeout(this.config.JMA_HTTP_TIMEOUT_MS)
    });
    if (response.status === 304) {
      return null;
    }
    if (!response.ok) {
      throw new Error(`JMA request failed: ${response.status}`);
    }

    const entries = (await response.json()) as RawJmaEntry[];
    this.etag = response.headers.get("etag");
    return entries.map(parseJmaEntry).filter((report) => report !== null);
  }
}

export function parseJmaEntry(entry: RawJmaEntry): JmaReport | null {
  const type = ISSUE_TYPES[entry.ttl];
  const issued = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})$/.exec(entry.ctt);
  if (!type || !issued || entry.ift === "取消") {
    return null;
  }

  const [, year, month, day, hour, minute, second] = issued;
  const issuedAt = `${year}-${month}-${day}T${hour}:${minute}:${second}`;
  const location = /^([+-][\d.]+)([+-][\d.]+)([+-]\d+)?\/$/.exec(entry.cod ?? "");
  const magnitude = Number.parseFloat(entry.mag);

  return {
    key: `jma:${entry.eid}:${entry.ctt}:${type}`,
    eventId: entry.eid,
    report: {
      code: 551,
      time: issuedAt,
      issue: { source: "気象庁", time: issuedAt, type },
      earthquake: {
        time: entry.at,
        maxScale: SCALES[entry.maxi] ?? -1,
        hypocenter: {
          name: entry.anm,
          latitude: location ? Number(location[1]) : -200,
          longitude: location ? Number(location[2]) : -200,
          depth: location?.[3] ? Math.abs(Number(location[3])) / 1000 : -1,
          magnitude: Number.isNaN(magnitude) ? -1 : magnitude
        }
      },
      points: (entry.int ?? []).map(({ code, maxi }) => ({
        pref: findPrefectureByJisCode(code) ?? "",
        scale: SCALES[maxi] ?? -1
      }))
    }
  };
}
