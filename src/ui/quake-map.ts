import { renderAsync } from "@resvg/resvg-js";
import { isPreliminary } from "../domain/quake-event.js";
import { SEISMIC_AREAS, type SeismicArea } from "../domain/seismic-areas.js";
import { PREFECTURES } from "../domain/prefectures.js";
import type { Language, QuakeEvent } from "../types/quake.js";
import { findPackageRoot } from "../utils/package-root.js";
import { getTexts, type Texts } from "./texts/index.js";

const WIDTH = 1200;
const HEIGHT = 675;
const PANEL = 400;
const MAP_WIDTH = WIDTH - PANEL;
const MARGIN = 70;
const BADGE_RADIUS = 21;
const MIN_SPAN = 2.4;
const MAX_SPAN = 17;
/** In degrees from the main area of a prefecture. The Izu Islands start close to Tokyo. */
const getIslandDistance = (prefecture: string): number => (prefecture === "東京" ? 0.9 : 1.6);
/** Weaker areas may fall outside the frame so that the strongest stay large. */
const FRAMED_STEPS = 3;

const SEA = "#18202c";
const LAND = "#3a4353";
const BORDER = "#18202c";
const MUTED = "#9aa5b5";

const FONT = {
  loadSystemFonts: false,
  defaultFontFamily: "Noto Sans JP",
  fontFiles: ["Regular", "Bold"].map((weight) => `${findPackageRoot()}/assets/fonts/NotoSansJP-${weight}.otf`)
};

/** Follows the JMA palette, with intensity 1 darkened to suit the dark map. */
const STYLES: Readonly<Record<number, { fill: string; text: string; badge: string }>> = {
  10: { fill: "#66799a", text: "#ffffff", badge: "1" },
  20: { fill: "#1a9be6", text: "#ffffff", badge: "2" },
  30: { fill: "#1450f5", text: "#ffffff", badge: "3" },
  40: { fill: "#fae696", text: "#111111", badge: "4" },
  45: { fill: "#ffe600", text: "#111111", badge: "5-" },
  46: { fill: "#ffe600", text: "#111111", badge: "5-" },
  50: { fill: "#ff9900", text: "#111111", badge: "5+" },
  55: { fill: "#ff2800", text: "#ffffff", badge: "6-" },
  60: { fill: "#a50021", text: "#ffffff", badge: "6+" },
  70: { fill: "#b40068", text: "#ffffff", badge: "7" }
};
const SCALES = Object.keys(STYLES).map(Number);

type Point = readonly [x: number, y: number];

const mercator = (latitude: number): number =>
  (Math.log(Math.tan(Math.PI / 4 + (latitude * Math.PI) / 360)) * 180) / Math.PI;

