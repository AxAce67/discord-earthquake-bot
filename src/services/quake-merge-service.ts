import type pino from "pino";
import { QuakeEventRepository } from "../storage/repositories.js";
import type { RawEewEvent, RawP2PQuakeEvent, RawUserquakeEvaluation } from "../types/p2pquake.js";
import type { EewWarning, QuakeEvent, QuakeEventDraft, QuakeImageResult } from "../types/quake.js";
import {
  createDraftFromRawP2PQuakeEvent,
  createPreliminaryEvent,
  getIssueRank,
  getStatusRank,
  isPreliminary,
  listFeltPrefectures,
  normalizeHypocenterName
} from "../domain/quake-event.js";
import { MATCH_WINDOW_MS, isAlreadyReported, matchReport, matchWarning } from "../domain/quake-matching.js";
import { parseP2PQuakeTimestamp } from "../utils/time.js";

export interface MergeResult {
  event: QuakeEvent;
  isNew: boolean;
  changed: boolean;
}

function buildFallbackEventId(draft: QuakeEventDraft): string {
  return `quake:${draft.canonicalEventId ?? draft.temporaryEventKey}`;
}

export class QuakeMergeService {
  constructor(
    private readonly events: QuakeEventRepository,
    private readonly logger: pino.Logger
  ) {}

  async ingestReport(
    raw: RawP2PQuakeEvent,
    source: "p2pquake" | "jma" = "p2pquake",
    jmaEventId: string | null = null
  ): Promise<MergeResult> {
    const draft = createDraftFromRawP2PQuakeEvent(raw, source);
    const existing = await this.findBestMatch(draft, jmaEventId);
    const fallbackId = jmaEventId ? `jma:${jmaEventId}` : (raw.id ?? buildFallbackEventId(draft));
    const merged = this.merge(existing, draft, fallbackId, source === "jma");
    merged.jmaEventId ??= jmaEventId;
    await this.events.save(merged);

    const changed = !existing || hasEventMeaningfulChanges(existing, merged);
    this.logger.info({ eventId: merged.id, source, isNew: !existing, changed }, "Merged quake report");
    return { event: merged, isNew: !existing, changed };
  }

  async ingestWarning(raw: RawEewEvent): Promise<MergeResult | null> {
    const known = await this.findByOfficialId(raw.issue.eventId);
    const serial = Number(raw.issue.serial);

    if (raw.cancelled) {
      if (!known?.eew || known.eew.cancelled) {
        return null;
      }
      return this.saveChanges(known, {
        eew: { ...known.eew, cancelled: true },
        status: known.status === "warning" ? "cancelled" : known.status
      });
    }

    if (!raw.earthquake || (known?.eew && (known.eew.cancelled || known.eew.serial >= serial))) {
      return null;
    }

    const { hypocenter, condition, originTime } = raw.earthquake;
    const isAssumed = condition === "仮定震源要素";
    const hasLocation = !isAssumed && hypocenter?.latitude !== undefined && hypocenter.latitude > -200;
    const occurredAt = parseP2PQuakeTimestamp(originTime);
    const eew: EewWarning = {
      eventId: raw.issue.eventId,
      serial,
      issuedAt: parseP2PQuakeTimestamp(raw.issue.time),
      cancelled: false,
      hypocenterName: isAssumed ? null : normalizeHypocenterName(hypocenter?.name),
      latitude: hasLocation ? (hypocenter.latitude ?? null) : null,
      longitude: hasLocation ? (hypocenter.longitude ?? null) : null,
      areas: (raw.areas ?? []).map(({ pref, name }) => ({ pref, name }))
    };

    const existing =
      known ?? matchWarning(await this.events.findRecentCandidates(occurredAt, MATCH_WINDOW_MS), occurredAt, eew);
    if (existing) {
      return this.saveChanges(existing, {
        eew,
        ...(isPreliminary(existing) ? { status: "warning" as const, occurredAt } : {})
      });
    }

    return this.saveNew({
      ...createPreliminaryEvent(`eew:${eew.eventId}`, occurredAt, JSON.stringify(raw)),
      status: "warning",
      eew
    });
  }

