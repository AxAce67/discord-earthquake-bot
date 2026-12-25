import { describe, expect, it } from "vitest";
import { pickMostDetailed } from "../src/sources/p2pquake-history-client.js";
import { KANAGAWA, quakeEvent, report, testConfig } from "./fixtures.js";

describe("loadConfig", () => {
  it.each([
    ["false", false],
    ["true", true],
    ["", false]
  ])("parses P2PQUAKE_LOG_INCOMING=%j as %s", (value, expected) => {
    expect(testConfig({ P2PQUAKE_LOG_INCOMING: value }).P2PQUAKE_LOG_INCOMING).toBe(expected);
  });
});

describe("pickMostDetailed", () => {
  const detail = report("DetailScale", KANAGAWA);
  const reports = [detail, report("Destination", KANAGAWA, -1), report("ScalePrompt", null)];

  it("resolves a nameless scale prompt to the detailed report, not to itself", () => {
    expect(pickMostDetailed(reports, quakeEvent())).toBe(detail);
  });

  it("does not guess when two quakes share the same time", () => {
    const other = report("DetailScale", { ...KANAGAWA, name: "茨城県沖" });
    expect(pickMostDetailed([...reports, other], quakeEvent())).toBeNull();
  });

  it("ignores reports less detailed than the current event", () => {
    const event = quakeEvent({ hypocenterName: KANAGAWA.name, issueType: "DetailScale" });
    expect(pickMostDetailed(reports.slice(1), event)).toBeNull();
  });
});
