import type pino from "pino";
import type { AppConfig } from "../config/env.js";
import type { QuakeEvent, RawP2PQuakeEvent } from "../types/quake.js";
import { getIssueRank } from "../types/quake.js";
import { parseP2PQuakeTimestamp } from "../utils/time.js";

export class JmaClient {
  constructor(
    private readonly config: AppConfig,
    private readonly logger: pino.Logger
  ) {}

  async fetchRecentDetailedQuakes(limit = 20): Promise<RawP2PQuakeEvent[]> {
    const url = new URL(`${this.config.P2PQUAKE_HTTP_BASE_URL.replace(/\/+$/, "")}/jma/quake`);
    url.searchParams.set("limit", String(limit));

    const response = await fetch(url, {
      signal: AbortSignal.timeout(this.config.P2PQUAKE_HTTP_TIMEOUT_MS)
    });

    if (!response.ok) {
      throw new Error(`JMA quake API failed: ${response.status}`);
    }

    const payload = (await response.json()) as RawP2PQuakeEvent[];
    return payload.filter((entry) => entry.code === 551 && !!entry.earthquake && !!entry.issue);
  }

  async findMatchingDetailedQuake(event: QuakeEvent): Promise<RawP2PQuakeEvent | null> {
    const match = pickMostDetailed(await this.fetchRecentDetailedQuakes(), event);
    this.logger.debug({ found: !!match, eventId: event.id }, "Resolved detailed quake candidate");
    return match;
  }
}

/** 同じ地震の報のうち最も詳しいものを返す。同じ詳しさなら先頭（API は新しい順）を優先する。 */
export function pickMostDetailed(reports: RawP2PQuakeEvent[], event: QuakeEvent): RawP2PQuakeEvent | null {
  const nameOf = (report: RawP2PQuakeEvent): string => report.earthquake?.hypocenter?.name?.trim() ?? "";
  const rankOf = (report: RawP2PQuakeEvent): number => getIssueRank(report.issue?.type ?? null);

  const sameTime = reports.filter(
    (report) => report.earthquake && parseP2PQuakeTimestamp(report.earthquake.time) === event.occurredAt
  );

  let name = event.hypocenterName;
  if (name === null) {
    // 震度速報には震源名がない。同時刻の震源が 1 つに絞れるときだけ対応付ける。
    const names = [...new Set(sameTime.map(nameOf).filter((value) => value.length > 0))];
    if (names.length !== 1) {
      return null;
    }
    name = names[0] ?? null;
  }

  let best: RawP2PQuakeEvent | null = null;
  for (const report of sameTime) {
    if (nameOf(report) !== name || rankOf(report) < getIssueRank(event.issueType)) {
      continue;
    }
    if (!best || rankOf(report) > rankOf(best)) {
      best = report;
    }
  }
  return best;
}
