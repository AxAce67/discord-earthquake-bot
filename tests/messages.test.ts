import { describe, expect, it } from "vitest";
import { buildHelpEmbed } from "../src/ui/help-embed.js";
import { buildQuakeMessage, buildTestMessage, createTestEvent } from "../src/ui/quake-message.js";
import { buildTsunamiMessage } from "../src/ui/tsunami-message.js";
import { getTexts } from "../src/ui/texts/index.js";
import { parseTsunamiAreas } from "../src/domain/tsunami.js";
import { createDefaultGuildQuakeSettings } from "../src/domain/quake-event.js";
import { PREFECTURES } from "../src/domain/prefectures.js";
import { buildSecondPage, buildSettingsPanel } from "../src/ui/settings-panel.js";
import { quakeEvent, tsunami } from "./fixtures.js";

describe("buildTsunamiMessage", () => {
  it("fits every forecast area within Discord's limits", () => {
    const areas = Array.from({ length: 66 }, (_, index) => ({
      name: `津波予報区の長い名前その${index}`,
      grade: "major" as const,
      arrival: { time: null, condition: "immediate" as const },
      height: "１０ｍ超"
    }));
    const message = buildTsunamiMessage({ id: "t", issuedAt: 1, cancelled: false, areas, updatedAt: 1 }, "ja");
    const embed = message.embeds[0].toJSON();
    const field = embed.fields?.find(({ name }) => name.startsWith("大津波警報"));
    const shown = field!.value.split("\n").length - 1;
    expect(field!.value.length).toBeLessThanOrEqual(1024);
    expect(field!.value).toContain(`ほか${66 - shown}地域`);
  });
});

describe("buildQuakeMessage", () => {
  const summarize = (overrides: Parameters<typeof quakeEvent>[0]) => {
    const { content, embeds } = buildQuakeMessage(quakeEvent(overrides), "ja");
    return { content, embed: embeds[0].toJSON() };
  };

  it("puts the essentials in the preview line", () => {
    const { content, embed } = summarize({
      hypocenterName: "神奈川県東部",
      issueType: "DetailScale",
      status: "final",
      maxIntensity: 45,
      tsunamiStatus: "None",
      intensities: { 東京: 30, 神奈川: 45, 千葉: 30 }
    });
    expect(content).toBe("**神奈川県東部で地震　最大震度5弱**\n【震源・震度情報】津波の心配なし");
    expect(embed.color).toBe(0xffe600);
    expect(embed.description).toContain("**震度5弱**　神奈川\n**震度3**　東京、千葉");
  });

  it("replaces the Yahoo image once our own map is attached", () => {
    const event = quakeEvent({ imageUrl: "https://yahoo.test/a.png", sourceUrl: "https://yahoo.test/a.html" });
    const build = (hasMap: boolean) => buildQuakeMessage(event, "ja", hasMap).embeds[0].toJSON();
    expect(build(false).image?.url).toBe("https://yahoo.test/a.png");
    expect(build(true).image?.url).toBe("attachment://quake-map.png");
    expect(JSON.stringify(build(true))).not.toContain("yahoo");
  });

  it("never claims there is no tsunami while that is unknown", () => {
    for (const tsunamiStatus of [null, "Unknown", "Checking"]) {
      expect(JSON.stringify(summarize({ tsunamiStatus }))).not.toContain("心配");
    }
  });

  it("does not show an intensity it does not know", () => {
    const { content } = summarize({ maxIntensity: null, hypocenterName: "フィジー諸島", issueType: "Foreign" });
    expect(content).toContain("フィジー諸島で地震");
    expect(content).not.toContain("震度");
  });

  it("marks test messages clearly and builds valid embeds", () => {
    const { content, embeds } = buildTestMessage(createTestEvent("ja"), "ja");
    expect(content).toContain("実際の地震ではありません");
    expect(embeds[0].toJSON().title).toContain("【テスト】");
    expect(() => buildHelpEmbed(getTexts("ja")).toJSON()).not.toThrow();
  });
});

describe("English display", () => {
  const JAPANESE = /[\u3000-\u30ff\u4e00-\u9fff\uff00-\uffef]/;

  it("leaves no Japanese in quake, warning and tsunami messages", () => {
    const quake = quakeEvent({
      hypocenterName: "神奈川県東部",
      issueType: "DetailScale",
      status: "final",
      tsunamiStatus: "None",
      intensities: Object.fromEntries(PREFECTURES.map((name) => [name, 30]))
    });
    const eew = {
      eventId: "1",
      serial: 2,
      issuedAt: 1,
      cancelled: false,
      hypocenterName: "北海道東方沖",
      latitude: null,
      longitude: null,
      areas: [{ pref: "北海道道東", name: "根室地方南部" }]
    };
    const wave = { id: "t", issuedAt: 1, cancelled: false, areas: parseTsunamiAreas(tsunami(5, "Warning")), updatedAt: 1 };
    const messages = [
      buildQuakeMessage(quake, "en"),
      buildQuakeMessage(quakeEvent({ status: "warning", eew }), "en"),
      buildQuakeMessage(quakeEvent({ status: "suspected", feltAreas: ["東京"] }), "en"),
      buildTsunamiMessage(wave, "en"),
      buildTsunamiMessage({ ...wave, cancelled: true }, "en"),
      buildTestMessage(createTestEvent("en"), "en")
    ];
    for (const { content, embeds } of messages) {
      expect(JSON.stringify([content, embeds[0].toJSON()])).not.toMatch(JAPANESE);
    }
    expect(messages[0]?.content).toContain("Eastern Kanagawa Prefecture | Max intensity 3");
    expect(JSON.stringify(messages[3]?.embeds[0].toJSON())).toContain("3 m · Dec 25, 8:40");
  });

  it("builds valid settings pages in both languages", () => {
    const settings = {
      ...createDefaultGuildQuakeSettings("1"),
      channelId: "123456789012345678",
      mentionRoleId: "123456789012345679",
      regions: [...PREFECTURES]
    };
    for (const language of ["ja", "en"] as const) {
      for (const build of [buildSettingsPanel, buildSecondPage]) {
        const { embeds, components } = build({ ...settings, language });
        expect(() => [...embeds, ...components].forEach((part) => part.toJSON())).not.toThrow();
      }
    }
    expect(JSON.stringify(buildSettingsPanel({ ...settings, language: "en" }).components.map((part) => {
      const { components } = part.toJSON();
      return components.map((item) => ("options" in item ? item.options?.map(({ label }) => label) : "label" in item && item.label));
    }))).not.toMatch(JAPANESE);
  });
});
