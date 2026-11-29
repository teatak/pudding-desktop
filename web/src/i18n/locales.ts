import registry from "../../../electron/locales.json";

export type Locale = keyof typeof registry;
export type LocalePreference = Locale | "system";
export const supportedLocales = Object.keys(registry) as Locale[];
export const localeNames = Object.fromEntries(supportedLocales.map(locale => [locale, registry[locale].name])) as Record<Locale, string>;

export function normalizeLocale(value: unknown): Locale | null {
  return typeof value === "string" && Object.hasOwn(registry, value) ? value as Locale : null;
}

export function detectLocale(value: string): Locale {
  const language = value.trim().replaceAll("_", "-").toLowerCase();
  return supportedLocales.find(locale => registry[locale].prefixes.some(prefix => language === prefix || language.startsWith(prefix + "-"))) ?? "en";
}
