import { ChevronDown, ChevronUp, Search, X } from "@/components/icons";
import { useEffect, useRef } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useI18n } from "@/i18n";

export function ContentFindBar({ query, matches, activeMatch, onQuery, onNext, onClose }: {
  query: string;
  matches: number;
  activeMatch: number;
  onQuery: (query: string) => void;
  onNext: (forward: boolean) => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const frame = requestAnimationFrame(() => { input.current?.focus(); input.current?.select(); });
    return () => cancelAnimationFrame(frame);
  }, []);
  return <div data-content-find className="flex h-10 w-full items-center gap-1 px-2">
    <Search className="size-4 shrink-0 text-muted-foreground" />
    <Input ref={input} aria-label={t("browser.findPlaceholder")} className="h-8 min-w-0 flex-1 border-0 bg-transparent px-1 shadow-none focus-visible:ring-0 dark:bg-transparent"
      placeholder={t("browser.findPlaceholder")} value={query} onChange={(event) => onQuery(event.target.value)}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === "Escape") { event.preventDefault(); onClose(); }
        if (event.key === "Enter") { event.preventDefault(); onNext(!event.shiftKey); }
      }} />
    {query ? <span data-find-count className="min-w-12 text-center text-xs tabular-nums text-muted-foreground">{activeMatch}/{matches}</span> : null}
    <Button aria-label={t("browser.findPrevious")} className="size-7" disabled={!matches} size="icon-sm" type="button" variant="ghost" onClick={() => onNext(false)}><ChevronUp className="size-4" /></Button>
    <Button aria-label={t("browser.findNext")} className="size-7" disabled={!matches} size="icon-sm" type="button" variant="ghost" onClick={() => onNext(true)}><ChevronDown className="size-4" /></Button>
    <Button aria-label={t("browser.findClose")} className="size-7" size="icon-sm" type="button" variant="ghost" onClick={onClose}><X className="size-4" /></Button>
  </div>;
}
