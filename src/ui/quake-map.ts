import { PREFECTURES } from "../domain/prefectures.js";
import { isPreliminary } from "../domain/quake-event.js";
import { SEISMIC_AREAS, type SeismicArea } from "../domain/seismic-areas.js";
import type { Language, QuakeEvent } from "../types/quake.js";
import {
  LAND,
  MAP_HEIGHT,
  MUTED,
  PANEL,
  PANEL_INNER,
  WIDTH,
  composeImage,
  createProjection,
  drawLand,
  fitName,
  measure,
  renderPng,
  text,
  type Point
} from "./map-canvas.js";
import { getTexts, type Texts } from "./texts/index.js";

const MARGIN = 65;
const BADGE_RADIUS = 21;
const MIN_SPAN = 2.4;
const MAX_SPAN = 17;
/** In degrees from the main area of a prefecture. The Izu Islands start close to Tokyo. */
const getIslandDistance = (prefecture: string): number => (prefecture === "東京" ? 0.9 : 1.6);
/** Weaker areas may fall outside the frame so that the strongest stay large. */
const FRAMED_STEPS = 3;

/** Follows the JMA palette, with intensity 1 darkened to suit the dark map. */
const STYLES: Readonly<Record<number, { fill: string; text: string }>> = {
  10: { fill: "#66799a", text: "#ffffff" },
  20: { fill: "#1a9be6", text: "#ffffff" },
  30: { fill: "#1450f5", text: "#ffffff" },
  40: { fill: "#fae696", text: "#111111" },
  45: { fill: "#ffe600", text: "#111111" },
  46: { fill: "#ffe600", text: "#111111" },
  50: { fill: "#ff9900", text: "#111111" },
  55: { fill: "#ff2800", text: "#ffffff" },
  60: { fill: "#a50021", text: "#ffffff" },
  70: { fill: "#b40068", text: "#ffffff" }
};
const SCALES = Object.keys(STYLES).map(Number);
const LEGEND_SCALES = SCALES.filter((scale) => scale !== 46);

interface FeltArea {
  area: SeismicArea;
  scale: number;
  /** False for areas that are only painted along with their prefecture. */
  hasBadge: boolean;
}

const getSize = ({ rings: [ring = []] }: SeismicArea): number => {
  let doubled = 0;
  for (let index = 0; index < ring.length; index += 2) {
    const next = (index + 2) % ring.length;
    doubled += (ring[index] ?? 0) * (ring[next + 1] ?? 0) - (ring[next] ?? 0) * (ring[index + 1] ?? 0);
  }
  return Math.abs(doubled) / 2;
};

/** The largest area of each prefecture, and the others without its remote islands. */
const PREFECTURE_AREAS = new Map(
  PREFECTURES.map((prefecture, index) => {
    const areas = SEISMIC_AREAS.filter((area) => area.prefecture === index + 1).sort((a, b) => getSize(b) - getSize(a));
    const center = areas[0]?.label ?? [0, 0];
    const isNear = ({ label }: SeismicArea) => Math.hypot(label[0] - center[0], label[1] - center[1]) < getIslandDistance(prefecture);
    return [prefecture, prefecture === "北海道" ? areas : areas.filter(isNear)] as const;
  })
);

function listFeltAreas(event: QuakeEvent): FeltArea[] {
  const isDetailed = Object.keys(event.areaIntensities).length > 0;
  const felt = isDetailed
    ? SEISMIC_AREAS.map((area) => ({ area, scale: event.areaIntensities[area.name] ?? 0, hasBadge: true }))
    : Object.entries(event.intensities).flatMap(([prefecture, scale]) =>
        (PREFECTURE_AREAS.get(prefecture) ?? []).map((area, index) => ({ area, scale, hasBadge: index === 0 }))
      );
  return felt.filter(({ scale }) => STYLES[scale]).sort((a, b) => b.scale - a.scale);
}

