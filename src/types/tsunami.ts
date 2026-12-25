export type TsunamiGrade = "major" | "warning" | "watch" | "unknown";

export interface TsunamiArrival {
  time: number | null;
  condition: "immediate" | "arriving" | "observed" | null;
}

export interface TsunamiArea {
  name: string;
  grade: TsunamiGrade;
  arrival: TsunamiArrival;
  height: string | null;
}

export interface TsunamiEvent {
  id: string;
  issuedAt: number;
  cancelled: boolean;
  areas: TsunamiArea[];
  updatedAt: number;
}
