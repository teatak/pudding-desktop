import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { EllipsisVertical } from "@/components/icons";
import { toast } from "@/lib/notifications";
import { ContentFindBar } from "@/components/ContentFindBar";
import { ShellActionButton } from "@/components/ShellActionButton";
import { AppDropdownMenuContent } from "@/components/AppMenu";
import { DropdownMenu, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover";
import { activateContentPageFindRegion, closeFind, isActiveContentPageFind, openFind, registerContentPageFind } from "@/browser/pageFindTarget";
import { desktopBridge, onDesktopMenuCommand } from "@/lib/desktopBridge";
import { preparePrintHTML, printContent } from "@/lib/printContent";
import { saveWidgetExport } from "@/lib/widgetExport";
import { useI18n } from "@/i18n";
import { nextZoomFactor } from "./pageControls";
import { PageMenuItems } from "./PageMenuItems";

export type NativePageContent = {
  zoom: number;
  query: string;
  index: number;
  reportMatches: (count: number) => void;
  print: RefObject<(() => Promise<HTMLElement>) | null>;
};

export function useNativePageControls({ visible, standalone, title }: { visible: boolean; standalone: boolean; title: string }) {
  const { t } = useI18n();
  const id = useId();
  const [findOpen, setFindOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const [matches, setMatches] = useState(0);
  const [zoom, setZoom] = useState(1);
  const printing = useRef(false);
  const print = useRef<(() => Promise<HTMLElement>) | null>(null);
  const target = useMemo(() => ({ id, open: () => setFindOpen(true), close: () => setFindOpen(false) }), [id]);
  const reportMatches = useCallback((count: number) => {
    setMatches(count);
    setIndex((current) => Math.min(current, Math.max(0, count - 1)));
  }, []);
  const output = useCallback(async (mode: "pdf" | "print") => {
    if (!print.current || printing.current) return;
    printing.current = true;
    try {
      const snapshot = await print.current();
      if (mode === "print") { await printContent(title, snapshot); return; }
      const html = await preparePrintHTML(title, snapshot);
      const filename = `${title.replace(/[\\/:*?"<>|]/g, "_").slice(0, 180) || "Page"}.pdf`;
      const bytes = await desktopBridge()!.exportPDF!({ html });
      await saveWidgetExport(filename, bytes, "application/pdf");
    } catch (error) { toast.error(t(mode === "pdf" ? "editor.exportPDFFailed" : "browser.printFailed"), { description: String(error) }); }
    finally { printing.current = false; }
  }, [title, t]);
  const printPage = useCallback(() => output("print"), [output]);
  useEffect(() => {
    if (!visible) return;
    activateContentPageFindRegion();
    return registerContentPageFind(target);
  }, [visible, target]);
  useEffect(() => {
    if (!visible) return;
    const keydown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || !isActiveContentPageFind(id)) return;
      if (document.querySelector('[data-slot="dialog-content"][data-state="open"]')) return;
      if (event.key === "Escape" && findOpen) { event.preventDefault(); closeFind(id); return; }
      if ((!event.metaKey && !event.ctrlKey) || event.altKey) return;
      if (event.key.toLowerCase() === "f") { event.preventDefault(); openFind(target); }
      if (event.key.toLowerCase() === "p") { event.preventDefault(); void printPage(); }
    };
    window.addEventListener("keydown", keydown, true);
    // Conversation views already route the native Find menu through this target.
    const unsubscribe = standalone ? onDesktopMenuCommand((command) => {
      if (command === "search-conversation" && isActiveContentPageFind(id)) openFind(target);
    }) : undefined;
    return () => { window.removeEventListener("keydown", keydown, true); unsubscribe?.(); };
  }, [visible, standalone, id, target, printPage, findOpen]);
  return {
    findOpen: findOpen && visible, query, matches, index, zoom,
    activate: activateContentPageFindRegion,
    openFind: () => openFind(target),
    closeFind: () => closeFind(id),
    setQuery: (value: string) => { setQuery(value); setIndex(0); },
    next: (forward: boolean) => { if (matches) setIndex((current) => (current + (forward ? 1 : matches - 1)) % matches); },
    changeZoom: (action: "in" | "out" | "reset") => setZoom((current) => nextZoomFactor(current, action)),
    printPage,
    exportPDF: () => output("pdf"),
    content: { zoom, query: findOpen && visible ? query : "", index, reportMatches, print } satisfies NativePageContent,
  };
}

export function NativePageMenu({ controls, label, disabled, children }: {
  controls: ReturnType<typeof useNativePageControls>;
  label: string;
  disabled: boolean;
  children?: ReactNode;
}) {
  return <Popover open={controls.findOpen} onOpenChange={(open) => open ? controls.openFind() : controls.closeFind()}>
    <PopoverAnchor asChild><span className="inline-flex shrink-0">
      <DropdownMenu><DropdownMenuTrigger asChild>
        <ShellActionButton size="icon-sm" aria-label={label} className="text-muted-foreground hover:text-foreground"><EllipsisVertical className="size-4" /></ShellActionButton>
      </DropdownMenuTrigger>
        <AppDropdownMenuContent align="end" className="w-72" onCloseAutoFocus={(event) => { if (controls.findOpen) event.preventDefault(); }}>
          <PageMenuItems disabled={disabled} onFind={controls.openFind} onPrint={() => void controls.printPage()} zoomPercent={Math.round(controls.zoom * 100)} onZoom={controls.changeZoom} trailingSeparator={!!children} />
          {children}
        </AppDropdownMenuContent>
      </DropdownMenu>
    </span></PopoverAnchor>
    <PopoverContent align="end" className="w-[22rem] max-w-[calc(100vw-1.5rem)] gap-0 p-1" sideOffset={7} onInteractOutside={(event) => event.preventDefault()} onCloseAutoFocus={(event) => event.preventDefault()}>
      <ContentFindBar query={controls.query} matches={controls.matches} activeMatch={controls.matches ? controls.index + 1 : 0} onQuery={controls.setQuery} onNext={controls.next} onClose={controls.closeFind} />
    </PopoverContent>
  </Popover>;
}
