import { createHash } from "node:crypto";
import { isAreaInRegions } from "../domain/prefectures.js";
import { getIntensityIn, hasActiveWarning, isOverseas } from "../domain/quake-event.js";
import { getGradeRank, getHighestGrade } from "../domain/tsunami.js";
import type { AlertState, GuildQuakeSettings, Language, QuakeEvent } from "../types/quake.js";
import type { TsunamiEvent } from "../types/tsunami.js";
import type { NoticeMessage } from "../ui/format.js";
import { addLocalLine, describeLocalQuake, describeLocalTsunami } from "../ui/local-line.js";
import { buildQuakeMessage, formatQuakeTitle } from "../ui/quake-message.js";
import { canDrawQuakeMap } from "../ui/quake-map.js";
import { getTexts } from "../ui/texts/index.js";
import { buildTsunamiMessage } from "../ui/tsunami-message.js";

export interface Alert {
  state: AlertState;
  message: string;
}

export type DrawMap = (language: Language) => Promise<Buffer | null>;

export type ViewSettings = Pick<GuildQuakeSettings, "language" | "regions">;

export interface NoticeView {
  message: NoticeMessage;
  fingerprint: string;
}

/** A message that is posted once per guild and then kept up to date. */
export interface Notice {
  id: string;
  imageUrl: string | null;
  sourceUrl: string | null;
  isUrgent: boolean;
  /** False once there is nothing left to tell guilds that never received it. */
  canStart: boolean;
  view(settings: ViewSettings, map?: Buffer | null): NoticeView;
  /** Null when this kind of notice has no map. A failed drawing resolves to null. */
  drawMap: DrawMap | null;
  isWanted(settings: GuildQuakeSettings): boolean;
  /** Edits do not ping anyone, so important changes also need a reply. */
  nextAlert(current: AlertState, settings: GuildQuakeSettings): Alert | null;
  settledState(current: AlertState, settings: GuildQuakeSettings): AlertState;
  /** Text for pinging the configured role, or null while the event is too weak for it. */
  mentionText(settings: GuildQuakeSettings): string | null;
}

/** Ignores the timestamp, which changes on every update. */
function fingerprint({ content, embeds: [embed] }: NoticeMessage, map: Buffer | null): string {
  const { timestamp: _timestamp, ...visible } = embed.toJSON();
  return createHash("sha256").update(JSON.stringify([content, visible])).update(map ?? "").digest("hex");
}

function createView(build: (settings: ViewSettings, hasMap: boolean) => NoticeMessage): Notice["view"] {
  const views = new Map<string, NoticeView>();
  return (settings, map = null) => {
    const key = `${settings.language}:${map !== null}:${settings.regions.join()}`;
    let view = views.get(key);
    if (!view) {
      const message = build(settings, map !== null);
      view = { message, fingerprint: fingerprint(message, map) };
      views.set(key, view);
    }
    return view;
  };
}

/** Draws at most once per language, however many servers use it. */
function createDrawing(render: DrawMap): DrawMap {
  const maps = new Map<Language, Promise<Buffer | null>>();
  return (language) => {
    let map = maps.get(language);
    if (!map) {
      map = render(language);
      maps.set(language, map);
    }
    return map;
  };
}

export function createQuakeNotice(event: QuakeEvent, render: DrawMap): Notice {
  const isWarned = hasActiveWarning(event);

  return {
    id: event.id,
    imageUrl: event.imageUrl,
    sourceUrl: event.sourceUrl,
    isUrgent: event.status === "warning",
    canStart: event.status !== "withdrawn" && event.status !== "cancelled",
    view: createView(({ language, regions }, hasMap) =>
      addLocalLine(buildQuakeMessage(event, language, hasMap), describeLocalQuake(event, language, regions))
    ),
    drawMap: canDrawQuakeMap(event) ? createDrawing(render) : null,
    // Shaking is reported before any intensity is known, so the threshold cannot apply to it.
    isWanted: ({ notifyShaking, notifyOverseas, regions, thresholdIntensity }) => {
      if (event.status === "suspected") {
        return notifyShaking && (regions.length === 0 || event.feltAreas.some((area) => regions.includes(area)));
      }
      if (isOverseas(event.issueType) && !notifyOverseas) {
        return false;
      }
      const intensity = getIntensityIn(event, regions);
      return intensity >= thresholdIntensity && (regions.length === 0 || intensity > 0);
    },
    nextAlert: (current, { language }) => {
      const texts = getTexts(language);
      if (isWarned && current === "none") {
        return { state: "warning", message: texts.warning.alert };
      }
      return event.eew?.cancelled && current === "warning"
        ? { state: "cancelled", message: texts.warningCancelled.alert }
        : null;
    },
    settledState: (current) => (isWarned ? "warning" : current),
    mentionText: ({ regions, mentionThreshold, language }) => {
      if (getIntensityIn(event, regions) < mentionThreshold) {
        return null;
      }
      const texts = getTexts(language);
      return event.status === "warning" ? texts.warning.alert : `**${formatQuakeTitle(texts, event)}**`;
    }
  };
}

export function createTsunamiNotice(tsunami: TsunamiEvent, render: DrawMap): Notice {
  const areasFor = ({ regions }: GuildQuakeSettings) =>
    tsunami.areas.filter(({ name }) => isAreaInRegions(name, regions));
  const settledState = (settings: GuildQuakeSettings): AlertState => {
    const highest = getHighestGrade(areasFor(settings));
    return tsunami.cancelled ? "cancelled" : highest === "unknown" ? "none" : highest;
  };
  const describeRaise = (settings: GuildQuakeSettings): string => {
    const highest = getHighestGrade(areasFor(settings));
    const { raised, grades, advice } = getTexts(settings.language).tsunami;
    return raised(grades[highest], advice[highest]);
  };

  return {
    id: tsunami.id,
    imageUrl: null,
    sourceUrl: null,
    isUrgent: !tsunami.cancelled,
    canStart: !tsunami.cancelled,
    view: createView(({ language, regions }, hasMap) =>
      addLocalLine(buildTsunamiMessage(tsunami, language, hasMap), describeLocalTsunami(tsunami, language, regions))
    ),
    drawMap: tsunami.cancelled ? null : createDrawing(render),
    isWanted: (settings) => settings.notifyTsunami && areasFor(settings).length > 0,
    nextAlert: (current, settings) => {
      if (tsunami.cancelled) {
        return current === "cancelled"
          ? null
          : { state: "cancelled", message: getTexts(settings.language).tsunami.lifted.alert };
      }
      const currentRank = current === "none" || current === "cancelled" ? 0 : getGradeRank(current);
      return getGradeRank(getHighestGrade(areasFor(settings))) > currentRank
        ? { state: settledState(settings), message: describeRaise(settings) }
        : null;
    },
    settledState: (_current, settings) => settledState(settings),
    mentionText: (settings) => {
      const isSerious = getGradeRank(getHighestGrade(areasFor(settings))) >= getGradeRank("warning");
      return isSerious && !tsunami.cancelled ? describeRaise(settings) : null;
    }
  };
}