function drawMap(texts: Texts, event: QuakeEvent): string | null {
  const felt = listFeltAreas(event);
  const strongest = felt[0];
  if (!strongest) {
    return null;
  }

  const lowestFramed = SCALES.indexOf(strongest.scale) - FRAMED_STEPS + 1;
  const framed = felt.filter(({ scale }) => SCALES.indexOf(scale) >= lowestFramed).map(({ area }) => area.label);
  const origin: Point | null =
    event.latitude !== null && event.longitude !== null ? [event.longitude, event.latitude] : null;
  const isOriginNear =
    origin !== null &&
    framed.every(
      ([longitude, latitude]) =>
        Math.abs(longitude - origin[0]) <= MAX_SPAN && Math.abs(latitude - origin[1]) <= MAX_SPAN
    );
  const projection = createProjection(isOriginNear ? [...framed, origin] : framed, MARGIN, MIN_SPAN);
  const { x, y } = projection;

  const scales = new Map(felt.map(({ area, scale }) => [area.name, scale]));
  const land = drawLand(projection, (name) => STYLES[scales.get(name) ?? 0]?.fill);

  const cross = origin && isOriginNear ? { x: x(origin[0]), y: y(origin[1]) } : null;
  const placed: { x: number; y: number }[] = cross ? [cross] : [];
  const badges = felt.map(({ area, scale, hasBadge }) => {
    const spot = { x: x(area.label[0]), y: y(area.label[1]) };
    const isVisible =
      spot.x > PANEL + BADGE_RADIUS && spot.x < WIDTH - BADGE_RADIUS && spot.y > BADGE_RADIUS && spot.y < MAP_HEIGHT - BADGE_RADIUS;
    // Stronger areas come first, so crowded weaker ones are the ones left out.
    if (!hasBadge || !isVisible || placed.some((other) => Math.hypot(other.x - spot.x, other.y - spot.y) < BADGE_RADIUS * 2.1)) {
      return "";
    }
    placed.push(spot);
    const style = STYLES[scale];
    const badge = texts.map.badge(scale);
    return style
      ? `<circle cx="${spot.x.toFixed(1)}" cy="${spot.y.toFixed(1)}" r="${BADGE_RADIUS}" fill="${style.fill}" stroke="${style.text}" stroke-width="2.5"/>` +
          text(Math.round(spot.x), Math.round(spot.y) + 8, badge.length > 1 ? 34 / measure(badge) : 25, badge, { fill: style.text, bold: true, middle: true })
      : "";
  });

  const mark = (width: number, color: string): string =>
    cross
      ? `<path d="M${cross.x - 17} ${cross.y - 17}L${cross.x + 17} ${cross.y + 17}M${cross.x + 17} ${cross.y - 17}L${cross.x - 17} ${cross.y + 17}" stroke="${color}" stroke-width="${width}" stroke-linecap="round"/>`
      : "";
  return land + badges.join("") + mark(15, "#ffffff") + mark(8, "#e03131");
}

function drawPanel(texts: Texts, event: QuakeEvent): string {
  const { map } = texts;
  const style = STYLES[event.maxIntensity ?? 0] ?? { fill: LAND, text: "#ffffff" };
  const [digit, suffix] = map.scale(event.maxIntensity);
  const suffixWidth = suffix ? Math.min(measure(suffix) * 64, 190) : 0;
  const start = PANEL / 2 - (90 + suffixWidth) / 2;
  const name = fitName(event.hypocenterName === null ? map.unknownOrigin : texts.place(event.hypocenterName), PANEL_INNER);
  const unknown = event.status === "final" ? texts.unknown : map.unknown;
  const depth =
    event.depthKm === null ? unknown : event.depthKm === 0 ? texts.quake.shallow : `${Math.round(event.depthKm)}km`;
  const magnitude = event.magnitude === null ? unknown : `M${event.magnitude.toFixed(1)}`;
  const sized = (value: string): number => Math.min(42, 164 / measure(value));

  return [
    `<rect x="32" y="32" width="${PANEL_INNER}" height="232" rx="18" fill="${style.fill}"/>`,
    text(PANEL / 2, 82, 29, map.maxIntensity, { fill: style.text, bold: true, middle: true }),
    text(start, 230, 156, digit, { fill: style.text, bold: true }),
    suffix ? text(start + 96, 230, suffixWidth / measure(suffix), suffix, { fill: style.text, bold: true }) : "",
    text(32, 314, 21, map.origin, { fill: MUTED }),
    ...name.lines.map((line, index) =>
      text(32, (name.lines.length > 1 ? 346 : 358) + index * 33, name.size, line, { bold: true })
    ),
    text(32, 422, 21, texts.quake.magnitude, { fill: MUTED }),
    text(32, 467, sized(magnitude), magnitude, { bold: true }),
    text(208, 422, 21, texts.quake.depth, { fill: MUTED }),
    text(208, 467, sized(depth), depth, { bold: true }),
    text(32, 521, 21, map.time, { fill: MUTED }),
    text(32, 559, 29, map.moment(event.occurredAt), { bold: true }),
    text(32, 641, 17, map.credit, { fill: MUTED })
  ].join("");
}

export function buildQuakeMapSvg(event: QuakeEvent, language: Language, isTest = false): string | null {
  const texts = getTexts(language);
  const map = drawMap(texts, event);
  if (!map) {
    return null;
  }
  const items = LEGEND_SCALES.map((scale) => ({
    label: texts.map.badge(scale),
    ...(STYLES[scale] ?? { fill: LAND, text: "#ffffff" }),
    isCurrent: scale === (event.maxIntensity === 46 ? 45 : event.maxIntensity)
  }));
  return composeImage({
    map,
    panel: drawPanel(texts, event),
    legend: { title: texts.map.legend, items },
    banner: isTest ? texts.map.testBanner : undefined
  });
}

export function canDrawQuakeMap(event: QuakeEvent): boolean {
  return !isPreliminary(event) && Object.keys(event.intensities).length > 0;
}

/** Returns null when the report has no intensities in Japan to draw. */
export async function renderQuakeMap(event: QuakeEvent, language: Language, isTest = false): Promise<Buffer | null> {
  const svg = buildQuakeMapSvg(event, language, isTest);
  return svg ? renderPng(svg) : null;
}
