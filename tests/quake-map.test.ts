import { describe, expect, it } from "vitest";
import { summarizeAreaIntensities } from "../src/domain/seismic-areas.js";
import { createTestEvent } from "../src/ui/quake-message.js";
import { buildQuakeMapSvg, renderQuakeMap } from "../src/ui/quake-map.js";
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
