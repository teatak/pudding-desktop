import { useEffect, useId, useRef, useState } from "react";
import { Archive, ChevronDown, Download, NotepadText, Pencil, Link2 } from "lucide-react";
import { AppDropdownMenuContent, AppDropdownMenuItem, AppDropdownMenuSeparator } from "@/components/AppMenu";
import { DropdownMenu, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Dialog, DialogCancelButton, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/AppDialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useI18n } from "@/i18n";

export function EditorFileMenu({ name, visible, disabled, archivePending, onRename, onFollowContent, onExport, onExportPlainText, onExportPDF, onArchive }: {
  kind?: "page" | "note";
  name: string;
  visible: boolean;
  disabled: boolean;
  archivePending?: boolean;
  onRename?: (name: string) => void;
  onFollowContent?: () => void;
  onExport: () => void;
  onExportPlainText?: () => void;
  onExportPDF?: () => void;
  onArchive: () => void;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [nextName, setNextName] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const inputID = useId();
  const validName = !!nextName.trim() && new TextEncoder().encode(nextName.trim()).length <= 200;
  const untitled = t("page.untitled");
  const exportLabel = t("page.exportMarkdown");
  useEffect(() => { if (!visible) { setOpen(false); setRenaming(false); } }, [visible]);
  return <>
    <DropdownMenu open={open && visible} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <button type="button" className="pudding-toolbar-dropdown" data-editor-file-menu title={name || untitled} aria-label={t("editor.fileMenu")}><NotepadText /><ChevronDown className="pudding-toolbar-chevron" /></button>
      </DropdownMenuTrigger>
      <AppDropdownMenuContent align="start" className="pudding-editor-file-menu w-64" onCloseAutoFocus={event => { if (renaming) event.preventDefault(); }}>
        {onRename && <AppDropdownMenuItem disabled={disabled} onSelect={() => { setNextName(name); setRenaming(true); }}><Pencil />{t("common.rename")}</AppDropdownMenuItem>}
        {onFollowContent && <AppDropdownMenuItem disabled={disabled} onSelect={onFollowContent}><Link2 />{t("page.followContentName")}</AppDropdownMenuItem>}
        <AppDropdownMenuItem aria-label={exportLabel} disabled={disabled} onSelect={onExport}><Download />{exportLabel}</AppDropdownMenuItem>
        {onExportPlainText && <AppDropdownMenuItem aria-label={t("page.exportPlainText")} disabled={disabled} onSelect={onExportPlainText}><Download />{t("page.exportPlainText")}</AppDropdownMenuItem>}
        {onExportPDF && <AppDropdownMenuItem data-editor-export-pdf disabled={disabled} onSelect={onExportPDF}><Download />{t("editor.exportPDF")}</AppDropdownMenuItem>}
        <AppDropdownMenuSeparator />
        <AppDropdownMenuItem aria-label={t("page.archive")} disabled={disabled || archivePending} onSelect={onArchive}><Archive />{t("studio.archive")}</AppDropdownMenuItem>
      </AppDropdownMenuContent>
    </DropdownMenu>
    <Dialog open={renaming && visible} onOpenChange={setRenaming}>
      <DialogContent className="max-w-sm" onOpenAutoFocus={event => { event.preventDefault(); input.current?.focus(); input.current?.select(); }}>
        <DialogHeader><DialogTitle>{t("common.rename")}</DialogTitle><DialogDescription>{t("page.renameHint")}</DialogDescription></DialogHeader>
        <form className="grid gap-4" onSubmit={event => { event.preventDefault(); if (!disabled && validName) { onRename?.(nextName.trim()); setRenaming(false); } }}>
          <label className="grid gap-2 text-sm" htmlFor={inputID}>{t("page.title")}
            <Input id={inputID} ref={input} data-editor-name value={nextName} onChange={event => setNextName(event.target.value)} onKeyDown={event => { if (event.key === "Enter" && (event.nativeEvent.isComposing || event.keyCode === 229)) event.preventDefault(); }} disabled={disabled} />
          </label>
          <DialogFooter><DialogCancelButton type="button" onClick={() => setRenaming(false)}>{t("common.cancel")}</DialogCancelButton><Button type="submit" disabled={disabled || !validName}>{t("common.confirm")}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  </>;
}
