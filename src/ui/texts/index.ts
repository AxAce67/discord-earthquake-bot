import type { Language } from "../../types/quake.js";
import { en } from "./en.js";
import { ja, type Texts } from "./ja.js";

const TEXTS: Readonly<Record<Language, Texts>> = { ja, en };

export const LANGUAGE_NAMES: Readonly<Record<Language, string>> = { ja: "日本語", en: "English" };

export function getTexts(language: Language): Texts {
  return TEXTS[language];
}

export type { Texts };