  async ingestUserquake(raw: RawUserquakeEvaluation): Promise<MergeResult | null> {
    const id = `userquake:${raw.started_at}`;
    const felt = listFeltPrefectures(raw);
    const existing = await this.events.findById(id);
    if (existing) {
      const feltAreas = [...new Set([...existing.feltAreas, ...felt])];
      if (existing.status !== "suspected" || feltAreas.length === existing.feltAreas.length) {
        return null;
      }
      return this.saveChanges(existing, { feltAreas });
    }

    const startedAt = parseP2PQuakeTimestamp(raw.started_at);
    if (isAlreadyReported(await this.events.findRecentCandidates(startedAt, MATCH_WINDOW_MS), startedAt)) {
      return null;
    }

    return this.saveNew({
      ...createPreliminaryEvent(id, startedAt, JSON.stringify(raw)),
      status: "suspected",
      feltAreas: felt
    });
  }

  async withdrawSuspected(eventId: string): Promise<QuakeEvent | null> {
    const event = await this.events.findById(eventId);
    if (event?.status !== "suspected") {
      return null;
    }
    return (await this.saveChanges(event, { status: "withdrawn" })).event;
  }

  async applyYahooResult(eventId: string, result: QuakeImageResult): Promise<MergeResult | null> {
    const event = await this.events.findById(eventId);
    if (!event) {
      return null;
    }

    return this.saveChanges(event, {
      imageUrl: result.imageUrl ?? event.imageUrl,
      sourceUrl: result.detailUrl ?? event.sourceUrl,
      sourcesSeen: event.sourcesSeen.includes("yahoo") ? event.sourcesSeen : [...event.sourcesSeen, "yahoo"]
    });
  }

  private async findBestMatch(draft: QuakeEventDraft, jmaEventId: string | null): Promise<QuakeEvent | null> {
    const known = jmaEventId ? await this.findByOfficialId(jmaEventId) : null;
    if (known) {
      return known;
    }

    const isCompatible = (event: QuakeEvent): boolean => {
      const officialId = event.jmaEventId ?? event.eew?.eventId;
      return !jmaEventId || !officialId || officialId === jmaEventId;
    };
    const sameKey = await this.events.findByTemporaryEventKey(draft.temporaryEventKey);
    if (sameKey && isCompatible(sameKey)) {
      return sameKey;
    }
    const candidates = await this.events.findRecentCandidates(draft.occurredAt, MATCH_WINDOW_MS);
    return matchReport(candidates.filter(isCompatible), draft);
  }

  private async findByOfficialId(id: string): Promise<QuakeEvent | null> {
    return (await this.events.findByEewEventId(id)) ?? (await this.events.findByJmaEventId(id));
  }

  private async saveNew(event: QuakeEvent): Promise<MergeResult> {
    await this.events.save(event);
    this.logger.info({ eventId: event.id, status: event.status }, "Created preliminary quake event");
    return { event, isNew: true, changed: true };
  }

  private async saveChanges(existing: QuakeEvent, changes: Partial<QuakeEvent>): Promise<MergeResult> {
    const event: QuakeEvent = { ...existing, ...changes, updatedAt: Date.now() };
    await this.events.save(event);
    return { event, isNew: false, changed: hasEventMeaningfulChanges(existing, event) };
  }

