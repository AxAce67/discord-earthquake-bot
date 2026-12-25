import { describe, expect, it } from "vitest";
import { buildTsunamiEmbed } from "../src/ui/tsunami-embed.js";

describe("buildTsunamiEmbed", () => {
  it("fits every forecast area within Discord's limits", () => {
    const areas = Array.from({ length: 66 }, (_, index) => ({
      name: `津波予報区の長い名前その${index}`,
      grade: "major" as const,
      arrival: "ただちに津波来襲と予測",
      height: "１０ｍ超"
    }));
    const embed = buildTsunamiEmbed({ id: "t", issuedAt: 1, cancelled: false, areas, updatedAt: 1 }).toJSON();
    const field = embed.fields?.find(({ name }) => name === "大津波警報");
    const shown = field!.value.split("\n").length - 1;
    expect(field!.value.length).toBeLessThanOrEqual(1024);
    expect(field!.value).toContain(`ほか${66 - shown}地域`);
  });
});
