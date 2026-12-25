export type TsunamiGrade = "major" | "warning" | "watch" | "unknown";

export interface TsunamiArea {
  name: string;
  grade: TsunamiGrade;
  arrival: string | null;
  height: string | null;
}

export interface TsunamiEvent {
  id: string;
  issuedAt: number;
  cancelled: boolean;
  areas: TsunamiArea[];
  updatedAt: number;
}