const escapeXml = (value: string): string =>
  value.replace(/[<>&"]/g, (character) => `&#${character.charCodeAt(0)};`);

function text(x: number, y: number, size: number, value: string, options: { fill?: string; bold?: boolean; middle?: boolean } = {}) {
  const { fill = "#ffffff", bold = false, middle = false } = options;
  return `<text x="${x}" y="${y}" font-size="${size}" font-weight="${bold ? 700 : 400}" fill="${fill}"${middle ? ' text-anchor="middle"' : ""}>${escapeXml(value)}</text>`;
}

const measure = (value: string): number =>
  [...value].reduce((width, character) => width + (character.charCodeAt(0) > 0xff ? 1 : 0.58), 0);

/** Splits a name over two lines when one would be too small to read. */
function fitName(name: string, width: number): { size: number; lines: string[] } {
  const size = Math.min(38, width / measure(name));
  if (size >= 27) {
    return { size, lines: [name] };
  }
  const words = name.includes(" ") ? name.split(" ") : [...name];
  const separator = name.includes(" ") ? " " : "";
  const splits = words.slice(1).map((_, index) => [
    words.slice(0, index + 1).join(separator),
    words.slice(index + 1).join(separator)
  ]);
  const widest = (lines: string[]): number => Math.max(...lines.map(measure));
  const lines = splits.reduce((best, split) => (widest(split) < widest(best) ? split : best), splits[0] ?? [name]);
  return { size: Math.min(29, width / widest(lines)), lines };
}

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

function createProjection(points: Point[]): { x(longitude: number): number; y(latitude: number): number } {
  const xs = points.map(([longitude]) => longitude);
  const ys = points.map(([, latitude]) => mercator(latitude));
  const [left, right, bottom, top] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const scale = Math.min(
    (MAP_WIDTH - 2 * MARGIN) / Math.max(right - left, MIN_SPAN),
    (HEIGHT - 2 * MARGIN) / Math.max(top - bottom, MIN_SPAN)
  );
  return {
    x: (longitude) => PANEL + MAP_WIDTH / 2 + (longitude - (left + right) / 2) * scale,
    y: (latitude) => HEIGHT / 2 - (mercator(latitude) - (bottom + top) / 2) * scale
  };
}

function drawMap(event: QuakeEvent): string | null {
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
  const { x, y } = createProjection(isOriginNear ? [...framed, origin] : framed);

  const scales = new Map(felt.map(({ area, scale }) => [area.name, scale]));
  const land = SEISMIC_AREAS.map(({ name, rings }) => {
    const path = rings
      .map((ring) => {
        const points: string[] = [];
        let [isRight, isLeft, isBelow, isAbove] = [true, true, true, true];
        for (let index = 0; index < ring.length; index += 2) {
          const px = x(ring[index] as number);
          const py = y(ring[index + 1] as number);
          isRight &&= px > WIDTH;
          isLeft &&= px < PANEL;
          isBelow &&= py > HEIGHT;
          isAbove &&= py < 0;
          points.push(`${px.toFixed(1)} ${py.toFixed(1)}`);
        }
        return isRight || isLeft || isBelow || isAbove ? "" : `M${points.join("L")}Z`;
      })
      .join("");
    const scale = scales.get(name);
    const fill = scale === undefined ? LAND : (STYLES[scale]?.fill ?? LAND);
    return path && `<path d="${path}" fill="${fill}" fill-rule="evenodd" stroke="${BORDER}" stroke-width="1.5"/>`;
  }).join("");

  const cross = origin && isOriginNear ? { x: x(origin[0]), y: y(origin[1]) } : null;
  const placed: { x: number; y: number }[] = cross ? [cross] : [];
  const badges = felt.map(({ area, scale, hasBadge }) => {
    const spot = { x: x(area.label[0]), y: y(area.label[1]) };
    const isVisible =
      spot.x > PANEL + BADGE_RADIUS && spot.x < WIDTH - BADGE_RADIUS && spot.y > BADGE_RADIUS && spot.y < HEIGHT - BADGE_RADIUS;
    // Stronger areas come first, so crowded weaker ones are the ones left out.
    if (!hasBadge || !isVisible || placed.some((other) => Math.hypot(other.x - spot.x, other.y - spot.y) < BADGE_RADIUS * 2.1)) {
      return "";
    }
    placed.push(spot);
    const style = STYLES[scale];
    return style
      ? `<circle cx="${spot.x.toFixed(1)}" cy="${spot.y.toFixed(1)}" r="${BADGE_RADIUS}" fill="${style.fill}" stroke="${style.text}" stroke-width="2.5"/>` +
          text(Math.round(spot.x), Math.round(spot.y) + 9, 25, style.badge, { fill: style.text, bold: true, middle: true })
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
  const inner = PANEL - 64;
  const style = STYLES[event.maxIntensity ?? 0] ?? { fill: LAND, text: "#ffffff" };
  const [digit, suffix] = map.scale(event.maxIntensity);
  const suffixWidth = suffix ? Math.min(measure(suffix) * 64, 190) : 0;
  const start = PANEL / 2 - (90 + suffixWidth) / 2;
  const name = fitName(event.hypocenterName === null ? map.unknownOrigin : texts.place(event.hypocenterName), inner);
  const unknown = event.status === "final" ? texts.unknown : map.unknown;
  const depth =
    event.depthKm === null ? unknown : event.depthKm === 0 ? texts.quake.shallow : `${Math.round(event.depthKm)}km`;
  const magnitude = event.magnitude === null ? unknown : `M${event.magnitude.toFixed(1)}`;
  const sized = (value: string): number => Math.min(42, 164 / measure(value));

  return [
    `<rect width="${PANEL}" height="${HEIGHT}" fill="#0f141c"/>`,
    `<rect x="32" y="32" width="${inner}" height="232" rx="18" fill="${style.fill}"/>`,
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
  const map = drawMap(event);
  if (!map) {
    return null;
  }
  const texts = getTexts(language);
  const banner = isTest
    ? `<rect x="${PANEL}" width="${MAP_WIDTH}" height="62" fill="#e03131"/>` +
      text(PANEL + MAP_WIDTH / 2, 42, 29, texts.map.testBanner, { bold: true, middle: true })
    : "";
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" font-family="Noto Sans JP">` +
    `<rect width="${WIDTH}" height="${HEIGHT}" fill="${SEA}"/>${map}${drawPanel(texts, event)}${banner}</svg>`
  );
}

export function canDrawQuakeMap(event: QuakeEvent): boolean {
  return !isPreliminary(event) && Object.keys(event.intensities).length > 0;
}

/** Returns null when the report has no intensities in Japan to draw. */
export async function renderQuakeMap(event: QuakeEvent, language: Language, isTest = false): Promise<Buffer | null> {
  const svg = buildQuakeMapSvg(event, language, isTest);
  return svg ? (await renderAsync(svg, { font: FONT })).asPng() : null;
}
