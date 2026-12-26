import { describe, expect, it } from "vitest";
import { createDefaultGuildQuakeSettings, createDraftFromRawP2PQuakeEvent } from "../src/domain/quake-event.js";
import { listAreaPrefectures } from "../src/domain/prefectures.js";
import { createQuakeNotice, createTsunamiNotice } from "../src/services/notices.js";
import type { GuildQuakeSettings, QuakeEvent } from "../src/types/quake.js";
import type { TsunamiGrade } from "../src/types/tsunami.js";
import { KANAGAWA, quakeEvent, report } from "./fixtures.js";

const follow = (regions: string[], thresholdIntensity = 0): GuildQuakeSettings => ({
  ...createDefaultGuildQuakeSettings("guild"),
  regions,
  thresholdIntensity
});
const wants = (event: Partial<QuakeEvent>, settings: GuildQuakeSettings) =>
  createQuakeNotice(quakeEvent(event), async () => null).isWanted(settings);

describe("region filter", () => {
  it("applies the threshold to the selected prefectures only", () => {
    const event = { maxIntensity: 45, intensities: { 東京: 20, 神奈川: 45 } };
    expect(wants(event, follow([], 40))).toBe(true);
    expect(wants(event, follow(["神奈川"], 40))).toBe(true);
    expect(wants(event, follow(["東京"], 40))).toBe(false);
    expect(wants(event, follow(["東京"], 20))).toBe(true);
    expect(wants(event, follow(["大阪"]))).toBe(false);
  });

  it("waits for intensities before notifying, but trusts a report without a breakdown", () => {
    expect(wants({ maxIntensity: null, status: "detailed" }, follow(["東京"]))).toBe(false);
    expect(wants({ maxIntensity: 45 }, follow(["東京"], 40))).toBe(true);
  });

  it("matches shaking and warnings by area", () => {
    const shaking = { status: "suspected" as const, maxIntensity: null, feltAreas: ["神奈川"] };
    expect(wants(shaking, follow(["神奈川"]))).toBe(true);
    expect(wants(shaking, follow(["大阪"]))).toBe(false);

    const warned = (pref: string): Partial<QuakeEvent> => ({
      status: "warning",
      maxIntensity: null,
      eew: {
        eventId: "1",
        serial: 1,
        issuedAt: 1,
        cancelled: false,
        hypocenterName: null,
        latitude: null,
        longitude: null,
        areas: [{ pref, name: pref }]
      }
    });
    expect(wants(warned("北海道道東"), follow(["北海道"], 45))).toBe(true);
    expect(wants(warned("北海道道東"), follow(["東京"], 45))).toBe(false);
    expect(wants(warned("未知の地域"), follow(["東京"], 45))).toBe(true);
  });

  it("raises tsunami alerts by the grade in the selected prefectures", () => {
    const notice = (fukushima: TsunamiGrade) =>
      createTsunamiNotice({
        id: "tsunami:1",
        issuedAt: 1,
        cancelled: false,
        updatedAt: 1,
        areas: [
          { name: "岩手県", grade: "major", arrival: { time: null, condition: null }, height: null },
          { name: "福島県", grade: fukushima, arrival: { time: null, condition: null }, height: null }
        ]
      }, async () => null);
    const settings = follow(["福島"]);
    expect(notice("watch").isWanted(follow(["長野"]))).toBe(false);
    expect(notice("watch").settledState("none", settings)).toBe("watch");
    expect(notice("watch").nextAlert("watch", settings)).toBeNull();
    expect(notice("warning").nextAlert("watch", settings)?.state).toBe("warning");
  });

  it("maps area names to prefectures", () => {
    expect(listAreaPrefectures("京都府")).toEqual(["京都"]);
    expect(listAreaPrefectures("東京都")).toEqual(["東京"]);
    expect(listAreaPrefectures("伊勢・三河湾")).toEqual(["愛知", "三重"]);
    expect(listAreaPrefectures("沖縄本島地方")).toEqual(["沖縄"]);
  });

  it("keeps the highest intensity per prefecture", () => {
    const points = [
      { pref: "東京都", scale: 10 },
      { pref: "東京都", scale: 30 },
      { pref: "北海道", scale: 20 }
    ];
    const draft = createDraftFromRawP2PQuakeEvent({ ...report("DetailScale", KANAGAWA), points }, "p2pquake");
    expect(draft.intensities).toEqual({ 北海道: 20, 東京: 30 });
  });
});
