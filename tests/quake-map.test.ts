import { describe, expect, it } from "vitest";
import { summarizeAreaIntensities } from "../src/domain/seismic-areas.js";
import { createTestEvent } from "../src/ui/quake-message.js";
import { buildQuakeMapSvg, canDrawQuakeMap, renderQuakeMap } from "../src/ui/quake-map.js";
import { buildTsunamiMapSvg } from "../src/ui/tsunami-map.js";
import { buildOverseasMapSvg } from "../src/ui/overseas-map.js";
import { buildQuakeMessage } from "../src/ui/quake-message.js";
import { buildShakingMapSvg } from "../src/ui/shaking-map.js";
import type { QuakeEvent } from "../src/types/quake.js";
import { buildWarningMapSvg } from "../src/ui/warning-map.js";
import { quakeEvent } from "./fixtures.js";

const JAPANESE = /[\u3000-\u30ff\u4e00-\u9fff\uff00-\uffef]/;

describe("summarizeAreaIntensities", () => {
  it("accepts area names, stations and renamed stations", () => {
    const areas = summarizeAreaIntensities([
      { addr: "根室地方中部", scale: 40 },
      { addr: "別海町常盤", scale: 50 },
      { addr: "栃木市都賀町原宿", scale: 10 },
      { addr: "どこでもない場所", scale: 70 }
    ]);
    expect(areas).toEqual({ 根室地方中部: 50, 栃木県南部: 10 });
  });
});

describe("quake map", () => {
  const event = quakeEvent({ areaIntensities: { 根室地方中部: 50 }, intensities: { 北海道: 50 }, maxIntensity: 50 });

  it("draws a PNG", async () => {
    const png = await renderQuakeMap(createTestEvent("ja"), "ja", true);
    expect(png?.subarray(1, 4).toString()).toBe("PNG");
  });

  it("has nothing to draw without intensities in Japan", () => {
    expect(buildQuakeMapSvg(quakeEvent({ intensities: {} }), "ja")).toBeNull();
  });

  it("marks test maps and leaves no Japanese in English ones", () => {
    expect(buildQuakeMapSvg(event, "ja", true)).toContain("実際の地震ではありません");
    expect(buildQuakeMapSvg({ ...event, hypocenterName: "北海道東方沖" }, "en")).not.toMatch(JAPANESE);
  });

  it("does not paint remote islands from a prefecture-wide value", () => {
    const svg = buildQuakeMapSvg(quakeEvent({ intensities: { 東京: 30 }, maxIntensity: 30 }), "ja");
    expect(svg?.match(/<path[^>]*fill="#1450f5"/g)).toHaveLength(3);
  });
});

describe("tsunami map", () => {
  const area = (name: string, grade: "major" | "warning" | "watch", height: string) => ({
    name,
    grade,
    height,
    arrival: { time: null, condition: null }
  });
  const build = (areas: ReturnType<typeof area>[], language: "ja" | "en" = "ja") =>
    buildTsunamiMapSvg({ id: "t", issuedAt: 1, cancelled: false, areas, updatedAt: 1 }, language);

  it("shows the highest grade and wave, and what to do", () => {
    const svg = build([area("石川県能登", "major", "５ｍ"), area("佐渡", "warning", "３ｍ"), area("富山県", "warning", "３ｍ")]);
    for (const text of ["すぐ高台へ避難", ">5m<", "津波警報　2地域"]) {
      expect(svg).toContain(text);
    }
    expect(build([area("石川県能登", "major", "巨大"), area("佐渡", "warning", "１０ｍ超")])).toContain(">巨大<");
  });

  it("leaves no Japanese in English maps and draws nothing for unknown coasts", () => {
    expect(build([area("石川県能登", "major", "１０ｍ超")], "en")).not.toMatch(JAPANESE);
    expect(build([area("どこでもない海岸", "watch", "１ｍ")])).toBeNull();
  });
});

describe("early warning map", () => {
  const warned = (names: string[]) =>
    quakeEvent({
      status: "warning",
      eew: {
        eventId: "1",
        serial: 2,
        issuedAt: 1,
        cancelled: false,
        hypocenterName: "北海道東方沖",
        latitude: 43.7,
        longitude: 147.2,
        areas: names.map((name) => ({ pref: "北海道道東", name }))
      }
    });

  it("paints every warned area alike and shows no predicted strength", () => {
    const svg = buildWarningMapSvg(warned(["根室地方南部", "根室地方中部"]), "ja") ?? "";
    expect(svg.match(/<path[^>]*fill="#ff2800"/g)).toHaveLength(2);
    expect(svg).not.toMatch(/震度|規模|>M\d/);
  });

  it("leaves no Japanese in English and draws nothing for unknown areas", () => {
    expect(buildWarningMapSvg(warned(["根室地方南部"]), "en")).not.toMatch(JAPANESE);
    expect(buildWarningMapSvg(warned(["どこでもない地域"]), "ja")).toBeNull();
  });
});

describe("maps without intensities", () => {
  const overseas = (overrides: Partial<QuakeEvent> = {}) =>
    quakeEvent({
      issueType: "Foreign",
      status: "detailed",
      hypocenterName: "パナマ",
      latitude: 7.5,
      longitude: -80.8,
      magnitude: 7.6,
      maxIntensity: null,
      tsunamiStatus: "NonEffective",
      ...overrides
    });

  it("paints the prefectures with many reports and says that nothing is confirmed", () => {
    const event = quakeEvent({ status: "suspected", feltAreas: ["神奈川", "東京"] });
    const svg = buildShakingMapSvg(event, "ja") ?? "";
    expect(svg).toContain("未確認");
    expect(svg).toContain("ほか1都道府県");
    expect(svg).not.toMatch(/最大震度|#ff2800/);
    expect(buildShakingMapSvg(event, "en")).not.toMatch(JAPANESE);
    expect(canDrawQuakeMap({ ...event, status: "withdrawn" })).toBe(false);
  });

  it("draws overseas quakes across the Pacific, with Japan for comparison", () => {
    const svg = buildOverseasMapSvg(overseas(), "ja") ?? "";
    const japan = Number(/<circle cx="([\d.]+)"/.exec(svg)?.[1]);
    const origin = Number(/<path d="M([\d.]+) [\d.]+L[^"]*" stroke="#ffffff"/.exec(svg)?.[1]);
    expect(origin).toBeGreaterThan(japan);
    expect(svg).toContain("M7.6");
    expect(buildOverseasMapSvg(overseas(), "en")).not.toMatch(JAPANESE);
    expect(canDrawQuakeMap(overseas({ latitude: null }))).toBe(false);
  });

  it("never calls an eruption an earthquake", () => {
    const event = overseas({ issueType: "Eruption", magnitude: null, hypocenterName: "スンダ海峡" });
    for (const hasMap of [true, false]) {
      const { content, embeds, alt } = buildQuakeMessage(event, "ja", hasMap);
      expect(content).toContain("スンダ海峡で大規模な噴火");
      expect(JSON.stringify([content, embeds[0].toJSON().description, alt])).not.toMatch(/地震による|で地震|この地震/);
    }
    expect(buildOverseasMapSvg(event, "ja")).not.toContain("震源");
  });
});
