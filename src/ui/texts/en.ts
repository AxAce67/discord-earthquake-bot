import type { RequiredPermission } from "../../services/channel-access.js";
import { OVERSEAS_NAMES } from "./overseas-names.js";
import { ENGLISH_PLACE_NAMES } from "./place-names.js";
import type { Texts } from "./ja.js";

const momentFormat = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
  timeZone: "Asia/Tokyo"
});

// Safety advice follows the wording of the JMA multilingual dictionary.
const EVACUATE =
  "Evacuate immediately from coastal regions and riverside areas to a safer place such as high ground or an evacuation building.";

const PERMISSIONS: Record<RequiredPermission, string> = {
  view: "View Channel",
  send: "Send Messages",
  embed: "Embed Links",
  history: "Read Message History"
};

const HEIGHTS: Readonly<Record<string, string>> = { 巨大: "Huge", 高い: "High" };

export const en: Texts = {
  gap: " | ",
  dot: " · ",
  entry: (label, value) => `**${label}**: ${value}`,
  // Some JMA names contain commas themselves.
  list: (items) => items.join(items.some((item) => item.includes(",")) ? "; " : ", "),
  place: (name) => ENGLISH_PLACE_NAMES[name] ?? OVERSEAS_NAMES[name] ?? name,
  moment: (timestamp, relative) => `${momentFormat.format(timestamp)} JST (${relative})`,
  label: (label, text) => `[${label}] ${text}`,
  unknown: "Unknown",
  officialNote: "Always check official sources such as JMA",
  updatesNote: "This message will be updated",
  sources: "Sources",
  sourceNames: {
    jma: "Japan Meteorological Agency",
    p2pquake: "P2PQuake",
    yahoo: "Yahoo! JAPAN Weather & Disaster"
  },

  scales: {
    10: "Intensity 1",
    20: "Intensity 2",
    30: "Intensity 3",
    40: "Intensity 4",
    45: "Intensity 5 Lower",
    46: "Intensity 5 Lower or above (estimated)",
    50: "Intensity 5 Upper",
    55: "Intensity 6 Lower",
    60: "Intensity 6 Upper",
    70: "Intensity 7"
  },
  unknownScale: "Unknown intensity",
  orBelow: (scale) => `${scale} or below`,

  quake: {
    title: (place, scale) => {
      const max = scale ? `Max ${scale.charAt(0).toLowerCase()}${scale.slice(1)}` : null;
      if (place) {
        return `Earthquake: ${place}${max ? ` | ${max}` : ""}`;
      }
      return max ? `Earthquake | ${max} | Origin under investigation` : "Earthquake";
    },
    overseas: (place, magnitude) => `Earthquake: ${place}${magnitude ? ` | ${magnitude}` : ""}`,
    eruption: (place) => `Large volcanic eruption: ${place}`,
    reports: {
      ScalePrompt: "Seismic Intensity Information",
      Destination: "Earthquake Information",
      ScaleAndDestination: "Information on hypocenter and seismic intensity",
      DetailScale: "Earthquake and Seismic Intensity Information",
      Foreign: "Overseas Earthquake Information",
      Eruption: "Overseas Eruption Information"
    },
    otherReport: "Earthquake Information",
    magnitude: "Magnitude",
    depth: "Depth",
    shallow: "Very shallow",
    depthValue: (km) => `About ${km} km`,
    intensities: "Intensity by prefecture (JMA scale)",
    tsunami: {
      None: { short: "No tsunami risk", full: "This earthquake poses no tsunami risk." },
      Checking: { short: "Tsunami risk being assessed", full: "The tsunami risk is being assessed." },
      NonEffective: {
        short: "No tsunami damage expected",
        full: "Slight sea-level changes may be observed in coastal regions, but no tsunami damage is expected."
      },
      Watch: {
        short: "Tsunami Advisory issued",
        full: "**A Tsunami Advisory was issued for this earthquake. Get out of the water and leave coastal regions immediately.**"
      },
      Warning: {
        short: "Tsunami warning or advisory issued",
        full: "**A tsunami warning or advisory was issued for this earthquake. Leave coastal regions and riverside areas.**"
      }
    },
    unknownTsunami: {
      short: "Check JMA for tsunami information",
      full: "No tsunami information yet. In coastal regions, check JMA announcements."
    },
    warningIssued: "An Earthquake Early Warning was issued.",
    warningCancelled: "The Earthquake Early Warning was cancelled."
  },

  map: {
    maxIntensity: "Max intensity",
    origin: "Hypocenter",
    time: "Time (JST)",
    unknown: "Pending",
    unknownOrigin: "Under investigation",
    moment: (timestamp) => momentFormat.format(timestamp),
    badge: (scale) => en.map.scale(scale).join("").replace("Lower", "-").replace("Upper", "+"),
    legend: "Intensity",
    warningTitle: "Earthquake Early Warning",
    unconfirmed: "Unconfirmed",
    shakingTitle: "Shaking detected",
    mostReports: "Most reports from",
    alsoReported: (count) => `and ${count} more ${count === 1 ? "prefecture" : "prefectures"}`,
    detected: "Detected (JST)",
    waiting: ["This may be a false alarm.", "Waiting for JMA."],
    japan: "Japan",
    place: "Place",
    overseasQuake: "Overseas quake",
    overseasEruption: "Overseas",
    eruption: "Large eruption",
    originMark: "×  Hypocenter",
    eruptionMark: "×  Eruption",
    tsunamiInJapan: "Tsunami in Japan",
    warningActions: ["Protect your head", "Get under a table"],
    estimatedTime: "Estimated time (JST)",
    serial: (serial) => `Report #${serial}`,
    height: "Highest expected wave",
    issued: "Issued (JST)",
    areaCount: (grade, count) => `${grade}: ${count}`,
    actions: {
      major: "Go to high ground",
      warning: "Go to high ground",
      watch: "Leave the coast",
      unknown: null
    },
    scale: (scale) => {
      const [, digit = "?", suffix = ""] = /^Intensity (\d) ?(.*)$/.exec(en.scales[scale ?? 0] ?? "") ?? [];
      return [digit, suffix.replace(" or above (estimated)", "")];
    },
    credit: "Made from JMA announcements",
    testBanner: "TEST: not a real earthquake"
  },

  shaking: {
    author: "Shaking detected (unconfirmed)",
    title: "An earthquake may have occurred",
    description:
      "Based on automatic analysis of user reports, so it may be a false alarm. This message will be updated when JMA publishes information.",
    areas: "Areas with many reports",
    preview: (areas) => `[Unconfirmed] Shaking detected: ${areas}`
  },
  withdrawn: {
    author: "Shaking detected (not confirmed)",
    title: "No earthquake was announced",
    description: "No matching JMA report was found. The detection may have been a false alarm.",
    preview: "[Not confirmed] The earlier shaking detection may have been a false alarm"
  },
  warning: {
    author: (serial) => `Earthquake Early Warning${serial ? ` #${serial}` : ""}`,
    title: "Watch out for strong tremors",
    local: (places) => `Includes ${places}`,
    advice: "Protect your head and shelter under a table. Do not rush outside.",
    estimated: (moment) => `Estimated time of the earthquake: ${moment}`,
    areas: "Areas where strong tremors are expected",
    hypocenter: "Estimated hypocenter",
    preview: (place) =>
      `⚠️ [Earthquake Early Warning] Watch out for strong tremors${place ? ` | Earthquake: ${place}` : ""}`,
    alert: "⚠️ **An Earthquake Early Warning has been issued. Watch out for strong tremors.**"
  },
  warningCancelled: {
    author: "Earthquake Early Warning (cancelled)",
    title: "The Earthquake Early Warning was cancelled",
    description: "JMA has cancelled the earlier Earthquake Early Warning.",
    preview: "[Cancelled] The Earthquake Early Warning was cancelled",
    alert: "The Earthquake Early Warning was cancelled."
  },

  tsunami: {
    author: "Tsunami Information",
    grades: {
      major: "Major Tsunami Warning",
      warning: "Tsunami Warning",
      watch: "Tsunami Advisory",
      unknown: "Tsunami Forecast"
    },
    advice: {
      major: EVACUATE,
      warning: EVACUATE,
      watch: "Get out of the water and leave coastal regions immediately.",
      unknown: "Watch for further information."
    },
    title: (grade) => `${grade} in effect`,
    local: (places, grade) => `${places}: ${grade}`,
    issued: (moment) => `Issued ${moment}. Heights and arrival times are estimates.`,
    areaCount: (grade, count) => `${grade} (${count} ${count === 1 ? "area" : "areas"})`,
    others: (count) => ` and ${count} more ${count === 1 ? "area" : "areas"}`,
    earliest: (arrival) => `Earliest: ${arrival}`,
    estimates: "Heights and times are estimates",
    height: (value) => {
      const text = value.normalize("NFKC");
      const match = /^([\d.]+)m(超|未満)?$/.exec(text);
      if (!match) {
        return HEIGHTS[text] ?? text;
      }
      const prefix = match[2] === "超" ? "Over " : match[2] === "未満" ? "Less than " : "";
      return `${prefix}${match[1]} m`;
    },
    arrival: ({ time, condition }) => {
      switch (condition) {
        case "immediate":
          return "Predicted to arrive imminently";
        case "arriving":
          return "Arrival expected now";
        case "observed":
          return "First wave observed";
        default:
          return time === null ? null : `${momentFormat.format(time)} JST`;
      }
    },
    raised: (grade, advice) => `⚠️ **${grade} issued. ${advice}**`,
    lifted: {
      title: "Tsunami warnings and advisories have been lifted",
      description: (moment) => `Lifted ${moment}\nSea-level changes may continue. Take care when entering the sea.`,
      preview: "[Lifted] Tsunami warnings and advisories have been lifted",
      alert: "Tsunami warnings and advisories have been lifted."
    }
  },

  test: {
    author: "Test alert",
    title: (title) => `[TEST] ${title}`,
    place: "Fictional place",
    preview: "[TEST] This is a test alert, not a real earthquake."
  },

  settings: {
    title: "Earthquake alert settings",
    chooseChannel: "First, choose the channel for alerts.",
    active: (channel) => `Sending alerts to ${channel}.`,
    paused: (channel) => `Alerts are off (channel: ${channel}).`,
    broken: "Alerts cannot be delivered",
    mentionBroken: "Mentions cannot be delivered",
    on: "On",
    off: "Off",
    threshold: "Minimum intensity",
    allQuakes: "All earthquakes",
    onlySeven: "Intensity 7 only",
    orAbove: (scale) => `${scale} or above`,
    notifyOption: (threshold) => threshold,
    shaking: "Shaking",
    tsunami: "Tsunami",
    overseas: "Overseas quakes",
    overseasNote: "Only with all earthquakes in all of Japan",
    regions: "Regions",
    allRegions: "All of Japan",
    regionNote: "The minimum intensity applies to these regions.",
    regionPlaceholder: (first, last) => `Filter by region (${first} to ${last})`,
    channelPlaceholder: "Choose the channel for alerts",
    footer:
      "Shaking alerts are unconfirmed, arrive before JMA reports and ignore the minimum intensity. Early warnings count as intensity 5 Lower or above.",
    test: "Send test",
    start: "Start alerts",
    stop: "Stop alerts",
    more: "More settings",
    back: "Back",
    mention: "Mention",
    noMention: "None",
    mentionSummary: (role, threshold) => `${role} (${threshold})`,
    mentionPlaceholder: "Choose a role to mention (clear for none)",
    mentionOption: (threshold) => `Mention at: ${threshold}`,
    mentionNote:
      "Pings the chosen role for strong earthquakes. Early warnings count as intensity 5 Lower or above. Tsunami Warnings and Major Tsunami Warnings are always mentioned, whatever the intensity setting.",
    language: "Language"
  },

  permissions: PERMISSIONS,
  describeChannelProblem: (problem) => {
    const channel = `<#${problem.channelId}>`;
    switch (problem.kind) {
      case "unreachable":
        return `Cannot access ${channel}. Check that the bot has the View Channel permission.`;
      case "type":
        return "Only text and announcement channels can receive alerts.";
      case "permissions":
        return `The bot needs these permissions in ${channel}: ${problem.missing.map((key) => PERMISSIONS[key]).join(", ")}`;
    }
  },
  describeMentionProblem: (problem, role) =>
    problem === "missing"
      ? "The role to mention no longer exists. Choose another one."
      : `${role} cannot be mentioned. Turn on "Allow anyone to @mention this role" in the role settings.`,

  replies: {
    guildOnly: "This command only works in servers the bot has joined.",
    needsManager: "You need the Manage Server permission to do this.",
    setUp: "Earthquake alerts will be sent to this channel.\nUse `/quake settings` to change the intensity, regions and more.",
    disabled: "Earthquake alerts are off. Use `/quake settings` to turn them on again.",
    testSent: (channel) => `Sent a test alert to ${channel}.`,
    chooseChannelFirst: "Choose the channel for alerts first.",
    noQuakes: "No earthquake information has been received yet.",
    recentQuakes: "Recent earthquakes",
    chooseQuake: "See another earthquake",
    quakeGone: "This earthquake is no longer stored. Please choose another one.",
    failed: "Something went wrong. Please try again later.",
    deliveryFailed: (guild, reason) =>
      `Earthquake or tsunami information could not be sent to "${guild}".\n${reason}\n\nAfter fixing this, open \`/quake settings\` in the server and use "Send test" to check.`
  },

  help: {
    title: "How to use PWave",
    description: "Posts one message per earthquake or tsunami and keeps updating it as new information arrives.",
    sections: [
      {
        name: "Getting started",
        lines: [
          "1. Run `/quake setup` in the channel for alerts",
          "2. Choose the intensity, regions, mentions and more in `/quake settings`",
          "3. Run `/quake test` to check delivery"
        ]
      },
      {
        name: "Commands",
        lines: [
          "`/quake latest` See recent earthquakes on a map",
          "`/quake status` Show the current settings",
          "`/quake settings` Change the settings (needs Manage Server)",
          "`/quake disable` Turn alerts off (needs Manage Server)"
        ]
      },
      {
        name: "What you receive",
        lines: [
          "**Shaking** Unconfirmed information from user reports. False alarms happen",
          "**Earthquake Early Warning** When strong tremors are expected",
          "**Earthquake report** JMA announcements: intensity, origin and tsunami risk",
          "**Tsunami** Warnings and advisories, from issue until lifted"
        ]
      },
      {
        name: "Please note",
        lines: [
          "This is an unofficial bot. Information may be delayed, wrong or missing. Always check official sources such as JMA before deciding what to do."
        ]
      }
    ]
  }
};
