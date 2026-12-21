import { useEffect, useRef } from "react";

import { AppTooltip } from "@/components/AppTooltip";
import {
  CaseSensitive,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Regex,
  Replace,
  ReplaceAll,
  WholeWord,
  X,
} from "@/components/icons";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/i18n";
import { cn } from "@/lib/utils";

export function ProjectEditorFindBar({
  focusSerial,
  query,
  replaceValue,
  replaceOpen,
  readOnly,
  matchCase,
  wholeWord,
  isRegex,
  invalidRegex,
  matchCount,
  activeMatch,
  onQueryChange,
  onReplaceValueChange,
  onToggleReplace,
  onToggleMatchCase,
  onToggleWholeWord,
  onToggleRegex,
  onNext,
  onPrevious,
  onReplace,
  onReplaceAll,
  onClose,
}: {
  focusSerial: number;
  query: string;
  replaceValue: string;
  replaceOpen: boolean;
  readOnly: boolean;
  matchCase: boolean;
  wholeWord: boolean;
  isRegex: boolean;
  invalidRegex: boolean;
  matchCount: number;
  activeMatch: number;
  onQueryChange: (value: string) => void;
  onReplaceValueChange: (value: string) => void;
  onToggleReplace: () => void;
  onToggleMatchCase: () => void;
  onToggleWholeWord: () => void;
  onToggleRegex: () => void;
  onNext: () => void;
  onPrevious: () => void;
  onReplace: () => void;
  onReplaceAll: () => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const findInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      findInputRef.current?.focus();
      findInputRef.current?.select();
    });
    return () => cancelAnimationFrame(frame);
  }, [focusSerial]);

  return (
    <div
      data-project-editor-find
      className="absolute top-2 right-3 z-20 flex max-w-[calc(100%-1.5rem)] flex-col gap-1.5 rounded-lg border border-border bg-popover p-1.5 text-popover-foreground shadow-md"
      onMouseDown={(event) => event.stopPropagation()}
    >
      <div className="flex items-center gap-1">
        {!readOnly ? (
          <AppTooltip content={t("project.editorToggleReplace")}>
            <Button
              aria-expanded={replaceOpen}
              aria-label={t("project.editorToggleReplace")}
              className="size-7 shrink-0"
              size="icon-sm"
              type="button"
              variant="ghost"
              onClick={onToggleReplace}
            >
              {replaceOpen ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
            </Button>
          </AppTooltip>
        ) : null}
        <div
          className={cn(
            "flex h-7 min-w-44 flex-1 items-center gap-0.5 rounded-md border bg-background px-1.5 transition-colors focus-within:ring-1",
            invalidRegex
              ? "border-destructive focus-within:ring-destructive"
              : "border-input focus-within:ring-ring",
          )}
        >
          <input
            ref={findInputRef}
            aria-label={t("browser.findPlaceholder")}
            className="min-w-0 flex-1 bg-transparent text-xs text-foreground outline-none placeholder:text-muted-foreground"
            placeholder={t("browser.findPlaceholder")}
            type="text"
            value={query}
            onChange={(event) => onQueryChange(event.target.value)}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return;
              if (event.key === "Escape") {
                event.preventDefault();
                onClose();
              } else if (event.key === "Enter") {
                event.preventDefault();
                if (event.shiftKey) onPrevious();
                else onNext();
              }
            }}
          />
          <AppTooltip content={t("project.editorFindMatchCase")}>
            <button
              aria-label={t("project.editorFindMatchCase")}
              aria-pressed={matchCase}
              className={cn(
                "pudding-round-action flex size-5 shrink-0 items-center justify-center text-muted-foreground transition-colors hover:bg-interactive-hover hover:text-foreground",
                matchCase && "bg-interactive-selected text-foreground hover:bg-interactive-selected",
              )}
              type="button"
              onClick={onToggleMatchCase}
            >
              <CaseSensitive className="size-3.5" />
            </button>
          </AppTooltip>
          <AppTooltip content={t("project.editorFindWholeWord")}>
            <button
              aria-label={t("project.editorFindWholeWord")}
              aria-pressed={wholeWord}
              className={cn(
                "pudding-round-action flex size-5 shrink-0 items-center justify-center text-muted-foreground transition-colors hover:bg-interactive-hover hover:text-foreground",
                wholeWord && "bg-interactive-selected text-foreground hover:bg-interactive-selected",
              )}
              type="button"
              onClick={onToggleWholeWord}
            >
              <WholeWord className="size-3.5" />
            </button>
          </AppTooltip>
          <AppTooltip content={t("project.editorFindRegex")}>
            <button
              aria-label={t("project.editorFindRegex")}
              aria-pressed={isRegex}
              className={cn(
                "pudding-round-action flex size-5 shrink-0 items-center justify-center text-muted-foreground transition-colors hover:bg-interactive-hover hover:text-foreground",
                isRegex && "bg-interactive-selected text-foreground hover:bg-interactive-selected",
              )}
              type="button"
              onClick={onToggleRegex}
            >
              <Regex className="size-3.5" />
            </button>
          </AppTooltip>
        </div>
        <span
          className={cn(
            "min-w-12 shrink-0 px-1 text-center text-[11px] tabular-nums",
            invalidRegex ? "text-destructive" : "text-muted-foreground",
          )}
        >
          {invalidRegex
            ? t("project.editorFindInvalidRegex")
            : !query
              ? ""
              : matchCount > 0
                ? `${activeMatch}/${matchCount}`
                : t("project.editorFindNoResults")}
        </span>
        <AppTooltip content={t("browser.findPrevious")}>
          <Button
            aria-label={t("browser.findPrevious")}
            className="size-7 shrink-0"
            disabled={!matchCount}
            size="icon-sm"
            type="button"
            variant="ghost"
            onClick={onPrevious}
          >
            <ChevronUp className="size-3.5" />
          </Button>
        </AppTooltip>
        <AppTooltip content={t("browser.findNext")}>
          <Button
            aria-label={t("browser.findNext")}
            className="size-7 shrink-0"
            disabled={!matchCount}
            size="icon-sm"
            type="button"
            variant="ghost"
            onClick={onNext}
          >
            <ChevronDown className="size-3.5" />
          </Button>
        </AppTooltip>
        <AppTooltip content={t("browser.findClose")}>
          <Button
            aria-label={t("browser.findClose")}
            className="size-7 shrink-0"
            size="icon-sm"
            type="button"
            variant="ghost"
            onClick={onClose}
          >
            <X className="size-3.5" />
          </Button>
        </AppTooltip>
      </div>

      {!readOnly && replaceOpen ? (
        <div className="flex items-center gap-1 pl-8">
          <div className="flex h-7 min-w-44 flex-1 items-center rounded-md border border-input bg-background px-1.5 focus-within:ring-1 focus-within:ring-ring">
            <input
              aria-label={t("project.editorReplacePlaceholder")}
              className="min-w-0 flex-1 bg-transparent text-xs text-foreground outline-none placeholder:text-muted-foreground"
              placeholder={t("project.editorReplacePlaceholder")}
              type="text"
              value={replaceValue}
              onChange={(event) => onReplaceValueChange(event.target.value)}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing) return;
                if (event.key === "Escape") {
                  event.preventDefault();
                  onClose();
                } else if (event.key === "Enter") {
                  event.preventDefault();
                  onReplace();
                }
              }}
            />
          </div>
          <AppTooltip content={t("project.editorReplace")}>
            <Button
              aria-label={t("project.editorReplace")}
              className="size-7 shrink-0"
              disabled={!matchCount}
              size="icon-sm"
              type="button"
              variant="ghost"
              onClick={onReplace}
            >
              <Replace className="size-3.5" />
            </Button>
          </AppTooltip>
          <AppTooltip content={t("project.editorReplaceAll")}>
            <Button
              aria-label={t("project.editorReplaceAll")}
              className="size-7 shrink-0"
              disabled={!matchCount}
              size="icon-sm"
              type="button"
              variant="ghost"
              onClick={onReplaceAll}
            >
              <ReplaceAll className="size-3.5" />
            </Button>
          </AppTooltip>
        </div>
      ) : null}
    </div>
  );
}
