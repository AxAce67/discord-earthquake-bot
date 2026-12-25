import { afterEach, describe, expect, it, vi } from "vitest";
import { JmaClient, parseJmaEntry, type RawJmaEntry } from "../src/sources/jma-client.js";
import { testConfig } from "./fixtures.js";

const ENTRY: RawJmaEntry = {
  eid: "20261225080035",
  ctt: "20261225080400",
  ttl: "震源・震度情報",
  ift: "発表",
  at: "2026-12-25T08:00:00+09:00",
  anm: "神奈川県東部",
  cod: "+35.4+139.6-20000/",
  mag: "4.3",
  maxi: "5-"
};

describe("JmaClient", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("converts an entry to the shared report format", () => {
    expect(parseJmaEntry(ENTRY)).toMatchObject({
      eventId: ENTRY.eid,
      report: {
        issue: { type: "DetailScale" },
        earthquake: {
          maxScale: 45,
          hypocenter: { name: "神奈川県東部", latitude: 35.4, longitude: 139.6, depth: 20, magnitude: 4.3 }
        }
      }
    });
  });

  it("marks missing values as unknown", () => {
    const prompt = parseJmaEntry({ ...ENTRY, ttl: "震度速報", anm: "", cod: "", mag: "", maxi: "3" });
    expect(prompt?.report.earthquake?.hypocenter).toMatchObject({ latitude: -200, depth: -1, magnitude: -1 });
    expect(parseJmaEntry({ ...ENTRY, cod: "+51.6+177.0/" })?.report.earthquake?.hypocenter?.depth).toBe(-1);
  });

  it("ignores cancelled entries and other kinds of information", () => {
    expect(parseJmaEntry({ ...ENTRY, ift: "取消" })).toBeNull();
    expect(parseJmaEntry({ ...ENTRY, ttl: "南海トラフ地震関連解説情報" })).toBeNull();
  });

  it("downloads the list only when it changed", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify([ENTRY]), { headers: { etag: "v1" } }))
      .mockResolvedValueOnce(new Response(null, { status: 304 }));
    vi.stubGlobal("fetch", fetchMock);
    const client = new JmaClient(testConfig());
    expect(await client.fetchReports()).toHaveLength(1);
    expect(await client.fetchReports()).toBeNull();
    expect(fetchMock.mock.calls[1]?.[1]).toMatchObject({ headers: { "if-none-match": "v1" } });
  });
});
