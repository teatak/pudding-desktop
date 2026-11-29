import { useClientCapabilities } from "@/lib/clientCapabilities";
import { AIEditStatus } from "@/components/editor/AIEditStatus";
import { storedPageBlockHints } from "./structure";
import { currentPageToolName } from "@/lib/pageToolCompat";
import { NativePageMenu, useNativePageControls } from "../NativePageControls";
import { EditorToolbar } from "@/components/editor/EditorToolbar";
import { EditorFileMenu } from "../../components/editor/EditorFileMenu";
import { EditorSaveStatus } from "../../components/editor/EditorSaveStatus";
import { NativeHistoryPopover } from "../NativeHistoryPopover";
import { StudioConversation } from "../StudioConversation";
import { addPageQuote, pageQuoteReference, pageQuoteSelection, type PageQuote } from "./conversation";
import { useStudioReference } from "../prompts";
import { studioReferenceMessage } from "@/lib/studioReferences";
import {
  captureSelection,
  pageSelectionReference,
  selectedText,
} from "@/lib/selectionComment";
import { useCallback, useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "@/lib/notifications";
import { apiURL } from "@/state/apiBase";
import { apiAuthenticationHeaders } from "@/state/apiTransport";
import { runtimeRequestHeaders } from "@/state/runtime";
import { useOverlayStore } from "@/state/overlayStore";
import { useI18n } from "@/i18n";
import { CrepeMarkdownEditor } from "@/components/markdown/CrepeMarkdownEditor";
import { DiffPanel } from "@/components/diff/DiffViewer";
import { Spinner } from "@/components/Spinner";
import { Button } from "@/components/ui/button";
import { exportStudioMarkdown } from "./exportMarkdown";
import { exportStudioPlainText } from "./exportPlainText";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/AppDialog";
import { LibraryFavoriteButton } from "@/components/workspace/LibraryFavoriteButton";
import { openExternalURL } from "@/lib/desktopBridge";
import { resolveMarkdownLink } from "@/lib/markdownLinks";
import { saveWidgetExport } from "@/lib/widgetExport";
import type { PageContent, StudioItem } from "@/contracts/studio";
import policy from "@/contracts/studio.json";
import { studioKeys, getStudioItem, renameStudioItem, invalidateStudioItems } from "../client";
import { getPage } from "@/studio/page/client";
import {
  changePageDraft,
  observePage,
  preserveAndLoadPage,
  savePageDraft,
  usePageDrafts,
} from "./drafts";

import { useArchiveStudioItem } from "../useArchiveStudioItem";
import { usePageEdits } from "./usePageEdits";

export function PageDetail({
  token,
  item,
  sessionID,
  favoriteSessionID,
  visible,
  onArchived,
}: {
  token: string;
  item: StudioItem;
  sessionID?: string;
  favoriteSessionID?: string;
  visible: boolean;
  onArchived?: () => void;
}) {
  const { t } = useI18n();
  const { nativeActions } = useClientCapabilities();
  const client = useQueryClient();
  const id = item.id;
  const page = useNativePageControls({ visible, standalone: !sessionID, title: item.name });
  const [conversationOpen, setConversationOpen] = useState(false);
  const [quotes, setQuotes] = useState<PageQuote[]>([]);
  const addReference = useStudioReference(sessionID);
  const content = useQuery({
    queryKey: studioKeys.content(id),
    queryFn: () => getPage(token, id),
    refetchOnWindowFocus: "always",
  });
  const draft = usePageDrafts((s) => s.drafts[id]);
  const editOperations = usePageEdits(token, id, visible, content.data);
  const activeEdits = editOperations.operations.filter((op) => op.state === "active");
  const completedEdit = editOperations.operations.find((op) => op.state === "committed" && op.revisionID);
  const aiEditing = useOverlayStore((state) =>
    Object.values(state.assistants).some(
      (turn) =>
        turn.status === "streaming" &&
        turn.parts.some((part) => {
          if (
            part.type !== "tool" ||
            currentPageToolName(part.name) !== "builtin_page_edit" ||
            part.phase !== "running"
          )
            return false;
          try {
            return JSON.parse(part.argsText).item_id === id;
          } catch {
            return false;
          }
        }),
    ),
  );
  const name = item.name;
  const [conflictDiff, setConflictDiff] = useState(false);
  const archive = useArchiveStudioItem(token);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (content.data) observePage(id, content.data, token, client);
  }, [id, content.data, draft?.saving]);
  useEffect(() => {
    if (!visible) return;
    const refresh = () => {
      void client.invalidateQueries({ queryKey: studioKeys.content(id) });
      void client.invalidateQueries({ queryKey: studioKeys.revisions(id) });
    };
    refresh();
    // Electron focus can change without a document visibilitychange event.
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [id, visible, client]);
  const imageSource = useCallback(
    async (path: string) => {
      if (!/^assets\/[a-f0-9]{64}\.(png|jpg|gif|webp)$/.test(path)) return undefined;
      const response = await fetch(
        apiURL(`/studio/items/${encodeURIComponent(id)}/${path}`),
        {
          headers: {
            ...apiAuthenticationHeaders(token),
            ...runtimeRequestHeaders(),
          },
        },
      );
      if (!response.ok) throw new Error(t("editor.imageFailed"));
      return URL.createObjectURL(await response.blob());
    },
    [id, token, t],
  );
  const upload = async (files: File[]) => {
    const paths: string[] = [];
    for (const file of files) {
      if (file.size > policy.maxAssetBytes)
        throw new Error(t("editor.imageTooLarge"));
      const response = await fetch(
        apiURL(`/studio/items/${encodeURIComponent(id)}/assets`),
        {
          method: "POST",
          headers: {
            ...apiAuthenticationHeaders(token),
            ...runtimeRequestHeaders(),
            "Content-Type": file.type,
          },
          body: file,
        },
      );
      if (!response.ok)
        throw new Error((await response.json()).error || t("editor.imageFailed"));
      paths.push((await response.json()).path);
    }
    return paths;
  };
  const action = async (run: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await run();
    } catch (error) {
      toast.error(String(error));
    } finally {
      setBusy(false);
    }
  };
  const body = draft?.body ?? content.data?.body ?? "";
  const save = () => savePageDraft(id, token, client);
  const exportPage = (plainText: boolean) => void action(async () => {
    const title = name.trim() || t("page.untitled");
    const filename = `${title.replace(/[\\/:*?"<>|]/g, "_")}.${plainText ? "txt" : "md"}`;
    const text = plainText ? exportStudioPlainText(title, body) : exportStudioMarkdown(title, body);
    await saveWidgetExport(filename, new TextEncoder().encode(text), plainText ? "text/plain;charset=utf-8" : "text/markdown;charset=utf-8");
  });
  const rename = (name: string, mode: "auto" | "manual" = "manual") => void action(async () => {
    const current = await getStudioItem(token, id);
    const updated = await renameStudioItem(token, current, name, mode);
    client.setQueryData(studioKeys.detail(id), updated);
    await invalidateStudioItems(client);
  });
  const toolbarLeading = <EditorFileMenu kind="page" name={name} visible={visible} disabled={!content.data || busy} archivePending={archive.isPending}
    onRename={rename} onFollowContent={item.nameMode === "manual" ? () => rename(name, "auto") : undefined}
    onExport={() => exportPage(false)} onExportPlainText={() => exportPage(true)} onExportPDF={nativeActions ? () => void page.exportPDF() : undefined}
    onArchive={() => archive.mutate(id, { onSuccess: onArchived })} />;
  const toolbarActions = <>
        <AIEditStatus active={activeEdits.length > 0} completed={!!completedEdit} busy={busy}
          undoDisabled={!!draft?.saving || !!draft?.conflict}
          onCancel={() => void action(() => Promise.all(activeEdits.map(op => editOperations.cancel(op.operationID))))}
          onUndo={() => void action(() => editOperations.undo(completedEdit!.revisionID!))}
          onDismiss={() => editOperations.dismiss(editOperations.operations.filter(op => op.state === "committed" && op.revisionID).map(op => op.revisionID!))} />
        {((!activeEdits.length && !completedEdit) || draft || busy) && <EditorSaveStatus draft={draft} loading={!content.data} busy={busy} aiEditing={aiEditing || activeEdits.length > 0} />}
        {(sessionID || favoriteSessionID) && (
          <LibraryFavoriteButton
            token={token}
            sessionID={(sessionID || favoriteSessionID)!}
            target={{ kind: "studio", savedItemID: id }}
          />
        )}
        <NativeHistoryPopover
          token={token}
          id={id}
          kind="page"
          revisionID={content.data?.revisionID}
          disabled={busy || !!draft?.saving || !!draft?.conflict}
          visible={visible}
        />
        {visible && <NativePageMenu controls={page} label={t("editor.more")} disabled={!content.data} />}
  </>;
  return (
    <section onPointerDownCapture={page.activate} onFocusCapture={page.activate} data-page={id} className="relative flex h-full min-h-0 flex-col">
      {!content.data && <EditorToolbar leading={toolbarLeading} actions={toolbarActions} />}
      {editOperations.error && <div role="alert" className="px-4 py-1 text-xs text-destructive">{t("editor.editStateUnavailable")}</div>}
      {draft?.conflict && (
        <div
          role="alert"
          data-page-conflict
          className="flex flex-wrap items-center gap-2 border-b bg-amber-500/10 px-4 py-2 text-sm"
        >
          <span className="flex-1">{t("page.conflict")}</span>
          <Button
            size="sm"
            variant="outline"
            onClick={() => setConflictDiff(true)}
          >
            {t("editor.diff")}
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={!!draft.saving || busy}
            onClick={() =>
              void action(() => preserveAndLoadPage(id, token, client))
            }
          >
            {t("editor.loadLatest")}
          </Button>
          <Button
            size="sm"
            disabled={!!draft.saving || busy}
            onClick={() =>
              void action(() => savePageDraft(id, token, client, true))
            }
          >
            {t("editor.keepMine")}
          </Button>
        </div>
      )}
      {draft?.error && (
        <div role="alert" className="px-4 py-2 text-sm text-destructive">
          {draft.error}{" "}
          <Button size="sm" variant="outline" onClick={() => void save()}>
            {t("editor.retry")}
          </Button>
        </div>
      )}
      {content.isLoading ? (
        <div className="flex flex-1 items-center justify-center">
          <Spinner />
        </div>
      ) : content.error ? (
        <p role="alert">{content.error.message}</p>
      ) : (
        content.data && (
          <div className="min-h-0 flex-1">
            <CrepeMarkdownEditor
              visible={visible}
              toolbarLeading={toolbarLeading}
              toolbarActions={toolbarActions}
              editing={editOperations.editing}
              pageControls={page.content}
              path={`studio/${id}`}
              value={body}
              blockHints={draft?.blockHints ?? (body === content.data.body ? storedPageBlockHints(content.data.structure) : undefined)}
              onChange={(value, _title, blockHints) =>
                changePageDraft(id, value, content.data!, token, client, content.data?.structure ? blockHints : undefined)
              }

              onSave={() => void save()}
              imageSource={imageSource}
              onUploadImages={upload}
              onOpenLink={(href) => {
                const link = resolveMarkdownLink(href);
                if (link.kind === "web" || link.kind === "external")
                  void openExternalURL(link.url);
              }}
              onReferenceSelection={(range) => {
                const selection = captureSelection(body, range);
                if (addReference) {
                  addReference(pageSelectionReference(selection, {
                    body, itemID: id, name: item.name,
                    revision: content.data?.body === body ? content.data.revisionID : undefined,
                  }));
                } else {
                  setQuotes((quotes) => addPageQuote(quotes, selection));
                  setConversationOpen(true);
                }
              }}
            />
          </div>
        )
      )}
      {!sessionID && <StudioConversation token={token} item={item} visible={visible}
        open={conversationOpen} setOpen={setConversationOpen}
        references={quotes.map((quote) => pageQuoteReference(quote, {
          body: quote.selection.body, itemID: id, name: item.name,
          revision: content.data?.body === quote.selection.body ? content.data.revisionID : undefined,
        }))}
        contextKey={JSON.stringify(quotes.map((quote) => quote.id))}
        onRemove={(quoteID) => setQuotes((quotes) => quotes.filter((quote) => quote.id !== quoteID))}
        onSent={(ids) => setQuotes((quotes) => quotes.filter((quote) => !ids.includes(quote.id)))}
        prepare={async (instruction, selectedReferences) => {
          if (usePageDrafts.getState().drafts[id]) await save();
          const latest = await getPage(token, id);
          if (usePageDrafts.getState().drafts[id]) throw new Error("studio.ai.saveFirst");
          const current = client.getQueryData<PageContent>(studioKeys.content(id));
          const references = selectedReferences.map((reference) => {
            if (reference.kind !== "page" || reference.itemID !== id) return reference;
            const selection = pageQuoteSelection(reference);
            if (selection ? current?.body !== selection.body || latest.body !== selection.body
              : !reference.revision || reference.revision !== latest.revisionID || selectedText(latest.body, reference) !== reference.selectedText)
              throw new Error("studio.conversation.selectionChanged");
            return { ...reference, revision: latest.revisionID };
          });
          return { text: studioReferenceMessage(instruction, references) };

        }} />}
      {conflictDiff && <Dialog open onOpenChange={setConflictDiff}>
        <DialogContent className="flex max-h-[85vh] flex-col sm:max-w-4xl">
          <DialogHeader>
            <DialogTitle>{t("editor.diff")}</DialogTitle>
            <DialogDescription>{t("editor.diffHint")}</DialogDescription>
          </DialogHeader>
          <div className="h-[60vh] min-h-0 overflow-hidden">
            <DiffPanel path="page.md"
              oldValue={exportStudioMarkdown(item.name, content.data?.body ?? "")}
              newValue={exportStudioMarkdown(name, body)}
            />
          </div>
        </DialogContent>
      </Dialog>}


    </section>
  );
}
