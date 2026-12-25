import { parseTsunamiAreas } from "../domain/tsunami.js";
import { TsunamiRepository } from "../storage/repositories.js";
import type { RawTsunamiEvent } from "../types/p2pquake.js";
import type { TsunamiEvent } from "../types/tsunami.js";
import { parseP2PQuakeTimestamp } from "../utils/time.js";

/** A lost cancellation must not attach the next tsunami to an old message. */
const EPISODE_TIMEOUT_MS = 48 * 60 * 60 * 1000;

export class TsunamiService {
  constructor(private readonly tsunamis: TsunamiRepository) {}

  /** Returns null when the message brings nothing new. */
  async ingest(raw: RawTsunamiEvent): Promise<TsunamiEvent | null> {
    const issuedAt = parseP2PQuakeTimestamp(raw.issue.time);
    const latest = await this.tsunamis.findLatest();
    if (latest && issuedAt <= latest.issuedAt) {
      return null;
    }

    const active = latest && !latest.cancelled && issuedAt - latest.issuedAt < EPISODE_TIMEOUT_MS ? latest : null;
    if (raw.cancelled && !active) {
      return null;
    }

    const tsunami: TsunamiEvent = {
      id: active?.id ?? `tsunami:${issuedAt}`,
      issuedAt,
      cancelled: raw.cancelled,
      areas: raw.cancelled ? (active?.areas ?? []) : parseTsunamiAreas(raw),
      updatedAt: Date.now()
    };
    await this.tsunamis.save(tsunami);
    return tsunami;
  }
}
