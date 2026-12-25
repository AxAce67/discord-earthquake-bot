import { createHash } from "node:crypto";
import type { EmbedBuilder } from "discord.js";
import { isAreaInRegions } from "../domain/prefectures.js";
import { getIntensityIn, hasActiveWarning } from "../domain/quake-event.js";
import { getGradeRank, getHighestGrade } from "../domain/tsunami.js";
import type { AlertState, GuildQuakeSettings, NotificationRecord, QuakeEvent } from "../types/quake.js";
import type { TsunamiEvent } from "../types/tsunami.js";
import { buildQuakeEmbed } from "../ui/quake-embed.js";
import { TSUNAMI_ADVICE, TSUNAMI_LABELS, buildTsunamiEmbed } from "../ui/tsunami-embed.js";

export interface Alert {
  state: AlertState;
  message: string;
}

/** A message that is posted once per guild and then kept up to date. */
export interface Notice {
  id: string;
  imageUrl: string | null;
  sourceUrl: string | null;
  isUrgent: boolean;
  /** False once there is nothing left to tell guilds that never received it. */
  canStart: boolean;
  fingerprint: string;
  isWanted(settings: GuildQuakeSettings): boolean;
  render(existing: NotificationRecord | null): EmbedBuilder;
  /** Edits do not ping anyone, so important changes also need a reply. */
  nextAlert(current: AlertState, settings: GuildQuakeSettings): Alert | null;
  settledState(current: AlertState, settings: GuildQuakeSettings): AlertState;
}

/** Ignores the timestamp, which changes on every update. */
function fingerprint(embed: EmbedBuilder): string {
  const { timestamp: _timestamp, ...content } = embed.toJSON();
  return createHash("sha256").update(JSON.stringify(content)).digest("hex");
}

function describeUpdate(event: QuakeEvent, existing: NotificationRecord | null): string {
  if (!existing) {
    return "初報";
  }
  if (event.imageUrl && existing.imageUrl !== event.imageUrl) {
    return "画像追加";
  }
  if (event.issueType === "Destination" || event.issueType === "ScaleAndDestination") {
    return "震源更新";
  }
  return event.status === "final" ? "詳細更新" : "情報更新";
}

export function createQuakeNotice(event: QuakeEvent): Notice {
  const isWarned = hasActiveWarning(event);

  return {
    id: event.id,
    imageUrl: event.imageUrl,
    sourceUrl: event.sourceUrl,
    isUrgent: event.status === "warning",
    canStart: event.status !== "withdrawn" && event.status !== "cancelled",
    fingerprint: fingerprint(buildQuakeEmbed(event, "-")),
    // Shaking is reported before any intensity is known, so the threshold cannot apply to it.
    isWanted: ({ notifyShaking, regions, thresholdIntensity }) => {
      if (event.status === "suspected") {
        return notifyShaking && (regions.length === 0 || event.feltAreas.some((area) => regions.includes(area)));
      }
      const intensity = getIntensityIn(event, regions);
      return intensity >= thresholdIntensity && (regions.length === 0 || intensity > 0);
    },
    render: (existing) => buildQuakeEmbed(event, describeUpdate(event, existing)),
    nextAlert: (current) => {
      if (isWarned && current === "none") {
        return {
          state: "warning",
          message: "⚠️ **緊急地震速報（警報）が発表されました。強い揺れに警戒してください。**"
        };
      }
      return event.eew?.cancelled && current === "warning"
        ? { state: "cancelled", message: "緊急地震速報（警報）は取り消されました。" }
        : null;
    },
    settledState: (current) => (isWarned ? "warning" : current)
  };
}

export function createTsunamiNotice(tsunami: TsunamiEvent): Notice {
  const areasFor = ({ regions }: GuildQuakeSettings) =>
    tsunami.areas.filter(({ name }) => isAreaInRegions(name, regions));
  const settledState = (settings: GuildQuakeSettings): AlertState => {
    const highest = getHighestGrade(areasFor(settings));
    return tsunami.cancelled ? "cancelled" : highest === "unknown" ? "none" : highest;
  };

  return {
    id: tsunami.id,
    imageUrl: null,
    sourceUrl: null,
    isUrgent: !tsunami.cancelled,
    canStart: !tsunami.cancelled,
    fingerprint: fingerprint(buildTsunamiEmbed(tsunami)),
    isWanted: (settings) => settings.notifyTsunami && areasFor(settings).length > 0,
    render: () => buildTsunamiEmbed(tsunami),
    nextAlert: (current, settings) => {
      if (tsunami.cancelled) {
        return current === "cancelled"
          ? null
          : { state: "cancelled", message: "津波の警報・注意報は解除されました。" };
      }
      const highest = getHighestGrade(areasFor(settings));
      const currentRank = current === "none" || current === "cancelled" ? 0 : getGradeRank(current);
      return getGradeRank(highest) > currentRank
        ? {
            state: settledState(settings),
            message: `⚠️ **${TSUNAMI_LABELS[highest]}が発表されました。${TSUNAMI_ADVICE[highest]}**`
          }
        : null;
    },
    settledState: (_current, settings) => settledState(settings)
  };
}
