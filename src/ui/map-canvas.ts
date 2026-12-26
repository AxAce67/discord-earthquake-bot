import { renderAsync } from "@resvg/resvg-js";
import { SEISMIC_AREAS } from "../domain/seismic-areas.js";
import { findPackageRoot } from "../utils/package-root.js";

export const WIDTH = 1200;
export const HEIGHT = 675;
export const PANEL = 400;
export const PANEL_INNER = PANEL - 64;
export const MAP_WIDTH = WIDTH - PANEL;
const LEGEND_HEIGHT = 72;
export const MAP_HEIGHT = HEIGHT - LEGEND_HEIGHT;

const SEA = "#18202c";
export const LAND = "#3a4353";
const BORDER = "#18202c";
const PANEL_COLOR = "#0f141c";
export const MUTED = "#9aa5b5";

const FONT = {
  loadSystemFonts: false,
  defaultFontFamily: "Noto Sans JP",
  fontFiles: ["Regular", "Bold"].map((weight) => `${findPackageRoot()}/assets/fonts/NotoSansJP-${weight}.otf`)
};

export type Point = readonly [longitude: number, latitude: number];

export interface Projection {
  x(longitude: number): number;
  y(latitude: number): number;
}

export interface LegendItem {
  label: string;
  fill: string;
  text: string;
  isCurrent: boolean;
}

const mercator = (latitude: number): number =>
  (Math.log(Math.tan(Math.PI / 4 + (latitude * Math.PI) / 360)) * 180) / Math.PI;