  private merge(
    existing: QuakeEvent | null,
    draft: QuakeEventDraft,
    fallbackId: string,
    authoritative = false
  ): QuakeEvent {
    if (!existing) {
      const now = Date.now();
      return {
        id: fallbackId,
        canonicalEventId: draft.canonicalEventId,
        temporaryEventKey: draft.temporaryEventKey,
        jmaEventId: null,
        sourceFirst: draft.source,
        occurredAt: draft.occurredAt,
        hypocenterName: draft.hypocenterName,
        latitude: draft.latitude,
        longitude: draft.longitude,
        depthKm: draft.depthKm,
        magnitude: draft.magnitude,
        maxIntensity: draft.maxIntensity,
        tsunamiStatus: draft.tsunamiStatus,
        issueType: draft.issueType,
        status: draft.status,
        rawFastPayload: draft.rawPayload,
        rawAuthoritativePayload: authoritative ? draft.rawPayload : null,
        sourcesSeen: [draft.source],
        eew: null,
        feltAreas: [],
        intensities: draft.intensities,
        areaIntensities: draft.areaIntensities,
        lastIssuedAt: draft.issuedAt,
        imageUrl: null,
        sourceUrl: null,
        createdAt: now,
        updatedAt: now
      };
    }

    // Reports can be resent or arrive out of order: older ones only fill gaps.
    const isLatest =
      existing.lastIssuedAt === null || draft.issuedAt === null || draft.issuedAt >= existing.lastIssuedAt;
    const pick = <T>(current: T | null, incoming: T | null): T | null =>
      isLatest ? (incoming ?? current) : (current ?? incoming);
    const wasPreliminary = isPreliminary(existing);
    const isLocated = existing.hypocenterName === null && draft.hypocenterName !== null;

    const takesIntensities =
      Object.keys(draft.intensities).length > 0 && (isLatest || Object.keys(existing.intensities).length === 0);
    // JMA polling only gives prefectures: keep the finer areas while both agree.
    const keepsAreas =
      !takesIntensities ||
      (Object.keys(draft.areaIntensities).length === 0 &&
        JSON.stringify(draft.intensities) === JSON.stringify(existing.intensities));

    const merged: QuakeEvent = {
      ...existing,
      // Later reports are matched against the origin time, so replace the provisional detection time.
      occurredAt: wasPreliminary || isLocated ? draft.occurredAt : existing.occurredAt,
      canonicalEventId: pick(existing.canonicalEventId, draft.canonicalEventId),
      temporaryEventKey: isLatest ? draft.temporaryEventKey : existing.temporaryEventKey,
      hypocenterName: pick(existing.hypocenterName, draft.hypocenterName),
      latitude: pick(existing.latitude, draft.latitude),
      longitude: pick(existing.longitude, draft.longitude),
      depthKm: pick(existing.depthKm, draft.depthKm),
      magnitude: pick(existing.magnitude, draft.magnitude),
      maxIntensity: pick(existing.maxIntensity, draft.maxIntensity),
      intensities: takesIntensities ? draft.intensities : existing.intensities,
      areaIntensities: keepsAreas ? existing.areaIntensities : draft.areaIntensities,
      tsunamiStatus: pick(existing.tsunamiStatus, draft.tsunamiStatus),
      issueType:
        getIssueRank(draft.issueType) >= getIssueRank(existing.issueType) ? draft.issueType : existing.issueType,
      status:
        wasPreliminary || getStatusRank(draft.status) >= getStatusRank(existing.status) ? draft.status : existing.status,
      rawFastPayload: authoritative ? existing.rawFastPayload : draft.rawPayload,
      rawAuthoritativePayload: authoritative ? draft.rawPayload : existing.rawAuthoritativePayload,
      lastIssuedAt: pick(existing.lastIssuedAt, draft.issuedAt),
      updatedAt: Date.now()
    };

    if (!merged.sourcesSeen.includes(draft.source)) {
      merged.sourcesSeen = [...merged.sourcesSeen, draft.source];
    }

    return merged;
  }
}

const MEANINGFUL_FIELDS = [
  "canonicalEventId",
  "temporaryEventKey",
  "hypocenterName",
  "latitude",
  "longitude",
  "depthKm",
  "magnitude",
  "maxIntensity",
  "tsunamiStatus",
  "issueType",
  "status",
  "imageUrl",
  "sourceUrl"
] as const satisfies readonly (keyof QuakeEvent)[];

function hasEventMeaningfulChanges(before: QuakeEvent, after: QuakeEvent): boolean {
  return (
    before.sourcesSeen.length !== after.sourcesSeen.length ||
    before.feltAreas.length !== after.feltAreas.length ||
    JSON.stringify(before.intensities) !== JSON.stringify(after.intensities) ||
    JSON.stringify(before.areaIntensities) !== JSON.stringify(after.areaIntensities) ||
    JSON.stringify(before.eew) !== JSON.stringify(after.eew) ||
    MEANINGFUL_FIELDS.some((field) => before[field] !== after[field])
  );
}
