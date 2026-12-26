import type { Language, QuakeEvent } from "../types/quake.js";
import {
  MUTED,
  PANEL,
  PANEL_INNER,
  composeImage,
  createProjection,
  drawLand,
  fitName,
  text
} from "./map-canvas.js";
import { PREFECTURE_AREAS } from "./prefecture-areas.js";
import { getTexts } from "./texts/index.js";

const MARGIN = 75;
const MIN_SPAN = 3.6;
/** Unlike any warning or intensity, because nothing is confirmed yet. */
const REPORTED = { fill: "#20c997", text: "#111111" };

/** Shows where users reported shaking, before any official information. */
export function buildShakingMapSvg({ feltAreas, occurredAt }: QuakeEvent, language: Language): string | null {
  const areas = feltAreas.flatMap((prefecture) => PREFECTURE_AREAS.get(prefecture) ?? []);
  if (areas.length === 0) {
    return null;
  }

  const { map, place, shaking } = getTexts(language);
  const names = new Set(areas.map(({ name }) => name));
  const projection = createProjection(areas.map(({ label }) => label), MARGIN, MIN_SPAN);
  const title = fitName(map.shakingTitle, PANEL_INNER - 36, 44, 34);
  const [first = "", ...rest] = feltAreas;
  const strongest = fitName(place(first), PANEL_INNER, 44, 30);

  return composeImage({
    map: drawLand(projection, (area) => (names.has(area) ? REPORTED.fill : undefined)),
    panel: [
      `<rect x="32" y="32" width="${PANEL_INNER}" height="214" rx="18" fill="${REPORTED.fill}"/>`,
      text(PANEL / 2, 88, 36, map.unconfirmed, { fill: REPORTED.text, bold: true, middle: true }),
      ...title.lines.map((line, index) =>
        text(PANEL / 2, (title.lines.length > 1 ? 156 : 178) + index * 48, title.size, line, {
          fill: REPORTED.text,
          bold: true,
          middle: true
        })
      ),
      text(32, 302, 26, map.mostReports, { fill: MUTED }),
      ...strongest.lines.map((line, index) => text(32, 354 + index * 40, strongest.size, line, { bold: true })),
      ...(rest.length > 0 ? [text(32, 404, 28, map.alsoReported(rest.length), { fill: MUTED })] : []),
      text(32, 470, 26, map.detected, { fill: MUTED }),
      text(32, 514, 33, map.moment(occurredAt), { bold: true }),
      ...map.waiting.map((line, index) => text(32, 584 + index * 32, 24, line, { fill: MUTED }))
    ].join(""),
    legend: { items: [{ label: shaking.areas, ...REPORTED, isCurrent: false }] }
  });
}
