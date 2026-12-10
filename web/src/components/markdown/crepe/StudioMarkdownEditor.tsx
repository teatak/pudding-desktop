import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { toast } from "@/lib/notifications";
import { Undo2, Redo2, ImagePlus, MessageSquarePlus } from "@/components/icons";
import { AppTooltip } from "@/components/AppTooltip";
import { EditorToolbar } from "@/components/editor/EditorToolbar";
import { useI18n } from "@/i18n";
import { isReferenceSelectionShortcut, referenceSelectionShortcut } from "@/lib/keyboardShortcuts";
import type { MarkdownEditorProps } from "../MarkdownEditor";
import { StudioEditor } from "./studioEditor";
import "@milkdown/crepe/theme/common/style.css";
import "./crepe.css";

export default function StudioMarkdownEditor(props: MarkdownEditorProps) {
  const { t } = useI18n();
  const latest = useRef(props); latest.current = props;
  const root = useRef<HTMLDivElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const upload = useRef<HTMLInputElement>(null);
  const [editor, setEditor] = useState<StudioEditor>();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [, redraw] = useState(0);

  useEffect(() => {
    if (!root.current) return;
    let disposed = false;
    // Milkdown initializes asynchronously. Give each effect its own mount so
    // StrictMode cleanup or a rapid retry cannot clear a newer editor's DOM.
    const mount = document.createElement("div");
    mount.className = "pudding-crepe-root";
    root.current.append(mount);
    const instance = new StudioEditor({
      root: mount, props: () => latest.current, t,
      changed: () => { if (!disposed) redraw((value) => value + 1); },
      failed: (error) => { console.error("Studio editor failed", error); if (!disposed) setFailed(true); },
      notify: (message, locked) => locked ? toast.info(message, { id: "document-range-locked" }) : toast.error(message),
      pickImages: () => upload.current?.click(),
    });
    void instance.create().then(() => {
      if (!disposed) { setEditor(instance); setFailed(false); }
    }).catch((error) => { console.error("Studio editor initialization failed", error); if (!disposed) setFailed(true); });
    return () => {
      disposed = true;
      const cleanup = instance.destroy();
      mount.remove();
      void cleanup.catch((error) => console.error("Studio editor cleanup failed", error));
    };
  }, [props.path, attempt]);

  useEffect(() => { editor?.sync(); }, [editor, props.value, props.blockHints]);
  useLayoutEffect(() => { editor?.refresh(); }, [editor, props.visible, props.editing, props.pageControls?.zoom]);
  useEffect(() => {
    if (editor && viewport.current) editor.find(props.pageControls?.query ?? "", props.pageControls?.index ?? 0, viewport.current);
  }, [editor, props.pageControls?.query, props.pageControls?.index]);
  useEffect(() => {
    const print = props.pageControls?.print;
    if (!print || !editor) return;
    print.current = () => editor.print();
    return () => { print.current = null; };
  }, [editor, props.pageControls?.print]);
  useEffect(() => {
    if (editor && props.reveal && viewport.current) editor.reveal(props.reveal, viewport.current);
  }, [editor, props.reveal?.serial]);

  const editingActions = <div className="pudding-editor-toolbar-group">
    {(["undo", "redo"] as const).map((action) => {
      const Icon = action === "undo" ? Undo2 : Redo2;
      return <AppTooltip key={action} content={t(`editor.${action}`)}>
        <button type="button" aria-label={t(`editor.${action}`)} disabled={!editor?.canHistory(action)}
          onMouseDown={(event) => event.preventDefault()} onClick={() => editor?.history(action)}><Icon className="size-4" /></button>
      </AppTooltip>;
    })}
    {props.onUploadImages && <AppTooltip content={t("editor.image")}>
      <button type="button" aria-label={t("editor.image")} disabled={!editor}
        onMouseDown={(event) => event.preventDefault()} onClick={() => editor?.pickImages()}><ImagePlus className="size-4" /></button>
    </AppTooltip>}
    {props.onReferenceSelection && <AppTooltip content={<><span>{t("project.browserReferenceSelectionShort")}</span><kbd>{referenceSelectionShortcut().label}</kbd></>}>
      <button type="button" aria-keyshortcuts={referenceSelectionShortcut().aria} aria-label={t("project.browserReferenceSelectionShort")} data-project-selection-action disabled={!editor?.referenceRange()}
        onMouseDown={(event) => event.preventDefault()} onClick={() => editor?.referenceSelection()}><MessageSquarePlus className="size-4" /></button>
    </AppTooltip>}
  </div>;

  return <div className="pudding-crepe-editor relative flex h-full min-h-0 flex-col" data-markdown-editor="crepe" data-visible={props.visible !== false}
    onKeyDownCapture={(event) => {
      if (!props.onReferenceSelection || !isReferenceSelectionShortcut(event)) return;
      if (!editor?.referenceRange()) return;
      event.preventDefault();
      event.stopPropagation();
      editor.referenceSelection();
    }}>
    {props.renderToolbar ? props.renderToolbar(editingActions) : (
      <EditorToolbar leading={<>{props.toolbarLeading}{editingActions}</>} actions={props.toolbarActions} />
    )}
    <input ref={upload} hidden type="file" accept="image/png,image/jpeg,image/gif,image/webp" multiple onChange={(event) => {
      const files = Array.from(event.target.files ?? []); event.target.value = "";
      if (files.length) void editor?.uploadImages(files, undefined, true);
    }} />
    {failed && <div role="alert" className="flex items-center justify-center gap-3 p-6 text-sm">
      {t("editor.loadFailed")}<button type="button" className="underline" onClick={() => { setEditor(undefined); setFailed(false); setAttempt((value) => value + 1); }}>{t("editor.retry")}</button>
    </div>}
    {!editor && !failed && <div role="status" className="p-6 text-sm text-muted-foreground">{t("editor.loading")}</div>}
    <div ref={viewport} className="pudding-editor-viewport relative min-h-0 flex-1 overflow-auto" onScroll={() => editor?.hideMenus()}>
      <div className="pudding-crepe-page" style={{ zoom: props.pageControls?.zoom ?? 1 }}>
        <div ref={root} hidden={failed} />
      </div>
    </div>
  </div>;
}