const escapeXml = (value: string): string =>
  value.replace(/[<>&"]/g, (character) => `&#${character.charCodeAt(0)};`);

export function text(
  x: number,
  y: number,
  size: number,
  value: string,
  { fill = "#ffffff", bold = false, middle = false }: { fill?: string; bold?: boolean; middle?: boolean } = {}
): string {
  return `<text x="${x}" y="${y}" font-size="${size}" font-weight="${bold ? 700 : 400}" fill="${fill}"${middle ? ' text-anchor="middle"' : ""}>${escapeXml(value)}</text>`;
}

export const measure = (value: string): number =>
  [...value].reduce((width, character) => width + (character.charCodeAt(0) > 0xff ? 1 : 0.58), 0);

/** Splits a name over two lines when one would be too small to read. */
export function fitName(name: string, width: number, largest = 38, smallest = 27): { size: number; lines: string[] } {
  const size = Math.min(largest, width / measure(name));
  if (size >= smallest) {
    return { size, lines: [name] };
  }
  // Between words, else after a comma, else anywhere but before a small kana.
  const words = name.includes(" ") ? name.split(" ") : name.includes("、") ? name.split(/(?<=、)/) : name.split(/(?![ァィゥェォッャュョー）])/);
  const separator = name.includes(" ") ? " " : "";
  const splits = words.slice(1).map((_, index) => [
    words.slice(0, index + 1).join(separator),
    words.slice(index + 1).join(separator)
  ]);
  const widest = (lines: string[]): number => Math.max(...lines.map(measure));
  const lines = splits.reduce((best, split) => (widest(split) < widest(best) ? split : best), splits[0] ?? [name]);
  return { size: Math.min(smallest + 2, width / widest(lines)), lines };
}

/** Fits all points into the part of the image right of the panel and above the legend. */
export function createProjection(points: readonly Point[], margin: number, minSpan: number): Projection {
  const xs = points.map(([longitude]) => longitude);
  const ys = points.map(([, latitude]) => mercator(latitude));
  const [left, right, bottom, top] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const scale = Math.min(
    (MAP_WIDTH - 2 * margin) / Math.max(right - left, minSpan),
    (MAP_HEIGHT - 2 * margin) / Math.max(top - bottom, minSpan)
  );
  return {
    x: (longitude) => PANEL + MAP_WIDTH / 2 + (longitude - (left + right) / 2) * scale,
    y: (latitude) => MAP_HEIGHT / 2 - (mercator(latitude) - (bottom + top) / 2) * scale
  };
}

/** Path data for flat coordinate lists, skipping those entirely outside the image. */
export function drawPath({ x, y }: Projection, shapes: readonly number[][], isClosed: boolean): string {
  return shapes
    .map((shape) => {
      const points: string[] = [];
      let [isRight, isLeft, isBelow, isAbove] = [true, true, true, true];
      for (let index = 0; index < shape.length; index += 2) {
        const px = x(shape[index] as number);
        const py = y(shape[index + 1] as number);
        isRight &&= px > WIDTH;
        isLeft &&= px < PANEL;
        isBelow &&= py > HEIGHT;
        isAbove &&= py < 0;
        points.push(`${px.toFixed(1)} ${py.toFixed(1)}`);
      }
      return isRight || isLeft || isBelow || isAbove ? "" : `M${points.join("L")}${isClosed ? "Z" : ""}`;
    })
    .join("");
}

export function drawLand(projection: Projection, getFill: (areaName: string) => string | undefined = () => undefined): string {
  return SEISMIC_AREAS.map(({ name, rings }) => {
    const path = drawPath(projection, rings, true);
    return (
      path &&
      `<path d="${path}" fill="${getFill(name) ?? LAND}" fill-rule="evenodd" stroke="${BORDER}" stroke-width="1.5"/>`
    );
  }).join("");
}

function drawLegend(title: string | undefined, items: readonly LegendItem[]): string {
  const start = PANEL + 20 + (title ? measure(title) * 25 + 16 : 0);
  const gap = 6;
  const width = (WIDTH - 20 - start + gap) / items.length - gap;
  const chips = items.map(({ label, fill, text: color, isCurrent }, index) => {
    const x = start + index * (width + gap);
    const size = Math.min(27, (width - 10) / measure(label));
    return (
      `<rect x="${x}" y="${MAP_HEIGHT + 12}" width="${width}" height="48" rx="8" fill="${fill}"` +
      `${isCurrent ? ' stroke="#ffffff" stroke-width="3.5"' : ""}/>` +
      text(x + width / 2, MAP_HEIGHT + 36 + size * 0.36, size, label, { fill: color, bold: true, middle: true })
    );
  });
  return (
    `<rect x="${PANEL}" y="${MAP_HEIGHT}" width="${MAP_WIDTH}" height="${LEGEND_HEIGHT}" fill="${PANEL_COLOR}"/>` +
    (title ? text(PANEL + 20, MAP_HEIGHT + 45, 25, title, { fill: MUTED }) : "") +
    chips.join("")
  );
}

export function composeImage(parts: {
  map: string;
  panel: string;
  legend: { title?: string; items: readonly LegendItem[] };
  banner?: string | undefined;
}): string {
  const banner = parts.banner
    ? `<rect x="${PANEL}" width="${MAP_WIDTH}" height="62" fill="#e03131"/>` +
      text(PANEL + MAP_WIDTH / 2, 42, 29, parts.banner, { bold: true, middle: true })
    : "";
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" font-family="Noto Sans JP">` +
    `<rect width="${WIDTH}" height="${HEIGHT}" fill="${SEA}"/>${parts.map}` +
    drawLegend(parts.legend.title, parts.legend.items) +
    `<rect width="${PANEL}" height="${HEIGHT}" fill="${PANEL_COLOR}"/>${parts.panel}${banner}</svg>`
  );
}

export async function renderPng(svg: string): Promise<Buffer> {
  return (await renderAsync(svg, { font: FONT })).asPng();
}

/** The cross that marks a hypocenter. */
export function drawOrigin({ x, y }: { x: number; y: number }): string {
  const path = `M${x - 17} ${y - 17}L${x + 17} ${y + 17}M${x + 17} ${y - 17}L${x - 17} ${y + 17}`;
  return [
    ["#ffffff", 15],
    ["#e03131", 8]
  ]
    .map(([color, width]) => `<path d="${path}" stroke="${color}" stroke-width="${width}" stroke-linecap="round"/>`)
    .join("");
}
