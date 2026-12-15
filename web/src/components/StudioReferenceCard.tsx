import { FileText, Sheet, PanelsTopLeft, Quote, X } from "lucide-react";
import { composerAttachmentRemoveStateClassName } from "@/components/composerControlStyles";
import { useI18n } from "@/i18n";
import { projectReferenceRangeLabel } from "@/lib/projectReferences";
import { studioReferenceLabel, type StudioReference } from "@/lib/studioReferences";
import { cn } from "@/lib/utils";

export function StudioReferenceCard({ reference, onRemove }: { reference: StudioReference; onRemove?: () => void }) {
  const { t } = useI18n();
  const isTranscript = reference.kind === "transcript";
  const label = studioReferenceLabel(reference);
  const isPage = reference.kind === "page";
  const Icon = isTranscript ? Quote : reference.kind === "widget" ? PanelsTopLeft : isPage ? FileText : Sheet;
  const range = isTranscript ? undefined : reference.kind === "widget" ? reference.selectedText
    : isPage ? projectReferenceRangeLabel(reference)
    : "row" in reference ? t("studio.reference.row", { row: reference.row.rowNumber })
    : reference.cell ? t("studio.reference.cell", { row: reference.cell.rowNumber, column: reference.columnName }) : reference.columnName;
  const quote = isPage ? reference.selectedText : "cell" in reference ? reference.cell?.selectedText : undefined;
  return (
    <div data-studio-reference={reference.id} title={[label, range, quote].filter(Boolean).join("\n")}
      className={cn(
        "relative inline-flex h-10 max-w-full items-center gap-1.5 pl-2.5 text-sm whitespace-nowrap",
        onRemove ? "rounded-lg border border-border/70 bg-card pr-7 shadow-sm" : "pudding-transcript-card pr-2.5",
      )}>
      <Icon className="size-4 shrink-0 text-muted-foreground" data-icon-weight="subtle" />
      <span className={cn("min-w-0 truncate font-medium leading-5 text-foreground", isTranscript && "max-w-72")}>{label}</span>
      {range && <span className="max-w-40 shrink-0 truncate text-xs text-muted-foreground">{range}</span>}
      {onRemove && <button aria-label={t(isTranscript ? "composer.removeQuote" : "composer.removeProjectReference")} type="button" onClick={onRemove}
        className={cn("absolute top-3 right-2 grid size-4 place-items-center rounded-full bg-foreground text-background shadow-sm after:absolute after:-inset-1 focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none", composerAttachmentRemoveStateClassName)}>
        <X className="size-2.5" />
      </button>}
    </div>
  );
}
