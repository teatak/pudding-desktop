import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import type { StudioItem } from "@/contracts/studio";
import { useI18n } from "@/i18n";
import { isReferenceSelectionShortcut, referenceSelectionShortcut, shortcutKeycapClassName } from "@/lib/keyboardShortcuts";
import { studioReferenceMessage, type StudioReferenceInput } from "@/lib/studioReferences";
import { widgetPage } from "./pageControls";
import { useStudioReference } from "./prompts";
import { StudioConversation } from "./StudioConversation";
import { registerStudioWidgetSession } from "./interactionRuntime";
import { useConversationReferences } from "./useConversationReferences";

const selectionSchema = z.object({
  text: z.string().min(1).max(50000),
  x: z.number().finite().nonnegative(),
  y: z.number().finite().nonnegative(),
  viewportWidth: z.number().finite().positive(),
  viewportHeight: z.number().finite().positive(),
});
type Selection = { text?: string; anchor: DOMRect; revision: string };

// The host supplies the exact displayed revision and session; the guest supplies
// only a user-selected quotation. It is not a source-code range or a live value.
export function WidgetAskPudding({ token, item, revision, identity, sessionID, visible, available }: {
  token: string; item: StudioItem; revision: string; identity: string;
  sessionID?: string; visible: boolean; available: boolean;
}) {
  const { t } = useI18n();
  const addReference = useStudioReference(sessionID);
  const [selection, setSelection] = useState<Selection>();
  const conversation = useConversationReferences();
  const pageSessionID = sessionID ?? "library";
  const registerSession = useCallback((id: string) => registerStudioWidgetSession(item.id, id), [item.id]);
  useEffect(() => {
    if (!visible || !available) return;
    const receive = (event: Event) => {
      const detail = (event as CustomEvent).detail;
      if (detail.identity !== identity || detail.sessionID !== pageSessionID) return;
      const parsed = selectionSchema.safeParse(detail.selection);
      const guest = widgetPage(identity, pageSessionID);
      if (!parsed.success || !guest) return setSelection(undefined);
      const data = parsed.data;
      const rect = guest.getBoundingClientRect();
      const x = rect.left + Math.min(data.x, data.viewportWidth) * rect.width / data.viewportWidth;
      const y = rect.top + Math.min(data.y, data.viewportHeight) * rect.height / data.viewportHeight;
      setSelection({ text: data.text, revision, anchor: new DOMRect(
        Math.max(rect.left + 8, Math.min(x, rect.right - 144)),
        Math.max(rect.top + 8, Math.min(y + 4, rect.bottom - 36)), 0, 0,
      ) });
    };
    const clear = () => setSelection(undefined);
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") clear(); };
    window.addEventListener("pudding:widget:selection", receive);
    window.addEventListener("resize", clear);
    window.addEventListener("scroll", clear, true);
    document.addEventListener("pointerdown", clear);
    document.addEventListener("keydown", escape);
    return () => {
      setSelection(undefined);
      window.removeEventListener("pudding:widget:selection", receive);
      window.removeEventListener("resize", clear);
      window.removeEventListener("scroll", clear, true);
      document.removeEventListener("pointerdown", clear);
      document.removeEventListener("keydown", escape);
    };
  }, [visible, available, identity, revision, pageSessionID]);
  const label = t("project.browserReferenceSelectionShort");
  const referenceShortcut = referenceSelectionShortcut();
  const referenceFor = useCallback((request: Selection): StudioReferenceInput => ({
    kind: "widget", itemID: item.id, name: item.name,
    revision: request.revision, ...(request.text ? { selectedText: request.text } : {}),
  }), [item.id, item.name]);
  const submitSelection = useCallback((request: Selection) => {
    if (addReference) addReference(referenceFor(request));
    else conversation.add(referenceFor(request));
    setSelection(undefined);
  }, [addReference, conversation, referenceFor]);
  useEffect(() => {
    if (!visible || !selection) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (!isReferenceSelectionShortcut(event)) return;
      event.preventDefault();
      submitSelection(selection);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [visible, selection, submitSelection]);
  return <>
    {visible && selection && createPortal(
      <Button data-widget-selection-ask variant="secondary" size="sm"
        aria-keyshortcuts={referenceShortcut.aria}
        className="pudding-round-action no-drag-region fixed z-30 shadow-md"
        style={{ left: selection.anchor.x, top: selection.anchor.y }}
        onPointerDown={(event) => { event.preventDefault(); event.stopPropagation(); }}
        onClick={() => submitSelection(selection)}>
        <span>{label}</span>
        <kbd className={shortcutKeycapClassName}>{referenceShortcut.label}</kbd>
      </Button>, document.body,
    )}
    {!sessionID && <StudioConversation token={token} item={item} visible={visible}
      registerSession={registerSession}
      open={conversation.open} setOpen={conversation.setOpen} references={conversation.references}
      contextKey={JSON.stringify([conversation.references, conversation.references.length ? undefined : revision])}
      onRemove={conversation.remove} onSent={conversation.sent}
      prepare={async (instruction, selectedReferences) => ({ text: studioReferenceMessage(instruction, selectedReferences) })}
    />}
  </>;
}
