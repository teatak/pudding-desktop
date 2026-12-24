import { useQuery } from "@tanstack/react-query";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ComponentProps, type ReactNode, type RefObject } from "react";
import { listBrowserHistory } from "@/api/client";
import { queryKeys } from "@/api/queryKeys";
import { Globe, Search } from "@/components/icons";
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover";
import { useI18n } from "@/i18n";
import { useClientCapabilities } from "@/lib/clientCapabilities";
import { cn } from "@/lib/utils";
import { BrowserFavicon } from "./BrowserFavicon";
import { BrowserToolbarInput } from "./BrowserToolbarInput";
import {
  addressMatches, browserCompactURL, browserCompletedAddress, browserHistorySuggestions,
  browserSearchURL, browserSuggestionKey, type AddressMatch,
} from "./helpers";

export type BrowserSuggestion = AddressMatch & { action: () => ReactNode };

export function SuggestionLabel({ icon, title, detail, type }: {
  icon: ReactNode; title: string; detail?: string; type: string;
}) {
  return <span className="flex h-full items-center gap-2 px-2 text-left text-[13px]">
    <span className="grid size-5 shrink-0 place-items-center text-muted-foreground">{icon}</span>
    <span className="flex min-w-0 flex-1 items-baseline gap-2">
      <span className="truncate">{title}</span>
      {detail && <span className="max-w-[44%] truncate text-xs text-muted-foreground">{detail}</span>}
    </span>
    <span className="max-w-[34%] truncate text-xs text-muted-foreground">{type}</span>
  </span>;
}

type Props = Omit<ComponentProps<typeof BrowserToolbarInput>, "onChange" | "onSubmit" | "value"> & {
  active: boolean;
  pending?: boolean;
  sessionID: string;
  token: string;
  inputRef: RefObject<HTMLInputElement | null>;
  value: string;
  onChange: (value: string) => void;
  onSubmit: (value: string) => void;
  workspace?: () => BrowserSuggestion[];
  historyAction?: (id: string) => ReactNode;
  historyFooter?: ReactNode;
};

