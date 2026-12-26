import { isEruption } from "../domain/quake-event.js";
import type { Language, QuakeEvent } from "../types/quake.js";
import { readAsset } from "../utils/package-root.js";
import {
  LAND,
  MUTED,
  PANEL,
  PANEL_INNER,
  composeImage,
  createProjection,
  drawOrigin,
  drawPath,
  fitName,
  text,
  type Point
} from "./map-canvas.js";
import { getTexts } from "./texts/index.js";

const WORLD = readAsset<number[][]>("world.json");
const JAPAN: Point = [139.7, 35.7];
const JAPAN_COLOR = "#4dabf7";
const MARGIN = 110;
const MIN_SPAN = 60;
const QUAKE = { fill: "#1864ab", text: "#ffffff" };
const ERUPTION = { fill: "#d9480f", text: "#ffffff" };

/** Shows where an overseas quake or eruption is, seen from Japan. */
export function buildOverseasMapSvg(event: QuakeEvent, language: Language): string | null {
  if (event.latitude === null || event.longitude === null) {
    return null;
  }

  const texts = getTexts(language);
  const { map } = texts;
  // Takes the shorter way around the globe.
  const longitude = event.longitude < JAPAN[0] - 180 ? event.longitude + 360 : event.longitude;
  const projection = createProjection([JAPAN, [longitude, event.latitude]], MARGIN, MIN_SPAN);
  const origin = { x: projection.x(longitude), y: projection.y(event.latitude) };
  const japan = { x: projection.x(JAPAN[0]), y: projection.y(JAPAN[1]) };
  const isCrossAbove = origin.y < japan.y && Math.abs(origin.x - japan.x) < 110;

  const isVolcanic = isEruption(event.issueType);
  const style = isVolcanic ? ERUPTION : QUAKE;
  const headline = isVolcanic ? map.eruption : event.magnitude === null ? map.unknown : `M${event.magnitude.toFixed(1)}`;
  const large = fitName(headline, PANEL_INNER - 36, 104, 46);
  const name = fitName(event.hypocenterName ? texts.place(event.hypocenterName) : map.unknownOrigin, PANEL_INNER);
  const tsunami = fitName((texts.quake.tsunami[event.tsunamiStatus ?? ""] ?? texts.quake.unknownTsunami).short, PANEL_INNER, 34, 27);

  return composeImage({
    map:
      `<path d="${drawPath(projection, WORLD, true)}" fill="${LAND}" fill-rule="evenodd"/>` +
      `<circle cx="${japan.x}" cy="${japan.y}" r="11" fill="${JAPAN_COLOR}" stroke="#ffffff" stroke-width="3"/>` +
      text(japan.x, japan.y + (isCrossAbove ? 46 : -24), 32, map.japan, { bold: true, middle: true }) +
      drawOrigin(origin),
    panel: [
      `<rect x="32" y="32" width="${PANEL_INNER}" height="214" rx="18" fill="${style.fill}"/>`,
      text(PANEL / 2, 84, 32, isVolcanic ? map.overseasEruption : map.overseasQuake, { fill: style.text, bold: true, middle: true }),
      ...large.lines.map((line, index) =>
        text(PANEL / 2, (large.lines.length > 1 ? 148 : 158 + large.size * 0.36) + index * 54, large.size, line, {
          fill: style.text,
          bold: true,
          middle: true
        })
      ),
      text(32, 302, 26, isVolcanic ? map.place : map.origin, { fill: MUTED }),
      ...name.lines.map((line, index) =>
        text(32, (name.lines.length > 1 ? 338 : 350) + index * 36, name.size, line, { bold: true })
      ),
      text(32, 426, 26, map.tsunamiInJapan, { fill: MUTED }),
      ...tsunami.lines.map((line, index) =>
        text(32, (tsunami.lines.length > 1 ? 460 : 470) + index * 34, tsunami.size, line, { bold: true })
      ),
      text(32, 546, 26, map.time, { fill: MUTED }),
      text(32, 588, 33, map.moment(event.occurredAt), { bold: true }),
      text(32, 646, 20, map.credit, { fill: MUTED })
    ].join(""),
    legend: {
      items: [
        { label: map.japan, fill: JAPAN_COLOR, text: "#111111", isCurrent: false },
        { label: isVolcanic ? map.eruptionMark : map.originMark, fill: "#e03131", text: "#ffffff", isCurrent: false }
      ]
    }
  });
}
