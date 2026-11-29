import { AIEditStatus } from "@/components/editor/AIEditStatus";
import { newClientID } from "@/lib/id";
import { StudioToolbar } from "./StudioToolbar";
import { currentContentToolName } from "@/lib/contentToolCompat";
import { NativePageMenu, useNativePageControls } from "./NativePageControls";
import { NativeHistoryPopover } from "./NativeHistoryPopover";
import { StudioConversation } from "./StudioConversation";
import { useConversationReferences } from "./useConversationReferences";
import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useRouter } from "@tanstack/react-router";
import { toast } from "@/lib/notifications";
import type { StudioItem, SheetContent } from "@/contracts/studio";
import policy from "@/contracts/studio.json";
import { useOverlayStore } from "@/state/overlayStore";
import { useI18n } from "@/i18n";
import { saveWidgetExport } from "@/lib/widgetExport";
import { Button } from "@/components/ui/button";
import { StudioTitleInput } from "./StudioTitleInput";
import { Spinner } from "@/components/Spinner";
import { LibraryFavoriteButton } from "@/components/workspace/LibraryFavoriteButton";
import {
  AppDropdownMenuItem,
} from "@/components/AppMenu";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogCancel,
  AlertDialogAction,
} from "@/components/ConfirmationDialog";
import {
  getSheet,
  readSheetRevision,
  writeSheet,
  invalidateStudioItems,
  studioKeys,
} from "./client";
import {
  discardSheetDraft,
  editSheetCell,
  enqueueSheetOperations,
  projectSheet,
  saveSheetDraft,
  sheetExportBody,
  useSheetDrafts,
} from "./sheetDrafts";
import { createNativeItem, nativeImportIntent } from "./nativeCreation";
import { importCSV, toCSV } from "./sheetModel";
import { SheetEditor } from "./SheetEditor";
import { sheetReference, prepareSheetReferences } from "./sheetSelection";
import { studioReferenceMessage } from "@/lib/studioReferences";
import { useStudioReference } from "./prompts";

import { useArchiveStudioItem } from "./useArchiveStudioItem";
import { useStudioItemName } from "./useStudioItemName";

