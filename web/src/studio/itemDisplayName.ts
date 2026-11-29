import type { Locale } from "@/i18n";

type NamedItem = {
  kind?: string;
  name?: string;
  title?: string;
  origin?: { copy: boolean; titles?: Record<string, string> };
};

// Keep stored names stable, including user names and editable copies.
export function studioItemDisplayName(item: NamedItem, locale: Locale): string {
  const name = item.name ?? item.title ?? "";
  const titles = item.origin?.titles;
  if (item.kind !== "widget" || item.origin?.copy || !titles || !Object.values(titles).includes(name)) return name;
  return titles[locale] || titles.en || name;
}
