import { memo, useMemo } from "react";
import { HighlightedCode } from "@/components/transcript/HighlightedCode";
import { useI18n } from "@/i18n";
import { inlineDiffParts, parseUnifiedDiffFiles, type UnifiedDiffFile } from "@/lib/unifiedDiff";
import { cn } from "@/lib/utils";
import { useTheme } from "@/theme/theme";
import { diffColors } from "./diffColors";
import { DiffLineCounts } from "./DiffLineCounts";

const diffSectionClassName = "-mx-2 -mb-2 overflow-hidden border-t border-transcript-divider first:-mt-2 first:border-t-0";

export const InlinePatchDiff = memo(function InlinePatchDiff({
  patch,
  selectedPath,
  showHeader = true,
  truncated = false,
}: {
  patch: string | UnifiedDiffFile[];
  selectedPath?: string;
  showHeader?: boolean;
  truncated?: boolean;
}) {
  const { t } = useI18n();
  const { resolved } = useTheme();
  const colors = diffColors[resolved];
  const files = useMemo(() => typeof patch === "string" ? parseUnifiedDiffFiles(patch) : patch, [patch]);
  const activeFile = useMemo(() => {
    if (files.length === 0) return null;
    if (!selectedPath) return files[0];
    return files.find((file) => file.path === selectedPath || file.oldPath === selectedPath) ?? null;
  }, [files, selectedPath]);
  const parts = useMemo(() => activeFile && inlineDiffParts(activeFile.hunks), [activeFile]);

  const raw = activeFile?.rawPatch ?? (typeof patch === "string" && !files.length ? patch : "");
  if (raw && !activeFile?.hunks.length) {
    return (
      <div className={diffSectionClassName}>
        <div className="max-h-80 overflow-auto px-3 py-2 text-[11px] leading-[1.55]">
          <HighlightedCode code={raw} lang="diff" />
        </div>
        {truncated ? (
          <p className="border-t border-transcript-divider px-2.5 py-1 text-[11px] text-warning">{t("transcript.codeTruncated")}</p>
        ) : null}
      </div>
    );
  }

  if (!activeFile?.hunks.length) {
    return (
      <div className={cn(diffSectionClassName, "px-3 py-2 text-[11px] text-muted-foreground")}>
        {t("transcript.codeNoChanges")}
      </div>
    );
  }

  return (
    <div className={diffSectionClassName}>
      {showHeader ? (
        <div className="pudding-transcript-card-header flex h-6.5 items-center justify-between gap-2 border-b border-transcript-divider px-2.5">
          <span className="min-w-0 truncate font-mono text-[11px] font-medium text-muted-foreground">
            {activeFile.path}
          </span>
          <DiffLineCounts additions={activeFile.additions} deletions={activeFile.deletions} className="text-[11px]" />
        </div>
      ) : null}
      <div className="max-h-80 overflow-auto font-mono text-[11.5px] leading-[1.55]"
        style={{ backgroundColor: colors.background, color: colors.lineNumber }}>
        {activeFile.hunks.map((hunk, hunkIndex) => (
          <div key={`${hunk.header}:${hunkIndex}`}>
            <div
              className={cn(
                "pudding-transcript-card-header border-b border-transcript-divider px-2.5 py-0.5 text-[11px] text-muted-foreground select-none",
                hunkIndex > 0 && "border-t",
              )}
            >
              {hunk.header}
            </div>
            <div>
              {hunk.lines.map((line, lineIndex) => (
                <div
                  key={lineIndex}
                  style={{ backgroundColor: line.kind === "add" ? colors.addedLine : line.kind === "del" ? colors.removedLine : undefined }}
                  className={cn(
                    "grid grid-cols-[2.5rem_2.5rem_1rem_minmax(0,1fr)] items-start px-1.5",
                    line.kind === "meta" && "text-muted-foreground italic",
                  )}
                >
                  <span className="select-none pr-1.5 text-right text-[10.5px]">
                    {line.oldLine ?? ""}
                  </span>
                  <span className="select-none pr-1.5 text-right text-[10.5px]">
                    {line.newLine ?? ""}
                  </span>
                  <span
                    className={cn(
                      "select-none text-center font-medium",
                      line.kind === "add" && "text-git-added",
                      line.kind === "del" && "text-git-deleted",
                      line.kind === "context" && "text-muted-foreground/40",
                    )}
                  >
                    {line.kind === "add" ? "+" : line.kind === "del" ? "-" : " "}
                  </span>
                  <span className="min-w-0 whitespace-pre-wrap [overflow-wrap:anywhere] pr-2 text-foreground">
                    {parts?.get(line)?.map((part, index) => part.changed ? (
                      <mark key={index} className="text-inherit" style={{ backgroundColor: line.kind === "add" ? colors.addedText : colors.removedText }}>
                        {part.text}
                      </mark>
                    ) : part.text) ?? (line.text || "\u00A0")}
                  </span>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
      {truncated ? (
        <p className="border-t border-transcript-divider px-2.5 py-1 text-[11px] text-warning">{t("transcript.codeTruncated")}</p>
      ) : null}
    </div>
  );
});
