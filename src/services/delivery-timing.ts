import type { DeliveryTimingRepository } from "../storage/repositories.js";

/** Where a piece of information came from and when. Omitted for information caught up on later. */
export interface Arrival {
  source: "p2pquake" | "jma";
  kind: string;
  /** Official announcement time. JMA often rounds it down to the minute. */
  issuedAt: number | null;
  /** When P2PQuake sent it on. */
  relayedAt: number | null;
  receivedAt: number;
}

export interface DeliveryTiming extends Arrival {
  noticeId: string;
  firstPostedAt: number | null;
  lastPostedAt: number | null;
  mapPostedAt: number | null;
  posted: number;
}

/** Follows one update through all of its deliveries. */
export class TimingRecorder {
  constructor(private readonly timings: DeliveryTimingRepository) {}

  start(noticeId: string, arrival: Arrival): DeliveryTiming {
    return { ...arrival, noticeId, firstPostedAt: null, lastPostedAt: null, mapPostedAt: null, posted: 0 };
  }

  markPosted(timing: DeliveryTiming | undefined, hasMap: boolean, isFollowUp: boolean): void {
    if (!timing) {
      return;
    }
    const now = Date.now();
    if (hasMap) {
      timing.mapPostedAt ??= now;
    }
    if (!isFollowUp) {
      timing.firstPostedAt ??= now;
      timing.lastPostedAt = now;
      timing.posted += 1;
    }
  }

  async save(timing: DeliveryTiming): Promise<void> {
    if (timing.posted > 0) {
      await this.timings.save(timing);
    }
  }
}
