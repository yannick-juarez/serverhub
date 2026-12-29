import { useSyncExternalStore } from "react";

/** The languages of the landing page. English is the default, whatever the language of the browser. */
export const LANGS = [{ id: "en", short: "EN", name: "English" }, { id: "fr", short: "FR", name: "Français" }] as const;
export type Lang = (typeof LANGS)[number]["id"];
/** Every text is written in all the languages, side by side; a plain string reads the same in each. */
export type Text = Record<Lang, string>;
type Translate = (text: string | Text) => string;

const STORAGE_KEY = "landing.lang";
const isLang = (value: unknown): value is Lang => LANGS.some((item) => item.id === value);
const listeners = new Set<() => void>();
let current: Lang = (() => {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    return isLang(saved) ? saved : "en";
  } catch { return "en"; }
})();

const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

export function setLang(lang: Lang) {
  current = lang;
  // Storage can be blocked: the choice then lasts until the page is closed.
  try { localStorage.setItem(STORAGE_KEY, lang); } catch { /* nothing to do */ }
  listeners.forEach((listener) => listener());
}

const TRANSLATE = Object.fromEntries(LANGS.map(({ id }) => [id, (text: string | Text) => typeof text === "string" ? text : text[id]])) as Record<Lang, Translate>;
/** For what is drawn outside React, on a canvas. */
export const translate = (lang: Lang) => TRANSLATE[lang];

export function useLang() {
  const lang = useSyncExternalStore(subscribe, () => current);
  return { lang, t: TRANSLATE[lang] };
}
