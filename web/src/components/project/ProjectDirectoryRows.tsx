import { closestCenter, DndContext, KeyboardSensor, MeasuringStrategy, PointerSensor, useSensor, useSensors } from "@dnd-kit/core";
import { arrayMove, defaultAnimateLayoutChanges, SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy, type AnimateLayoutChanges } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { FolderClosed, GripVertical, X } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useI18n } from "@/i18n";
import { pathBasename } from "@/lib/displayPath";
import { cn } from "@/lib/utils";

// A button move doesn't update dnd-kit's last drag index, so returning to
// that index must still animate. Keep the default behavior for actual drags.
const animateDirectoryMove: AnimateLayoutChanges = (args) => !args.wasDragging || defaultAnimateLayoutChanges(args);

export function ProjectDirectoryRows({ paths, disabled, onChange }: {
  paths: string[];
  disabled: boolean;
  onChange: (paths: string[]) => void;
}) {
  const { t } = useI18n();
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  return (
    <DndContext
      collisionDetection={closestCenter}
      measuring={{ droppable: { strategy: MeasuringStrategy.Always } }}
      sensors={sensors}
      onDragEnd={({ active, over }) => {
        if (!over || active.id === over.id) return;
        const from = paths.indexOf(String(active.id));
        const to = paths.indexOf(String(over.id));
        if (from >= 0 && to >= 0) onChange(arrayMove(paths, from, to));
      }}
    >
      <SortableContext items={paths} strategy={verticalListSortingStrategy}>
        <ol aria-label={t("project.folders")}>
          {paths.map((path, index) => (
            <DirectoryRow
              key={path}
              path={path}
              multiple={paths.length > 1}
              primary={index === 0}
              disabled={disabled}
              onMakePrimary={() => onChange(arrayMove(paths, index, 0))}
              onRemove={() => onChange(paths.filter((entry) => entry !== path))}
            />
          ))}
        </ol>
      </SortableContext>
    </DndContext>
  );
}

function DirectoryRow({ path, multiple, primary, disabled, onMakePrimary, onRemove }: {
  path: string;
  multiple: boolean;
  primary: boolean;
  disabled: boolean;
  onMakePrimary: () => void;
  onRemove: () => void;
}) {
  const { t } = useI18n();
  const name = pathBasename(path);
  const { attributes, listeners, setActivatorNodeRef, setNodeRef, isDragging, transform, transition } = useSortable({
    id: path,
    disabled: disabled || !multiple,
    animateLayoutChanges: animateDirectoryMove,
  });
  // Reordering can reuse positions measured during the dialog's opening zoom.
  const rowTransform = transform && !isDragging ? { ...transform, x: 0 } : transform;
  return (
    <li
      ref={setNodeRef}
      data-project-directory={path}
      className={cn("relative flex min-w-0 items-center gap-2 border-b px-3 py-2 motion-reduce:transition-none!", isDragging && "z-10 bg-card shadow-sm")}
      style={{ transform: CSS.Translate.toString(rowTransform), transition }}
    >
      {multiple ? (
        <Button
          {...attributes}
          {...listeners}
          ref={setActivatorNodeRef}
          aria-label={t("project.reorderDirectory").replace("{name}", path)}
          className="touch-none cursor-grab text-muted-foreground active:cursor-grabbing"
          disabled={disabled}
          size="icon-sm"
          type="button"
          variant="ghost"
        >
          <GripVertical />
        </Button>
      ) : <FolderClosed className="size-4 shrink-0 text-muted-foreground" />}
      <Tooltip>
        <TooltipTrigger asChild>
          <span tabIndex={0} className="selectable-text min-w-0 flex-1 rounded-sm text-sm wrap-anywhere outline-none focus-visible:ring-2 focus-visible:ring-ring">
            {name}
          </span>
        </TooltipTrigger>
        <TooltipContent align="start" className="max-w-[min(32rem,var(--radix-tooltip-content-available-width))]">
          <span dir="ltr" className="min-w-0 wrap-anywhere">{path}</span>
        </TooltipContent>
      </Tooltip>
      {multiple && (primary ? (
        <span className="shrink-0 rounded-md border px-2 py-0.5 text-xs text-muted-foreground">
          {t("project.primaryDirectory")}
        </span>
      ) : (
        <Button
          className="h-7 px-2.5 text-muted-foreground hover:border-border hover:bg-interactive-hover hover:text-foreground focus-visible:bg-interactive-hover focus-visible:text-foreground active:bg-interactive-pressed dark:hover:bg-interactive-hover"
          data-project-make-primary
          disabled={disabled}
          size="xs"
          type="button"
          variant="ghost"
          onClick={onMakePrimary}
        >
          {t("project.makePrimaryDirectory")}
        </Button>
      ))}
      <Button
        aria-label={t("project.removeDirectory").replace("{name}", name)}
        disabled={disabled}
        size="icon-xs"
        type="button"
        variant="ghost"
        onClick={onRemove}
      >
        <X />
      </Button>
    </li>
  );
}
