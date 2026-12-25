import { describe, expect, it } from "vitest";
import { buildHelpEmbed } from "../src/ui/help-embed.js";
import { buildQuakeMessage, buildTestMessage } from "../src/ui/quake-message.js";
import { buildTsunamiMessage } from "../src/ui/tsunami-message.js";
import { quakeEvent } from "./fixtures.js";

describe("buildTsunamiMessage", () => {
  it("fits every forecast area within Discord's limits", () => {
    const areas = Array.from({ length: 66 }, (_, index) => ({
      name: `津波予報区の長い名前その${index}`,
      grade: "major" as const,
      arrival: "ただちに津波来襲と予測",
      height: "１０ｍ超"
    }));
    const message = buildTsunamiMessage({ id: "t", issuedAt: 1, cancelled: false, areas, updatedAt: 1 });
    const embed = message.embeds[0].toJSON();
    const field = embed.fields?.find(({ name }) => name.startsWith("大津波警報"));
    const shown = field!.value.split("\n").length - 1;
    expect(field!.value.length).toBeLessThanOrEqual(1024);
    expect(field!.value).toContain(`ほか${66 - shown}地域`);
  });
});

describe("buildQuakeMessage", () => {
  const summarize = (overrides: Parameters<typeof quakeEvent>[0]) => {
    const { content, embeds } = buildQuakeMessage(quakeEvent(overrides));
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
    expect(content).toBe("【震源・震度情報】神奈川県東部で地震　最大震度5弱　津波の心配なし");
    expect(embed.color).toBe(0xffe600);
    expect(embed.fields?.find(({ name }) => name === "各地の震度")?.value).toBe(
      "**震度5弱**　神奈川\n**震度3**　東京、千葉"
    );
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
    const { content, embeds } = buildTestMessage();
    expect(content).toContain("実際の地震ではありません");
    expect(embeds[0].toJSON().title).toContain("【テスト】");
    expect(() => buildHelpEmbed().toJSON()).not.toThrow();
  });
});
