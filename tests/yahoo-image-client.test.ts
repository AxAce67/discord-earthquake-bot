import { describe, expect, it } from "vitest";
import { parseYahooImageUrl } from "../src/sources/yahoo-image-client.js";

describe("Yahoo earthquake parsers", () => {
  it("extracts image URL from Yahoo detail HTML", () => {
    const html = `
      <html>
        <head>
          <meta property="og:image" content="https://s.yimg.jp/images/weather/earthquake/20260309113622_point.png" />
        </head>
        <body>
          <img src="https://s.yimg.jp/images/weather/earthquake/20260309113622_point.png" />
        </body>
      </html>
    `;

    expect(parseYahooImageUrl(html)).toBe("https://s.yimg.jp/images/weather/earthquake/20260309113622_point.png");
  });
});
