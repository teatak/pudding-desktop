import { FileText, Sheet, PanelsTopLeft, Quote, X } from "lucide-react";
import { composerAttachmentChipClassName, composerAttachmentChipRemoveClassName } from "@/components/composerControlStyles";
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
      className={onRemove ? composerAttachmentChipClassName : "pudding-transcript-card inline-flex h-10 max-w-full items-center gap-1.5 rounded-full px-2.5 text-sm whitespace-nowrap"}>
      <Icon className="size-4 shrink-0 text-muted-foreground" data-icon-weight="subtle" />
      <span className={cn("min-w-0 truncate font-medium leading-5 text-foreground", isTranscript && "max-w-72")}>{label}</span>
      {range && <span className="max-w-40 shrink-0 truncate text-xs text-muted-foreground">{range}</span>}
      {onRemove && <button aria-label={t(isTranscript ? "composer.removeQuote" : "composer.removeProjectReference")} type="button" onClick={onRemove}
        className={composerAttachmentChipRemoveClassName}>
        <X className="size-2.5" />
      </button>}
    </div>
  );
}
