import type { AppConfig } from "../config/env.js";
import type { P2PQuakeMessage, RawTsunamiEvent } from "../types/p2pquake.js";

export class P2PQuakeHistoryClient {
  constructor(private readonly config: AppConfig) {}

  fetchRecent(codes: number[], limit: number): Promise<P2PQuakeMessage[]> {
    const params = new URLSearchParams(codes.map((code) => ["codes", String(code)]));
    params.set("limit", String(limit));
    return this.fetchJson<P2PQuakeMessage[]>(`/history?${params}`);
  }

  async fetchLatestTsunami(): Promise<RawTsunamiEvent | null> {
    return (await this.fetchJson<RawTsunamiEvent[]>("/jma/tsunami?limit=1"))[0] ?? null;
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