export function SheetDetail({
  token,
  item,
  favoriteSessionID,
  sessionID,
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
  const client = useQueryClient();
  const navigate = useNavigate();
  const router = useRouter();
  const importAttempt = useRef(0);
  const id = item.id;
  const page = useNativePageControls({ visible, standalone: !sessionID, title: item.name });
  const conversation = useConversationReferences();
  const addReference = useStudioReference(sessionID) ?? conversation.add;
  const content = useQuery({
    queryKey: studioKeys.content(id),
    queryFn: () => getSheet(token, id),
    refetchOnWindowFocus: "always",
  });
  const draft = useSheetDrafts((s) => s.drafts[id]);
  const title = useStudioItemName(token, item);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<"discard">();
  const archive = useArchiveStudioItem(token);
  const file = useRef<HTMLInputElement>(null);
  const aiEditing = useOverlayStore((s) =>
    Object.values(s.assistants).some(
      (turn) =>
        turn.status === "streaming" &&
        turn.parts.some((part) => {
          if (
            part.type !== "tool" ||
            part.phase !== "running" ||
            currentContentToolName(part.name) !== "builtin_sheet_edit"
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
  const [dismissedEdits, setDismissedEdits] = useState(new Set<string>());
  const revisionID = content.data?.revisionID;
  const revision = useQuery({
    queryKey: [...studioKeys.revisions(id), revisionID],
    queryFn: () => readSheetRevision(token, id, revisionID!),
    enabled: visible && !!revisionID,
  });
  const completedEdit = revision.data?.revision.author?.kind === "session" && !dismissedEdits.has(revision.data.revision.hash)
    ? revision.data.revision : undefined;
  const dismissEdit = () => setDismissedEdits(previous => new Set([...previous, completedEdit!.hash]));
  const undoEdit = async () => {
    const target = completedEdit!.hash;
    if (useSheetDrafts.getState().drafts[id]) await saveSheetDraft(id, token, client);
    if (useSheetDrafts.getState().drafts[id]) throw new Error(t("studio.ai.saveFirst"));
    await writeSheet(token, id, { clientRequestID: newClientID(), undoRevision: target });
    setDismissedEdits(previous => new Set([...previous, target]));
    await client.invalidateQueries({ queryKey: studioKeys.detail(id) });
  };
  useEffect(() => {
    if (!visible) return;
    const refresh = () => {
      void client.invalidateQueries({ queryKey: studioKeys.content(id) });
      void client.invalidateQueries({ queryKey: studioKeys.revisions(id) });
    };
    refresh();
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [id, visible, client]);
  const action = async (run: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await run();
    } catch (error) {
      toast.error(t((error as Error).message));
    } finally {
      setBusy(false);
    }
  };
  const save = () => saveSheetDraft(id, token, client);
  const { body, projectionError } = useMemo(() => {
    if (!content.data) return {};
    try {
      return { body: projectSheet(content.data) };
    } catch (error) {
      return {
        body: content.data.body,
        projectionError: (error as Error).message,
      };
    }
  }, [content.data, draft?.operations]);
  const titleControl = (<StudioTitleInput
          data-sheet-title
          aria-label={t("sheet.title")}
          value={title.name}
          onChange={(e) => title.setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") e.currentTarget.blur();
          }}
          onBlur={() => { void action(title.save); }}
        />);
  const error = draft?.error ?? (!draft?.saving ? projectionError : undefined);
  return (
    <section
      data-native-sheet={id}
      onPointerDownCapture={page.activate}
      onFocusCapture={page.activate}
      className="relative flex h-full min-h-0 flex-col"
      onKeyDownCapture={(event) => {
        if (
          (event.metaKey || event.ctrlKey) &&
          event.key.toLowerCase() === "s"
        ) {
          event.preventDefault();
          void save();
        }
      }}
    >
      <StudioToolbar><div className="flex h-11 shrink-0 items-center gap-2 border-b border-[var(--workspace-border)] bg-[var(--workspace-content-toolbar-background)] px-3">
        {sessionID && titleControl}
        <AIEditStatus active={aiEditing} completed={!!completedEdit} busy={busy}
          undoDisabled={!!draft?.saving} onUndo={() => void action(undoEdit)} onDismiss={dismissEdit} />
        <span
          data-sheet-save-state
          className="whitespace-nowrap text-xs text-muted-foreground"
          hidden={(aiEditing || !!completedEdit) && !draft}
        >
          {t(
            aiEditing
              ? "editor.aiEditing"
              : draft?.saving
                ? "editor.saving"
                : draft
                  ? "editor.unsaved"
                  : "editor.saved",
          )}
        </span>
        {favoriteSessionID && (
          <LibraryFavoriteButton
            token={token}
            sessionID={favoriteSessionID}
            target={{ kind: "studio", savedItemID: id }}
          />
        )}
        <NativeHistoryPopover
          token={token}
          id={id}
          kind="sheet"
          revisionID={content.data?.revisionID}
          disabled={busy || !!draft?.saving}
          visible={visible}
        />
        <NativePageMenu controls={page} label={t("editor.more")} disabled={!content.data}>
            <AppDropdownMenuItem
              data-sheet-export
              disabled={!body?.columns.length || !!draft?.saving || busy}
              onClick={() =>
                void action(() =>
                  saveWidgetExport(
                    `${item.name.replace(/[\\/:*?"<>|]/g, "_")}.csv`,
                    new TextEncoder().encode(
                      toCSV(sheetExportBody(id, client)),
                    ),
                  ),
                )
              }
            >
              {t("sheet.export")}
            </AppDropdownMenuItem>
            <AppDropdownMenuItem
              data-sheet-import-menu
              disabled={busy}
              onClick={() => file.current?.click()}
            >
              {t("sheet.import")}
            </AppDropdownMenuItem>
            <AppDropdownMenuItem disabled={archive.isPending} onClick={() => archive.mutate(id, { onSuccess: onArchived })}>
              {t("studio.archive")}
            </AppDropdownMenuItem>
        </NativePageMenu>
        <input
          ref={file}
          data-sheet-import
          type="file"
          accept=".csv,text/csv"
          className="hidden"
          onChange={(event) => {
            const selected = event.target.files?.[0];
            event.target.value = "";
            if (!selected) return;
            const location = router.state.location, attempt = ++importAttempt.current;
            void action(async () => {
              if (selected.size > policy.maxSheetBytes)
                throw new Error("sheet.error.size");
              const source = new TextDecoder("utf-8", { fatal: true }).decode(await selected.arrayBuffer());
              const sheet = await createNativeItem(client, token, nativeImportIntent(`sheet:${id}`, selected.name, source), () => ({
                kind: "sheet", name: selected.name.replace(/\.csv$/i, "") || t("sheet.untitled"), body: importCSV(source),
              }));
              client.setQueryData(studioKeys.detail(sheet.id), sheet);
              await invalidateStudioItems(client);
              if (attempt !== importAttempt.current || router.state.location !== location) return;
              await navigate({
                to: "/",
                search: { view: "studio", item: sheet.id },
              });
            });
          }}
        />
      </div></StudioToolbar>
      {!sessionID && <div className="px-4 py-3">{titleControl}</div>}
      {error && (
        <div
          data-sheet-error
          role="alert"
          className="flex items-center gap-2 border-b px-4 py-2 text-sm text-destructive"
        >
          <span className="flex-1">{t(error)}</span>
          <Button
            size="sm"
            variant="outline"
            disabled={!!draft?.saving}
            onClick={() => void save()}
          >
            {t("editor.retry")}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            disabled={!!draft?.saving}
            onClick={() => setConfirm("discard")}
          >
            {t("sheet.discard")}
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
        body && (
          <SheetEditor
            pageControls={page.content}
            id={id}
            body={body}
            onSelectRow={(rowID, rowNumber) => {
              addReference({ kind: "sheet", itemID: id, name: item.name, row: { rowID, rowNumber } });
            }}
            onSelectColumn={(column, selection) => {
              addReference(sheetReference(item, column, selection, draft ? undefined : content.data?.revisionID));
            }}
            saving={!!draft?.saving || busy}
            edit={(rowID, columnID, text) =>
              editSheetCell(id, rowID, columnID, text, token, client)
            }
            apply={(ops) => enqueueSheetOperations(id, ops, token, client)}
          />
        )
      )}

      {!sessionID && <StudioConversation token={token} item={item} visible={visible}
        open={conversation.open} setOpen={conversation.setOpen} references={conversation.references}
        contextKey={JSON.stringify(conversation.references)} onRemove={conversation.remove} onSent={conversation.sent}
        prepare={async (instruction, selectedReferences) => {
          if (useSheetDrafts.getState().drafts[id]) await save();
          if (useSheetDrafts.getState().drafts[id]) throw new Error("studio.ai.saveFirst");
          const latest = await getSheet(token, id);
          if (useSheetDrafts.getState().drafts[id]) throw new Error("studio.ai.saveFirst");
          const current = client.getQueryData<SheetContent>(studioKeys.content(id));
          if (!current) throw new Error("selectionComment.changed");
          const references = selectedReferences.map((reference) => reference.kind === "sheet" && reference.itemID === id
            ? prepareSheetReferences([reference], current, latest)[0] : reference);
          return { text: studioReferenceMessage(instruction, references) };
        }}
      />}
      <AlertDialog
        open={!!confirm}
        onOpenChange={(open) => {
          if (!open) setConfirm(undefined);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("sheet.discard")}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t("sheet.discardHint")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={busy || !!draft?.saving}
              data-sheet-confirm
              onClick={(event) => {
                event.preventDefault();
                void action(async () => {
                  discardSheetDraft(id);
                  setConfirm(undefined);
                });
              }}
            >
              {t("sheet.discard")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
