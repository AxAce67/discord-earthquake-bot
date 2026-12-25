import { describe, expect, it } from "vitest";
import { testConfig } from "./fixtures.js";

describe("loadConfig", () => {
  it.each([
    ["false", false],
    ["true", true],
    ["", false]
  ])("parses P2PQUAKE_LOG_INCOMING=%j as %s", (value, expected) => {
    expect(testConfig({ P2PQUAKE_LOG_INCOMING: value }).P2PQUAKE_LOG_INCOMING).toBe(expected);
  });
});
