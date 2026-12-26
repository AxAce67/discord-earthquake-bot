import type { ChannelProblem, MentionProblem, RequiredPermission } from "../../services/channel-access.js";
import type { TsunamiArrival, TsunamiGrade } from "../../types/tsunami.js";

const momentFormat = new Intl.DateTimeFormat("ja-JP", {
  month: "long",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
  timeZone: "Asia/Tokyo"
});
const arrivalFormat = new Intl.DateTimeFormat("ja-JP", {
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
  timeZone: "Asia/Tokyo"
});

const EVACUATE = "沿岸部や川沿いにいる人は、ただちに高台や避難ビルなど安全な場所へ避難してください。";

const PERMISSIONS: Record<RequiredPermission, string> = {
  view: "チャンネルを見る",
  send: "メッセージを送信",
  embed: "埋め込みリンク",
  history: "メッセージ履歴を読む"
};

export const ja = {
  gap: "　",
  dot: "・",
  entry: (label: string, value: string) => `**${label}**　${value}`,
  list: (items: readonly string[]) => items.join("、"),
  place: (name: string) => name,
  moment: (timestamp: number, relative: string) => `${momentFormat.format(timestamp)}ごろ（${relative}）`,
  label: (label: string, text: string) => `【${label}】${text}`,
  unknown: "不明",
  officialNote: "必ず気象庁などの公式情報も確認してください",
  updatesNote: "続報で更新します",
  sources: "情報源",
  sourceNames: { jma: "気象庁", p2pquake: "P2P地震情報", yahoo: "Yahoo!天気・災害" },

  scales: {
    10: "震度1",
    20: "震度2",
    30: "震度3",
    40: "震度4",
    45: "震度5弱",
    46: "震度5弱以上（推定）",
    50: "震度5強",
    55: "震度6弱",
    60: "震度6強",
    70: "震度7"
  } as Readonly<Record<number, string>>,
  unknownScale: "震度不明",
  orBelow: (scale: string) => `${scale}以下`,

  quake: {
    title: (place: string | null, scale: string | null) => {
      // Naming the place as the origin keeps it from reading as where the intensity was measured.
      if (place) {
        return `${place}で地震${scale ? `　最大${scale}` : ""}`;
      }
      return scale ? `最大${scale}の地震　震源は調査中` : "地震が発生";
    },
    overseas: (place: string, magnitude: string | null) => `${place}で地震${magnitude ? `　${magnitude}` : ""}`,
    eruption: (place: string) => `${place}で大規模な噴火`,
    reports: {
      ScalePrompt: "震度速報",
      Destination: "震源に関する情報",
      ScaleAndDestination: "震源・震度に関する情報",
      DetailScale: "震源・震度情報",
      Foreign: "海外の地震情報",
      Eruption: "海外の噴火情報"
    } as Readonly<Record<string, string>>,
    otherReport: "地震情報",
    magnitude: "規模",
    depth: "深さ",
    shallow: "ごく浅い",
    depthValue: (km: number) => `約${km}km`,
    intensities: "各地の震度",
    tsunami: {
      None: { short: "津波の心配なし", full: "この地震による津波の心配はありません。" },
      Checking: { short: "津波は調査中", full: "津波の有無を調査中です。" },
      NonEffective: {
        short: "津波被害の心配なし",
        full: "若干の海面変動があるかもしれませんが、被害の心配はありません。"
      },
      Watch: {
        short: "津波注意報あり",
        full: "**この地震で津波注意報が発表されました。海から上がり、海岸から離れてください。**"
      },
      Warning: {
        short: "津波の警報・注意報あり",
        full: "**この地震で津波の警報または注意報が発表されました。海岸や川沿いから離れてください。**"
      }
    } as Readonly<Record<string, { short: string; full: string }>>,
    unknownTsunami: {
      short: "津波は気象庁の発表を確認",
      full: "津波の情報はまだありません。沿岸部では気象庁の発表を確認してください。"
    },
    warningIssued: "緊急地震速報（警報）は発表されました。",
    warningCancelled: "緊急地震速報（警報）は取り消されました。"
  },

  map: {
    maxIntensity: "最大震度",
    origin: "震源",
    time: "発生",
    unknown: "調査中",
    unknownOrigin: "調査中",
    moment: (timestamp: number, isExact = false) => `${momentFormat.format(timestamp)}${isExact ? "" : "ごろ"}`,
    badge: (scale: number) => ja.map.scale(scale).join("").replace("以上", ""),
    legend: "震度",
    warningTitle: "緊急地震速報",
    unconfirmed: "未確認",
    shakingTitle: "揺れを検知",
    mostReports: "報告がいちばん多い地域",
    alsoReported: (count: number) => `ほか${count}都道府県`,
    detected: "検知",
    waiting: ["誤検知の場合があります", "気象庁の発表で更新します"],
    japan: "日本",
    place: "場所",
    overseasQuake: "海外の地震",
    overseasEruption: "海外の噴火",
    eruption: "大規模な噴火",
    originMark: "×　震源",
    eruptionMark: "×　噴火した場所",
    tsunamiInJapan: "日本の津波",
    warningActions: ["頭を守って", "机の下へ"],
    estimatedTime: "推定される発生時刻",
    serial: (serial: number) => `第${serial}報`,
    height: "予想される最大の高さ",
    issued: "発表",
    areaCount: (grade: string, count: number) => `${grade}　${count}地域`,
    actions: {
      major: "すぐ高台へ避難",
      warning: "すぐ高台へ避難",
      watch: "海岸から離れる",
      unknown: null
    } as Readonly<Record<TsunamiGrade, string | null>>,
    scale: (scale: number | null): [digit: string, suffix: string] => {
      const [, digit = "?", suffix = ""] = /^震度(\d)(.*)$/.exec(ja.scales[scale ?? 0] ?? "") ?? [];
      return [digit, suffix.replace("（推定）", "")];
    },
    credit: "気象庁の発表をもとに作成",
    testBanner: "テスト　実際の地震ではありません"
  },

  shaking: {
    author: "揺れの検知（未確認）",
    title: "地震が発生した可能性があります",
    description:
      "利用者の報告を自動で解析したもので、誤検知の場合があります。気象庁の発表が届きしだい、このメッセージを更新します。",
    areas: "揺れの報告が多い地域",
    preview: (areas: string) => `【未確認】揺れを検知しました　${areas}`
  },
  withdrawn: {
    author: "揺れの検知（発表なし）",
    title: "地震の発表はありませんでした",
    description: "気象庁の地震情報を確認できませんでした。誤検知だった可能性があります。",
    preview: "【発表なし】先ほどの揺れの検知は、誤検知の可能性があります"
  },
  warning: {
    author: (serial: number | null) => `緊急地震速報（警報）${serial ? `　第${serial}報` : ""}`,
    title: "強い揺れに警戒してください",
    advice: "頭を守り、丈夫な机の下などに隠れてください。あわてて外に飛び出さないでください。",
    estimated: (moment: string) => `${moment}に地震が発生したと推定`,
    areas: "強い揺れなどが予想される地域",
    local: (places: string) => `${places}も対象です`,
    hypocenter: "推定される震源",
    preview: (place: string | null) => `⚠️【緊急地震速報】強い揺れに警戒${place ? `　${place}で地震` : ""}`,
    alert: "⚠️ **緊急地震速報（警報）が発表されました。強い揺れに警戒してください。**"
  },
  warningCancelled: {
    author: "緊急地震速報（取消）",
    title: "緊急地震速報は取り消されました",
    description: "先ほどの緊急地震速報（警報）は取り消されました。",
    preview: "【取消】緊急地震速報（警報）は取り消されました",
    alert: "緊急地震速報（警報）は取り消されました。"
  },

  tsunami: {
    author: "津波予報",
    grades: {
      major: "大津波警報",
      warning: "津波警報",
      watch: "津波注意報",
      unknown: "津波予報"
    } satisfies Record<TsunamiGrade, string> as Readonly<Record<TsunamiGrade, string>>,
    advice: {
      major: EVACUATE,
      warning: EVACUATE,
      watch: "海の中にいる人はただちに海から上がり、海岸から離れてください。",
      unknown: "今後の情報に注意してください。"
    } as Readonly<Record<TsunamiGrade, string>>,
    title: (grade: string) => `${grade}が発表されています`,
    local: (places: string, grade: string) => `${places}に${grade}`,
    issued: (moment: string) => `${moment}の発表。予想される高さと到達時刻は目安です。`,
    areaCount: (grade: string, count: number) => `${grade}（${count}地域）`,
    others: (count: number) => `ほか${count}地域`,
    earliest: (arrival: string) => `早い所で${arrival}`,
    estimates: "高さと到達時刻は目安です",
    height: (value: string) => value.normalize("NFKC"),
    arrival: ({ time, condition }: TsunamiArrival) => {
      switch (condition) {
        case "immediate":
          return "ただちに津波来襲と予測";
        case "arriving":
          return "津波到達中と推測";
        case "observed":
          return "第1波の到達を確認";
        default:
          return time === null ? null : `${arrivalFormat.format(time)}ごろ`;
      }
    },
    raised: (grade: string, advice: string) => `⚠️ **${grade}が発表されました。${advice}**`,
    lifted: {
      title: "津波の警報・注意報は解除されました",
      description: (moment: string) =>
        `${moment}に解除\n海面の変動が続く場合があります。海に入るときは、引き続き注意してください。`,
      preview: "【解除】津波の警報・注意報は解除されました",
      alert: "津波の警報・注意報は解除されました。"
    }
  },

  test: {
    author: "テスト通知",
    title: (title: string) => `【テスト】${title}`,
    place: "架空の場所",
    preview: "【テスト】これはテスト通知です。実際の地震ではありません。"
  },

  settings: {
    title: "地震通知の設定",
    chooseChannel: "まず、通知先のチャンネルを選んでください。",
    active: (channel: string) => `${channel} に通知しています。`,
    paused: (channel: string) => `通知は止まっています（通知先: ${channel}）。`,
    broken: "このままでは通知が届きません",
    mentionBroken: "このままではメンションが届きません",
    on: "オン",
    off: "オフ",
    threshold: "通知する震度",
    allQuakes: "すべての地震",
    onlySeven: "震度7だけ",
    orAbove: (scale: string) => `${scale}以上`,
    notifyOption: (threshold: string) => `${threshold}を通知`,
    shaking: "揺れの検知",
    tsunami: "津波",
    overseas: "海外の地震",
    overseasNote: "「すべての地震」・全国のときだけ",
    regions: "対象の地域",
    allRegions: "全国",
    regionNote: "「通知する震度」は、この地域の震度で判定します。",
    regionPlaceholder: (first: string, last: string) => `地域を絞り込む（${first}〜${last}）`,
    channelPlaceholder: "通知先のチャンネルを選ぶ",
    footer:
      "揺れの検知は気象庁の発表前に届く未確認の情報で、震度の設定に関係なく届きます。緊急地震速報（警報）は震度5弱以上として扱います。",
    test: "テスト送信",
    start: "通知を始める",
    stop: "通知を止める",
    more: "そのほかの設定",
    back: "戻る",
    mention: "メンション",
    noMention: "なし",
    mentionSummary: (role: string, threshold: string) => `${role}（${threshold}）`,
    mentionPlaceholder: "メンションするロールを選ぶ（外すとメンションなし）",
    mentionOption: (threshold: string) => `${threshold}でメンション`,
    mentionNote:
      "強い地震のときに、選んだロールへ通知を鳴らします。緊急地震速報（警報）は震度5弱以上として扱います。津波は、震度の設定に関係なく、津波警報と大津波警報のときにメンションします。",
    language: "言語"
  },

  permissions: PERMISSIONS,
  describeChannelProblem: (problem: ChannelProblem) => {
    const channel = `<#${problem.channelId}>`;
    switch (problem.kind) {
      case "unreachable":
        return `${channel} を確認できません。bot に「チャンネルを見る」権限があるか確認してください。`;
      case "type":
        return "通知先に使えるのは、テキストチャンネルとアナウンスチャンネルだけです。";
      case "permissions":
        return `${channel} で bot に次の権限が必要です: ${problem.missing.map((key) => `「${PERMISSIONS[key]}」`).join("")}`;
    }
  },
  describeMentionProblem: (problem: MentionProblem, role: string) =>
    problem === "missing"
      ? "メンションするロールが見つかりません。選び直してください。"
      : `${role} はメンションできません。ロールの設定で「このロールに対して @mention を許可する」をオンにしてください。`,

  replies: {
    guildOnly: "このコマンドは、bot が参加しているサーバー内でのみ使えます。",
    needsManager: "この操作には「サーバー管理」権限が必要です。",
    setUp: "このチャンネルに地震を通知します。\n震度や地域などの設定は `/quake settings` で変えられます。",
    disabled: "地震通知を止めました。再開するには `/quake settings` を使ってください。",
    testSent: (channel: string) => `${channel} にテスト通知を送信しました。`,
    chooseChannelFirst: "先に通知先のチャンネルを選んでください。",
    noQuakes: "まだ地震情報を受け取っていません。",
    recentQuakes: "最近の地震",
    chooseQuake: "ほかの地震を見る",
    quakeGone: "この地震の情報は、もう残っていません。ほかの地震を選んでください。",
    failed: "処理に失敗しました。時間をおいて、もう一度お試しください。",
    deliveryFailed: (guild: string, reason: string) =>
      `「${guild}」に地震や津波の情報を送れませんでした。\n${reason}\n\n直したら、サーバーで \`/quake settings\` を開き、「テスト送信」で確認してください。`
  },

  help: {
    title: "PWave の使い方",
    description: "地震や津波の情報を、1つの出来事につき1通で知らせ、続報が届くたびに更新します。",
    sections: [
      {
        name: "はじめかた",
        lines: [
          "1. 通知したいチャンネルで `/quake setup` を実行",
          "2. `/quake settings` で震度、地域、メンションなどを選ぶ",
          "3. `/quake test` で届くか確認"
        ]
      },
      {
        name: "コマンド",
        lines: [
          "`/quake latest`　最近の地震を地図で見る",
          "`/quake status`　今の設定を見る",
          "`/quake settings`　設定を変える（要「サーバー管理」権限）",
          "`/quake disable`　通知を止める（要「サーバー管理」権限）"
        ]
      },
      {
        name: "届く情報",
        lines: [
          "**揺れの検知**　利用者の報告による未確認の情報。誤検知もあります",
          "**緊急地震速報（警報）**　強い揺れが予想されるとき",
          "**地震情報**　気象庁の発表。震度、震源、津波の有無",
          "**津波**　警報と注意報の発表から解除まで"
        ]
      },
      {
        name: "ご注意",
        lines: [
          "非公式の bot です。遅れ、誤り、欠落がありえます。避難などの判断には、必ず気象庁などの公式情報を確認してください。"
        ]
      }
    ]
  }
};

export type Texts = typeof ja;
