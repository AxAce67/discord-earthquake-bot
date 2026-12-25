export interface RawP2PQuakeIssue {
  source: string;
  time: string;
  type: string;
  correct?: string;
}

export interface RawP2PQuakeHypocenter {
  name?: string;
  latitude?: number;
  longitude?: number;
  depth?: number;
  magnitude?: number;
}

export interface RawP2PQuakeEarthquake {
  time: string;
  hypocenter?: RawP2PQuakeHypocenter;
  maxScale?: number;
  domesticTsunami?: string;
  foreignTsunami?: string;
}

export interface RawP2PQuakeEvent {
  id?: string;
  code: number;
  time: string;
  issue?: RawP2PQuakeIssue;
  earthquake?: RawP2PQuakeEarthquake;
}

export interface RawEewEvent {
  id?: string;
  code: 556;
  time: string;
  test?: boolean;
  cancelled: boolean;
  issue: { time: string; eventId: string; serial: string };
  earthquake?: {
    originTime: string;
    arrivalTime: string;
    condition?: string;
    hypocenter?: RawP2PQuakeHypocenter;
  };
  areas?: { pref: string; name: string }[];
}

export interface RawUserquakeEvaluation {
  id?: string;
  code: 9611;
  time: string;
  started_at: string;
  confidence: number;
  area_confidences?: Record<string, { confidence: number; count: number }>;
}

export type P2PQuakeMessage = RawP2PQuakeEvent | RawEewEvent | RawUserquakeEvaluation;
