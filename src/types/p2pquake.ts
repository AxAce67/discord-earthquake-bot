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
  points?: { pref: string; addr?: string; scale: number }[];
  comments?: { freeFormComment?: string };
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

export interface RawTsunamiEvent {
  id?: string;
  code: 552;
  time: string;
  cancelled: boolean;
  issue: { source: string; time: string; type: string };
  areas?: {
    name: string;
    grade: string;
    immediate: boolean;
    firstHeight?: { arrivalTime?: string; condition?: string };
    maxHeight?: { description?: string; value?: number };
  }[];
}

export type P2PQuakeMessage = RawP2PQuakeEvent | RawEewEvent | RawTsunamiEvent | RawUserquakeEvaluation;
