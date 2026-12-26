import type { EewWarning, QuakeEvent, QuakeEventDraft } from "../types/quake.js";
import { isOverseas, isPreliminary } from "../domain/quake-event.js";

export const MATCH_WINDOW_MS = 190_000;

/** Intensity prompts use the detection time, which can be a minute off the origin time. */
const REPORT_WINDOW_MS = 60_000;
/** Reports are truncated to the minute; warnings are not. */
const WARNING_WINDOW_MS = 90_000;
/** Detection lagged the quake by up to two minutes in recorded data. */
const USERQUAKE_MAX_DELAY_MS = 180_000;
const CLOCK_TOLERANCE_MS = 10_000;

interface Location {
  latitude: number | null;
  longitude: number | null;
}

function distanceWithin(a: Location, b: Location, degrees: number): boolean | null {
  if (a.latitude === null || a.longitude === null || b.latitude === null || b.longitude === null) {
    return null;
  }
  return Math.abs(a.latitude - b.latitude) <= degrees && Math.abs(a.longitude - b.longitude) <= degrees;
}

function closest(candidates: QuakeEvent[], occurredAt: number): QuakeEvent | null {
  const distance = (event: QuakeEvent): number => Math.abs(event.occurredAt - occurredAt);
  return candidates.reduce<QuakeEvent | null>(
    (best, candidate) => (!best || distance(candidate) < distance(best) ? candidate : best),
    null
  );
}

function couldBeFeltFrom(occurredAt: number, detectedAt: number): boolean {
  const delay = detectedAt - occurredAt;
  return delay >= -CLOCK_TOLERANCE_MS && delay <= USERQUAKE_MAX_DELAY_MS;
}

function isUserquakeOnly(event: QuakeEvent): boolean {
  return event.eew === null && (event.status === "suspected" || event.status === "withdrawn");
}

export function matchReport(candidates: QuakeEvent[], draft: QuakeEventDraft): QuakeEvent | null {
  const reported = candidates.filter(
    (candidate) => !isPreliminary(candidate) && Math.abs(candidate.occurredAt - draft.occurredAt) <= REPORT_WINDOW_MS
  );
  const match =
    reported.find(
      (candidate) => draft.canonicalEventId !== null && candidate.canonicalEventId === draft.canonicalEventId
    ) ?? reported.find((candidate) => isSameReport(candidate, draft));
  if (match) {
    return match;
  }

  // Overseas quakes never explain a domestic warning or shaking.
  if (isOverseas(draft.issueType)) {
    return null;
  }

  const warned = candidates.filter(
    (candidate) =>
      isPreliminary(candidate) &&
      candidate.eew !== null &&
      Math.abs(candidate.occurredAt - draft.occurredAt) <= WARNING_WINDOW_MS &&
      distanceWithin(candidate.eew, draft, 1.5) !== false
  );
  const felt = candidates.filter(
    (candidate) => isUserquakeOnly(candidate) && couldBeFeltFrom(draft.occurredAt, candidate.occurredAt)
  );
  return closest(warned, draft.occurredAt) ?? closest(felt, draft.occurredAt);
}

function isSameReport(candidate: QuakeEvent, draft: QuakeEventDraft): boolean {
  // Located reports of one quake share the exact time. Anything else is a separate quake in a swarm.
  if (candidate.hypocenterName !== null && draft.hypocenterName !== null && candidate.occurredAt !== draft.occurredAt) {
    return false;
  }

  if (candidate.hypocenterName !== null && candidate.hypocenterName === draft.hypocenterName) {
    return true;
  }

  const isNear = distanceWithin(candidate, draft, 0.3);
  if (isNear) {
    return true;
  }

  const lacksLocation = isNear === null || candidate.hypocenterName === null || draft.hypocenterName === null;
  const hasCompatibleIntensity =
    candidate.maxIntensity === draft.maxIntensity || candidate.maxIntensity === null || draft.maxIntensity === null;
  return lacksLocation && hasCompatibleIntensity;
}

export function matchWarning(candidates: QuakeEvent[], occurredAt: number, eew: EewWarning): QuakeEvent | null {
  const reported = candidates.filter(
    (candidate) =>
      !isPreliminary(candidate) &&
      candidate.eew === null &&
      !isOverseas(candidate.issueType) &&
      Math.abs(candidate.occurredAt - occurredAt) <= WARNING_WINDOW_MS &&
      distanceWithin(candidate, eew, 1.5) !== false
  );
  const felt = candidates.filter(
    (candidate) => isUserquakeOnly(candidate) && couldBeFeltFrom(occurredAt, candidate.occurredAt)
  );
  return closest(reported, occurredAt) ?? closest(felt, occurredAt);
}

export function isAlreadyReported(candidates: QuakeEvent[], detectedAt: number): boolean {
  return candidates.some(
    (candidate) =>
      candidate.status !== "withdrawn" &&
      !isOverseas(candidate.issueType) &&
      couldBeFeltFrom(candidate.occurredAt, detectedAt)
  );
}
