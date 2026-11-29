import { useSyncExternalStore } from "react";
import { getDesktopSystemLocale, setDesktopLocale } from "@/lib/desktopBridge";
import { consumeLaunchParam } from "@/state/launchParams";
import { detectLocale as detectSystemLocale, normalizeLocale, type Locale, type LocalePreference } from "./locales";
import zh from "./locales/zh-CN";
import zhTW from "./locales/zh-TW";
import en from "./locales/en";
import ja from "./locales/ja";
import ko from "./locales/ko";
import es from "./locales/es";
import de from "./locales/de";
import fr from "./locales/fr";

export type { Locale, LocalePreference } from "./locales";
type Messages = Record<string, string>;
const STORAGE_KEY = "pudding.locale";

const dictionaries: Record<Locale, Messages> = { "zh-CN": zh, "zh-TW": zhTW, en, ja, ko, es, de, fr };
const listeners = new Set<() => void>();
let localeSyncStarted = false;
let preference: LocalePreference = typeof window === "undefined" ? "system"
  : normalizeLocale(window.localStorage.getItem(STORAGE_KEY)) || "system";
let current = detectLocale();

function detectLocale(): Locale {
  if (typeof window === "undefined") {
    return "en";
  }
  const launchLocale = normalizeLocale(consumeLaunchParam("locale"));
  if (preference !== "system") {
    return preference;
  }
  if (launchLocale) {
    return launchLocale;
  }
  return browserLocale();
}

function browserLocale(): Locale {
  return detectSystemLocale(navigator.language);
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function snapshot() {
  return current;
}

function applyLocale(locale: Locale) {
  current = locale;
  setDesktopLocale(locale);
  listeners.forEach((listener) => listener());
}

async function refreshSystemLocale() {
  if (preference !== "system") return;
  const locale = await getDesktopSystemLocale() ?? browserLocale();
  // A manual selection made while the native request was pending takes priority.
  if (preference === "system" && locale !== current) applyLocale(locale);
}

function syncSystemLocale() {
  void refreshSystemLocale().catch((error) => console.error("Failed to read system language", error));
}

export function setLocale(locale: LocalePreference) {
  preference = locale;
  if (typeof window !== "undefined") {
    window.localStorage.setItem(STORAGE_KEY, locale);
  }
  if (locale === "system") {
    listeners.forEach((listener) => listener());
    syncSystemLocale();
  } else {
    applyLocale(locale);
  }
}

export function startLocaleSync() {
  if (typeof window === "undefined" || localeSyncStarted) {
    return;
  }
  localeSyncStarted = true;
  setDesktopLocale(current);
  syncSystemLocale();
  window.addEventListener("languagechange", syncSystemLocale);
  window.addEventListener("focus", syncSystemLocale);
}

export function translate(
  key: string,
  valuesOrLocale?: Record<string, string | number> | Locale,
  maybeLocale?: Locale,
) {
  const values = typeof valuesOrLocale === "object" && valuesOrLocale !== null ? valuesOrLocale : undefined;
  const locale = (typeof valuesOrLocale === "string" ? valuesOrLocale : maybeLocale) || current;
  let text = dictionaries[locale][key] ?? dictionaries.en[key] ?? key;
  if (values) {
    for (const [name, val] of Object.entries(values)) {
      text = text.replaceAll(`{${name}}`, String(val));
    }
  }
  return text;
}

export function useI18n() {
  const locale = useSyncExternalStore(subscribe, snapshot, snapshot);
  const localePreference = useSyncExternalStore(subscribe, preferenceSnapshot, preferenceSnapshot);
  return {
    locale,
    localePreference,
    setLocale,
    t: (key: string, values?: Record<string, string | number>) => translate(key, values, locale),
  };
}

function preferenceSnapshot() {
  return preference;
}
