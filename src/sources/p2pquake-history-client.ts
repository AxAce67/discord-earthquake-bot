import type pino from "pino";
import type { AppConfig } from "../config/env.js";
import type { P2PQuakeMessage, RawP2PQuakeEvent } from "../types/p2pquake.js";
import type { QuakeEvent } from "../types/quake.js";
import { getIssueRank } from "../domain/quake-event.js";
import { parseP2PQuakeTimestamp } from "../utils/time.js";

export class P2PQuakeHistoryClient {
  constructor(
    private readonly config: AppConfig,
    private readonly logger: pino.Logger
  ) {}

  async fetchRecent(codes: number[], limit: number): Promise<P2PQuakeMessage[]> {
    const params = new URLSearchParams(codes.map((code) => ["codes", String(code)]));
    params.set("limit", String(limit));
    return this.fetchJson<P2PQuakeMessage[]>(`/history?${params}`);
  }

  async findMatchingDetailedQuake(event: QuakeEvent): Promise<RawP2PQuakeEvent | null> {
    const reports = await this.fetchJson<RawP2PQuakeEvent[]>("/jma/quake?limit=20");
    const match = pickMostDetailed(
      reports.filter((entry) => entry.code === 551 && !!entry.earthquake && !!entry.issue),
      event
    );
    this.logger.debug({ found: !!match, eventId: event.id }, "Resolved detailed quake candidate");
    return match;
  }

  private async fetchJson<T>(path: string): Promise<T> {
    const response = await fetch(`${this.config.P2PQUAKE_HTTP_BASE_URL.replace(/\/+$/, "")}${path}`, {
      signal: AbortSignal.timeout(this.config.P2PQUAKE_HTTP_TIMEOUT_MS)
    });
    if (!response.ok) {
      throw new Error(`P2PQuake API failed: ${response.status}`);
    }
    return (await response.json()) as T;
  }
}

export function pickMostDetailed(reports: RawP2PQuakeEvent[], event: QuakeEvent): RawP2PQuakeEvent | null {
  const nameOf = (report: RawP2PQuakeEvent): string => report.earthquake?.hypocenter?.name?.trim() ?? "";
  const rankOf = (report: RawP2PQuakeEvent): number => getIssueRank(report.issue?.type ?? null);

  const sameTime = reports.filter(
    (report) => report.earthquake && parseP2PQuakeTimestamp(report.earthquake.time) === event.occurredAt
  );

  let name = event.hypocenterName;
  if (name === null) {
    // Intensity prompts have no hypocenter, so match only when a single candidate shares the time.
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
