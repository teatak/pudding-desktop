import { MessageDeliveryFailure } from "@/components/MessageDeliveryFailure";
import { readStudioReferenceMessage, studioReferenceLabel } from "@/lib/studioReferences";
import { readSessionCollaborationMessage } from "@/lib/sessionCollaborationMessage";
import { DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors, type Modifier } from "@dnd-kit/core";
import { SortableContext, arrayMove, defaultAnimateLayoutChanges, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy, type AnimateLayoutChanges } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { ArrowRight, FileText, GripVertical, Pencil, Trash2 } from "@/components/icons";
import { Spinner } from "@/components/Spinner";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useI18n } from "@/i18n";
import { attachmentResourceURL } from "@/lib/attachmentURL";
import { primaryShortcut } from "@/lib/keyboardShortcuts";
import { cn } from "@/lib/utils";
import { useOverlayStore, type PendingUserMessage } from "@/state/overlayStore";
import {useEffect, useRef, type ReactNode, type RefObject} from "react";
import {useQueuedInputRevealStore} from "@/state/queuedInputRevealStore";

type Props = {
  headSteerRef: RefObject<HTMLButtonElement | null>;
  showHeadSteerShortcut: boolean;
  sessionID: string;
  inputs: PendingUserMessage[];
  persistedIDs: Set<string>;
  busy: boolean;
  reordering: boolean;
  editingID?: string;
  token: string;
  turnID?: string;
  onEdit: (id: string) => void;
  onDelete: (id: string) => void;
  onSteer: (input: PendingUserMessage, turnID: string) => void;
  onReorder: (ids: string[]) => void;
};

// Transformed rows contribute to scrollable overflow. Keep the active row on
// the vertical axis and inside its viewport; edge auto-scroll still handles
// queues longer than the viewport without growing the scrollable content.
const constrainQueueDrag: Modifier = ({ transform, draggingNodeRect, scrollableAncestorRects }) => {
  const viewport = scrollableAncestorRects[0];
  return {
    ...transform,
    x: 0,
    y: draggingNodeRect && viewport
      ? Math.min(viewport.bottom - draggingNodeRect.bottom, Math.max(viewport.top - draggingNodeRect.top, transform.y))
      : transform.y,
  };
};
const queueDragModifiers = [constrainQueueDrag];
// Keep neighbour displacement during sorting, but commit the order without
// replaying a layout animation after the pointer/keyboard drag ends.
const animateQueueLayoutChanges: AnimateLayoutChanges = (args) => args.isSorting && defaultAnimateLayoutChanges(args);

export function ComposerQueue(props: Props) {
  const { t } = useI18n();
  const container = useRef<HTMLElement>(null);
  const reveal = useQueuedInputRevealStore(state => state.pending[props.sessionID]);
  useEffect(() => {
    if (!reveal) return;
    const row = Array.from(container.current?.querySelectorAll<HTMLElement>("[data-queued-input]") || []).find(row => row.dataset.queuedInput === reveal.clientMessageID);
    if (!row) return;
    row.scrollIntoView({block: "nearest"});
    row.setAttribute("data-transcript-turn-reveal", "true");
    const timer = window.setTimeout(() => {
      row.removeAttribute("data-transcript-turn-reveal");
      useQueuedInputRevealStore.getState().consume(props.sessionID, reveal.serial);
    }, 2000);
    return () => {window.clearTimeout(timer);row.removeAttribute("data-transcript-turn-reveal");};
  }, [reveal, props.sessionID, props.inputs]);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));
  if (!props.inputs.length) return null;
  const ids = props.inputs.map((input) => input.clientMessageID);
  const sortable = !props.busy && !props.editingID && props.inputs.every((input) => props.persistedIDs.has(input.clientMessageID) && input.status !== "steering");
  return (
    <section ref={container} aria-label={t("composer.queueTitle")} className={cn("@container relative mx-2 -mb-2 rounded-t-2xl border border-b-0 border-border/80 bg-card/95 backdrop-blur-md shadow-xs px-1 pt-0.5 pb-2", props.reordering && "[&_button:disabled]:opacity-100")} data-composer-queue>
      <DndContext sensors={sensors} modifiers={queueDragModifiers} collisionDetection={closestCenter} onDragEnd={({ active, over }) => {
        if (sortable && over && active.id !== over.id) props.onReorder(arrayMove(ids, ids.indexOf(String(active.id)), ids.indexOf(String(over.id))));
      }}>
        <SortableContext items={ids} strategy={verticalListSortingStrategy}>
          <div className="max-h-40 overflow-x-hidden overflow-y-auto overscroll-contain px-1 py-0.5">
            {props.inputs.map((input) => <QueueRow key={input.clientMessageID} {...props} input={input} sortable={sortable && ids.length > 1} />)}
          </div>
        </SortableContext>
      </DndContext>
    </section>
  );
}

