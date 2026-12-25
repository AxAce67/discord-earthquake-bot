// Source: epsp-area.csv from p2pquake/epsp-specifications. Keys follow the JIS prefecture code order.
const AREA_CODES: Readonly<Record<string, readonly number[]>> = {
  北海道: [10, 15, 20, 25, 30, 35, 40, 45, 50, 55, 60, 65, 70, 75],
  青森: [100, 105, 106],
  岩手: [110, 111, 115],
  宮城: [120, 125],
  秋田: [130, 135],
  山形: [140, 141, 142, 143],
  福島: [150, 151, 152],
  茨城: [200, 205],
  栃木: [210, 215],
  群馬: [220, 225],
  埼玉: [230, 231, 232],
  千葉: [240, 241, 242],
  東京: [250, 255, 260, 265],
  神奈川: [270, 275],
  新潟: [300, 301, 302, 305],
  富山: [310, 315],
  石川: [320, 325],
  福井: [330, 335],
  山梨: [340, 345],
  長野: [350, 351, 355],
  岐阜: [400, 405],
  静岡: [410, 411, 415, 416],
  愛知: [420, 425],
  三重: [430, 435],
  滋賀: [440, 445],
  京都: [450, 455],
  大阪: [460, 465],
  兵庫: [470, 475],
  奈良: [480],
  和歌山: [490, 495],
  鳥取: [500, 505],
  島根: [510, 515, 514],
  岡山: [520, 525],
  広島: [530, 535],
  山口: [540, 545, 541],
  徳島: [550, 555],
  香川: [560],
  愛媛: [570, 575, 576],
  高知: [580, 581, 582],
  福岡: [600, 601, 602, 605],
  佐賀: [610, 615],
  長崎: [620, 625, 630, 635],
  熊本: [640, 641, 645, 646],
  大分: [650, 651, 655, 656],
  宮崎: [660, 661, 665, 666],
  鹿児島: [670, 675, 680, 685],
  沖縄: [700, 701, 702, 705, 706, 710]
};

export const PREFECTURES: readonly string[] = Object.keys(AREA_CODES);

/** Areas whose names do not start with their prefecture, as defined by JMA. */
const SPECIAL_AREAS: readonly (readonly [prefix: string, prefectures: readonly string[]])[] = [
  ["オホーツク海", ["北海道"]],
  ["陸奥湾", ["青森"]],
  ["東京湾内湾", ["千葉", "東京", "神奈川"]],
  ["伊豆諸島", ["東京"]],
  ["小笠原", ["東京"]],
  ["相模湾", ["神奈川"]],
  ["佐渡", ["新潟"]],
  ["伊勢・三河湾", ["愛知", "三重"]],
  ["淡路島", ["兵庫"]],
  ["隠岐", ["島根"]],
  ["壱岐・対馬", ["長崎"]],
  ["有明・八代海", ["福岡", "佐賀", "長崎", "熊本"]],
  ["種子島", ["鹿児島"]],
  ["奄美", ["鹿児島"]],
  ["宮古島", ["沖縄"]],
  ["八重山", ["沖縄"]],
  ["大東島", ["沖縄"]]
];

const PREFECTURE_BY_CODE = new Map(
  Object.entries(AREA_CODES).flatMap(([prefecture, codes]) => codes.map((code) => [code, prefecture] as const))
);

export function findPrefecture(areaCode: string): string | null {
  return PREFECTURE_BY_CODE.get(Number(areaCode)) ?? null;
}

export function findPrefectureByJisCode(code: string): string | null {
  return PREFECTURES[Number(code) - 1] ?? null;
}

/** Accepts prefecture names as well as warning and tsunami forecast areas. Empty when unknown. */
export function listAreaPrefectures(name: string): readonly string[] {
  const special = SPECIAL_AREAS.find(([prefix]) => name.startsWith(prefix));
  return special?.[1] ?? PREFECTURES.filter((prefecture) => name.startsWith(prefecture));
}

/** Unknown areas count as included, so that a new area name never silences an alert. */
export function isAreaInRegions(name: string, regions: readonly string[]): boolean {
  const prefectures = listAreaPrefectures(name);
  return regions.length === 0 || prefectures.length === 0 || prefectures.some((value) => regions.includes(value));
}