export function BrowserSuggestionField({
  active, pending, sessionID, token, value, onChange, onSubmit, workspace, historyAction, historyFooter,
  inputRef, ...inputProps
}: Props) {
  const { embeddedBrowser } = useClientCapabilities();
  const { t } = useI18n();
  const listID = useId();
  const [editing, setEditing] = useState(false);
  const [composing, setComposing] = useState(false);
  const [selectedID, setSelectedID] = useState<string>();
  const listRef = useRef<HTMLDivElement>(null);
  const selectedRef = useRef<HTMLDivElement>(null);
  const query = active && editing && !composing && !pending ? value.trim() : "";
  const history = useQuery({
    enabled: Boolean(query && embeddedBrowser && token && sessionID),
    queryKey: [...queryKeys.browserHistory(""), 1000],
    queryFn: () => listBrowserHistory(token, sessionID, "", 1000),
    staleTime: 0,
  });
  const pages = useMemo(() => embeddedBrowser && query
    ? browserHistorySuggestions(history.data?.history || [], query)
    : [], [history.data, query, embeddedBrowser]);
  const matches = useMemo(() => {
    const visits: BrowserSuggestion[] = pages.map(entry => {
      const url = browserCompactURL(entry.url);
      const title = entry.title || url;
      return {
        id: browserSuggestionKey(entry.url), title, url: entry.url, history: entry,
        action: () => <button type="button" tabIndex={-1} title={entry.url} onClick={() => onSubmit(entry.url)}>
          <SuggestionLabel title={title} detail={title === url ? undefined : url} type={t("browser.historyResults")}
            icon={<BrowserFavicon className="size-4 object-contain" fallback={<Globe className="size-4" />}
              pageURL={entry.url} faviconURL={entry.faviconURL} />} />
        </button>,
      };
    });
    return workspace && query ? addressMatches([...workspace(), ...visits], query) : visits;
  }, [pages, workspace, query, t, onSubmit]);
  const isStart = Boolean(workspace);
  const google = isStart && embeddedBrowser && query ? query.replace(/^\?\s*/, "") : "";
  const open = Boolean(query && (isStart || matches.length));
  const selected = matches.findIndex(item => item.id === selectedID);
  const googleSelected = Boolean(google && selectedID === "google");
  const selectedIndex = googleSelected ? matches.length : selected;
  // Keep Enter's target visible when keyboard navigation scrolls the list under the pointer.
  const hoverClass = selectedIndex < 0 && "hover:bg-interactive-hover";
  const count = matches.length + Number(Boolean(google));
  const dismiss = () => {
    setEditing(false);
    setSelectedID(undefined);
  };
  useEffect(() => {
    if (!active || pending) {
      setEditing(false);
      setSelectedID(undefined);
      setComposing(false);
    }
  }, [active, pending]);
  useEffect(() => {
    if (!active) return;
    const focusAddress = (event: KeyboardEvent) => {
      if (event.isComposing || event.keyCode === 229 || event.altKey || !(event.metaKey || event.ctrlKey)) return;
      const key = event.key.toLowerCase();
      if (!(isStart && key === "k") && !(embeddedBrowser && key === "l")) return;
      event.preventDefault();
      setEditing(false);
      setSelectedID(undefined);
      inputRef.current?.focus();
      inputRef.current?.select();
    };
    window.addEventListener("keydown", focusAddress);
    return () => window.removeEventListener("keydown", focusAddress);
  }, [active, embeddedBrowser, inputRef, isStart]);

  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list) return;
    if (selectedIndex < 0) {
      list.scrollTop = 0;
      return;
    }
    // Do not scroll the underlying workspace or browser surface.
    if (!selectedRef.current || googleSelected) return;
    const bounds = list.getBoundingClientRect();
    const row = selectedRef.current.getBoundingClientRect();
    if (row.top < bounds.top) list.scrollTop += row.top - bounds.top;
    else if (row.bottom > bounds.bottom) list.scrollTop += row.bottom - bounds.bottom;
  }, [selectedIndex, googleSelected, query]);

  return <Popover open={open} onOpenChange={next => { if (!next) dismiss(); }}>
    <PopoverAnchor asChild>
      <div className="min-w-0 flex-1">
        <BrowserToolbarInput {...inputProps} ref={active ? inputRef : null} value={value} autoComplete="off"
          role="combobox" aria-autocomplete="list" aria-expanded={open} aria-controls={open ? listID : undefined}
          aria-activedescendant={open && selectedIndex >= 0 ? `${listID}-${selectedIndex}` : undefined}
          onChange={event => {
            onChange(event.target.value);
            setSelectedID(undefined);
            setEditing(true);
          }}
          onCompositionStart={() => { setComposing(true); setSelectedID(undefined); }}
          onCompositionEnd={event => {
            setComposing(false);
            onChange(event.currentTarget.value);
            setEditing(true);
          }}
          onBlur={dismiss}
          onKeyDown={event => {
            if (!active || composing || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 || event.altKey) return;
            const { key } = event;
            if (key === "Escape" && editing) {
              event.preventDefault();
              event.stopPropagation();
              dismiss();
              return;
            }
            if (key === "Enter") {
              event.preventDefault();
              event.stopPropagation();
              if (pending || !value.trim()) return;
              if (open && selectedIndex >= 0 && !event.ctrlKey) {
                // Dispatch the actual resource action, including links and file previews.
                selectedRef.current?.querySelector<HTMLElement>("button, a")?.click();
              } else if (embeddedBrowser) {
                dismiss();
                onSubmit(event.ctrlKey ? browserCompletedAddress(value) ?? value : value);
              }
              return;
            }
            if (!query || event.ctrlKey || event.metaKey || !["Tab", "ArrowDown", "ArrowUp"].includes(key)) return;
            if (!count && !(embeddedBrowser && history.isFetching)) return;
            event.preventDefault();
            event.stopPropagation();
            if (!count) return;
            const previous = key === "ArrowUp" || (key === "Tab" && event.shiftKey);
            const index = previous ? (selectedIndex <= 0 ? count - 1 : selectedIndex - 1) : (selectedIndex + 1) % count;
            setSelectedID(matches[index]?.id ?? "google");
          }} />
      </div>
    </PopoverAnchor>
    <PopoverContent align="start" side="bottom" sideOffset={6} collisionPadding={8}
      className="max-h-[var(--radix-popover-content-available-height)] gap-0 overflow-hidden rounded-xl border border-[var(--workspace-border)] p-1 shadow-lg ring-0"
      style={{ width: "var(--radix-popover-trigger-width)" }}
      onOpenAutoFocus={event => event.preventDefault()} onCloseAutoFocus={event => event.preventDefault()}
      onInteractOutside={event => { if (event.target === inputRef.current) event.preventDefault(); }}
      onEscapeKeyDown={event => { if (event.isComposing || event.keyCode === 229) event.preventDefault(); }}
      onMouseDown={event => event.preventDefault()}>
      <div role="listbox" id={listID} aria-label={inputProps["aria-label"]} className="flex min-h-0 flex-col">
        <div ref={listRef} data-address-matches className="min-h-0 max-h-80 overflow-y-auto overscroll-contain">
          {matches.map((match, index) => <div key={match.id} id={`${listID}-${index}`} role="option"
            data-suggestion-id={match.id} aria-selected={index === selected}
            ref={index === selected ? selectedRef : undefined} onClick={dismiss}
            className={cn("group/option flex h-10 items-center rounded-lg aria-selected:bg-interactive-selected", hoverClass,
              "[&>:first-child]:mx-0 [&>:first-child]:h-full [&>:first-child]:min-w-0 [&>:first-child]:flex-1")}>
            {match.action()}
            {match.history && historyAction?.(match.history.id)}
          </div>)}
          {!matches.length && !google && <div role="status" className="p-2 text-xs text-muted-foreground">{t("workspace.noResults")}</div>}
        </div>
        {google && <div id={`${listID}-${matches.length}`} role="option" aria-selected={googleSelected} data-suggestion-id="google"
          ref={googleSelected ? selectedRef : undefined} onClick={dismiss}
          className={cn("shrink-0", matches.length && "mt-1 border-t pt-1")}>
          <button type="button" tabIndex={-1} onClick={() => onSubmit(browserSearchURL(google))}
            className={cn("flex h-9 w-full items-center gap-2 rounded-lg px-2 text-[13px]", hoverClass, googleSelected && "bg-interactive-selected")}>
            <Search className="mx-0.5 size-4 shrink-0 text-muted-foreground" />
            <span className="truncate">{t("browser.searchGoogle", { query: google })}</span>
          </button>
        </div>}
      </div>
      {historyFooter}
    </PopoverContent>
  </Popover>;
}