function QueueRow({ input, sortable, ...props }: Props & { input: PendingUserMessage; sortable: boolean }) {
  const { t } = useI18n();
  const id = input.clientMessageID;
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id, disabled: !sortable, animateLayoutChanges: animateQueueLayoutChanges });
  const locked = props.busy || Boolean(props.editingID) || !props.persistedIDs.has(id) || input.status === "steering";
  const isHead = input === props.inputs[0];
  const canSteer = !locked && input.status === "queued";
  const attachments = (input.parts || []).filter((part) => part.type === "attachment");
  const collaboration = readSessionCollaborationMessage(input);
  const sourceLabel = collaboration && t("transcript.collaborationSource", { title: collaboration.sourceTitle.trim() || collaboration.sourceSessionID });
  const studioInput = readStudioReferenceMessage(collaboration?.prompt ?? input.text);
  const title = [studioInput.text, ...studioInput.references.map(studioReferenceLabel)].filter(Boolean).join(" · ") || attachments.map((part) => part.name).join(", ") || (input.parts || []).flatMap((part) => part.type === "local_folder" || part.type === "project_reference" ? [part.path] : []).join(", ");
  return (
    <div ref={setNodeRef} style={{ transform: CSS.Transform.toString(transform), transition }} className={cn("relative flex min-w-0 items-center gap-1 rounded-lg px-1 transition-colors hover:bg-interactive-hover", isDragging && "z-10 bg-popover shadow-md", props.editingID === id && "bg-interactive-selected hover:bg-interactive-selected")} data-queued-input={id}>
      {/* Queue acknowledgements briefly lock sorting, but must not flash every grip. */}
      <button ref={setActivatorNodeRef} type="button" {...attributes} {...listeners} disabled={!sortable} aria-label={t("composer.queueDrag")} className="pudding-round-action flex size-7 shrink-0 touch-none items-center justify-center text-muted-foreground outline-none enabled:cursor-grab focus-visible:ring-2 focus-visible:ring-ring active:cursor-grabbing">
        <GripVertical className="size-3.5" />
      </button>
      {attachments.slice(0, 2).map((part) => part.mime.startsWith("image/") ? <img key={part.id} alt={part.name} src={attachmentResourceURL(part, props.token)} className="size-6 shrink-0 rounded border border-border object-cover" /> : <FileText key={part.id} aria-label={part.name} className="size-4 shrink-0 text-muted-foreground" />)}
      {attachments.length > 2 ? <span className="text-xs text-muted-foreground">+{attachments.length - 2}</span> : null}
      <span className="min-w-0 flex-1 px-1" title={sourceLabel ? `${sourceLabel}\n${title}` : title}>
        <span className="block truncate text-sm">{title}</span>
        {sourceLabel ? <span data-session-collaboration-source className="block truncate text-xs text-muted-foreground">{sourceLabel}</span> : null}
      </span>
      {input.failure ? <MessageDeliveryFailure token={props.token} input={input} /> : input.status === "steering" ? <span className="inline-flex items-center gap-1 text-xs text-muted-foreground"><Spinner className="size-3.5" />{t("composer.queueSteering")}</span> : input.status === "editing" ? <span className="text-xs text-muted-foreground">{t("composer.queueEditing")}</span> : null}
      {!input.failure && props.turnID ? <QueueAction
        buttonRef={isHead ? props.headSteerRef : undefined}
        label={t("transcript.guideQueued")}
        shortcut={isHead && canSteer && props.showHeadSteerShortcut ? primaryShortcut("Enter") : undefined}
        disabled={!canSteer}
        onClick={() => props.onSteer(input, props.turnID!)}
      ><ArrowRight /></QueueAction> : null}
      {!input.failure && <QueueAction label={t("transcript.editQueued")} disabled={locked} onClick={() => props.onEdit(id)}><Pencil /></QueueAction>}
      <QueueAction label={t("transcript.cancelQueued")} disabled={input.failure ? props.busy : locked} onClick={() => props.persistedIDs.has(id) ? props.onDelete(id) : useOverlayStore.getState().removePendingUser(props.sessionID, id)}><Trash2 /></QueueAction>
    </div>
  );
}

function QueueAction({ buttonRef, label, shortcut, disabled, onClick, children }: {
  buttonRef?: RefObject<HTMLButtonElement | null>;
  label: string;
  shortcut?: ReturnType<typeof primaryShortcut>;
  disabled: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return <Tooltip>
    <TooltipTrigger asChild>
      <Button ref={buttonRef} type="button" variant="ghost" size="icon" className="pudding-round-action size-7 shrink-0 text-muted-foreground [&_svg]:size-3.5" aria-label={label} aria-keyshortcuts={shortcut?.aria} disabled={disabled} onClick={onClick}>{children}</Button>
    </TooltipTrigger>
    <TooltipContent className="flex items-center gap-2">
      {label}{shortcut && <kbd>{shortcut.label}</kbd>}
    </TooltipContent>
  </Tooltip>;
}
