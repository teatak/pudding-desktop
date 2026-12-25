import { copyText } from "@/lib/clipboard";
import { Check, Copy, FileCode2, Search, WrapText } from "@/components/icons";
import { lazy, memo, Suspense, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";

import { AppTooltip } from "@/components/AppTooltip";
import { useEditorTypography } from "@/components/EditorTypographyProvider";
import { ImageFilePreview } from "@/components/project/ProjectImagePreview";
import { FilePlayback } from "@/components/project/FilePlayback";
import { Spinner } from "@/components/Spinner";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/i18n";
import { fileNameFromPath, languageFromPath } from "@/lib/fileLanguage";
import { cn } from "@/lib/utils";
import { useCodeHighlight } from "@/hooks/useCodeHighlight";
import type { FilePreview } from "@/state/filePreviewStore";
import { TurnFileDiffSurface } from "./TurnFileDiffSurface";

const ProjectEditor = lazy(() =>
  import("@/components/project/ProjectEditor").then((module) => ({ default: module.ProjectEditor })),
);

export const FilePreviewSurface = memo(function FilePreviewSurface({
  active,
  preview,
  token,
}: {
  active: boolean;
  preview: FilePreview;
  token: string;
}) {
  if (preview.source === "pdf") return <DroppedPDF key={preview.openedAt} file={preview.file} />;
  if (preview.source === "local-file") {
    const absolutePath = /^(?:\/|[a-z]:[\\/])/i.test(preview.path) ? preview.path : undefined;
    return active ? <FilePlayback key={preview.openedAt} path={preview.path} absolutePath={absolutePath}
      src={preview.src} dropped={preview.dropped} size={preview.size} tooLarge={preview.tooLarge} /> : null;
  }
  if (preview.source === "image") {
    return <ImageFilePreview key={preview.id} active={active} file={preview.image} path={preview.path} />;
  }
  if (preview.source === "turn-diff") {
    return <TurnFileDiffSurface active={active} preview={preview} token={token} />;
  }
  return <TextFilePreviewSurface active={active} preview={preview} />;
});

function DroppedPDF({ file }: { file: File }) {
  const [src, setSrc] = useState("");
  useEffect(() => {
    const url = URL.createObjectURL(file.slice(0, file.size, "application/pdf"));
    setSrc(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  return src ? <iframe className="size-full border-0" title={file.name} src={src} /> : null;
}

function TextFilePreviewSurface({ active, preview }: { active: boolean; preview: Extract<FilePreview, { content: string }> }) {
  const { t } = useI18n();
  const typography = useEditorTypography();
  const [copied, setCopied] = useState(false);
  const [wordWrap, setWordWrap] = useState(() => /\.(?:txt|log)$/i.test(preview.path));
  const [findTrigger, setFindTrigger] = useState(0);
  const copiedTimerRef = useRef<number | null>(null);
  const useMonaco = preview.lineStart === 1 && preview.lineStep === 1;
  const language = useMemo(() => languageFromPath(preview.path), [preview.path]);
  const content = useMemo(() => preview.content.replace(/\r\n/g, "\n"), [preview.content]);
  const characterCount = useMemo(() => Array.from(content).length, [content]);
  const lineCount = useMemo(() => content.split("\n").length, [content]);
  const lineNumbers = useMemo(
    () => (useMonaco ? [] : Array.from({ length: lineCount }, (_unused, index) => preview.lineStart + index * preview.lineStep)),
    [lineCount, preview.lineStart, preview.lineStep, useMonaco],
  );
  const focusLineIndex = preview.focusLine == null ? -1 : lineNumbers.indexOf(preview.focusLine);
  const editorReveal = useMemo(
    () => (preview.focusLine ? { key: preview.id, line: preview.focusLine, serial: preview.openedAt } : undefined),
    [preview.focusLine, preview.id, preview.openedAt],
  );
  const typographyVariables = {
    "--editor-font-family": typography.fontFamily,
    "--editor-font-size": `${typography.fontSize}px`,
    "--editor-line-height": `${typography.resolvedLineHeight}px`,
  } as CSSProperties;

  const highlighted = useCodeHighlight(useMonaco ? "" : content, language);

  useEffect(
    () => () => {
      if (copiedTimerRef.current) {
        window.clearTimeout(copiedTimerRef.current);
      }
    },
    [],
  );

  const copyContent = () => {
    void copyText(preview.content).then(() => {
      setCopied(true);
      if (copiedTimerRef.current) {
        window.clearTimeout(copiedTimerRef.current);
      }
      copiedTimerRef.current = window.setTimeout(() => setCopied(false), 1500);
    });
  };

  return (
    <div
      aria-hidden={!active}
      className={cn(
        "absolute inset-0 z-10 flex min-h-0 flex-col overflow-hidden bg-[var(--workspace-background)] text-card-foreground",
        !active && "hidden",
      )}
    >
      <div className="flex h-9 shrink-0 items-center gap-2 border-b border-[var(--workspace-border)] bg-[var(--workspace-content-toolbar-background)] px-3">
        <FileCode2 className="size-4 shrink-0 text-muted-foreground" />
        <code className="min-w-0 flex-1 cursor-text select-text truncate font-mono text-xs" >
          {preview.path}
        </code>
        {language ? <span className="shrink-0 text-[10px] uppercase text-muted-foreground">{language}</span> : null}
        {useMonaco ? (
          <>
            <AppTooltip content={t("browser.findPlaceholder")}>
              <Button aria-label={t("browser.findPlaceholder")} size="icon-sm" type="button" variant="ghost" onClick={() => setFindTrigger((count) => count + 1)}>
                <Search />
              </Button>
            </AppTooltip>
            <AppTooltip content={t(wordWrap ? "transcript.codeNoWrap" : "transcript.codeWrap")}>
              <Button aria-label={t(wordWrap ? "transcript.codeNoWrap" : "transcript.codeWrap")} aria-pressed={wordWrap} size="icon-sm" type="button" variant={wordWrap ? "secondary" : "ghost"} onClick={() => setWordWrap((current) => !current)}>
                <WrapText />
              </Button>
            </AppTooltip>
          </>
        ) : null}
        <Button
          aria-label={copied ? t("common.copied") : t("common.copy")}
          size="icon-sm"
          type="button"
          variant="ghost"
          onClick={copyContent}
        >
          {copied ? <Check className="text-success" /> : <Copy />}
        </Button>
      </div>
      {preview.truncated ? (
        <div className="shrink-0 border-b bg-warning/10 px-3 py-1.5 text-[11px] text-warning">
          {t("workspace.filePreviewTruncated")}
        </div>
      ) : null}
      {useMonaco ? (
        <div className="min-h-0 flex-1 overflow-hidden">
          <Suspense fallback={<div className="flex h-full items-center justify-center text-muted-foreground"><Spinner className="size-5" /></div>}>
            <ProjectEditor
              findTrigger={findTrigger}
              path={preview.path}
              readOnly
              reveal={editorReveal}
              value={content}
              wordWrap={wordWrap ? "on" : "off"}
            />
          </Suspense>
        </div>
      ) : (
        <div
          className="min-h-0 flex-1 overflow-auto bg-[var(--workspace-panel-background)]"
          style={typographyVariables}
        >
          <div className="relative flex min-h-full min-w-max items-stretch">
            {focusLineIndex >= 0 ? (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-0 z-0 border-l-2 border-info/60 bg-info/[0.06]"
                style={{
                  height: `${typography.resolvedLineHeight}px`,
                  top: `${12 + focusLineIndex * typography.resolvedLineHeight}px`,
                }}
              />
            ) : null}
            <div
              aria-hidden="true"
              className="pudding-editor-typography sticky left-0 z-[1] m-0 shrink-0 border-r bg-muted/35 px-3 py-3 text-right text-muted-foreground/60 select-none"
            >
              {lineNumbers.map((line) => (
                <div
                  key={line}
                  className={cn(line === preview.focusLine && "font-semibold text-info")}
                  style={{ height: `${typography.resolvedLineHeight}px` }}
                >
                  {line}
                </div>
              ))}
            </div>
            {highlighted ? (
              <div className="pudding-file-preview selectable-text relative z-[1] min-w-max cursor-text select-text" dangerouslySetInnerHTML={{ __html: highlighted }} />
            ) : (
              <pre className="pudding-editor-typography selectable-text relative z-[1] m-0 min-w-max cursor-text select-text px-4 py-3 text-foreground/90">{content}</pre>
            )}
          </div>
        </div>
      )}
      <div className="flex h-7 shrink-0 items-center gap-2 border-t border-[var(--workspace-border)] bg-[var(--workspace-chrome-background)] px-3 text-[11px] text-muted-foreground">
        <span>{t("workspace.filePreviewSnapshot")}</span>
        <span aria-hidden="true">·</span>
        <span>{replace(t("workspace.filePreviewLines"), { count: String(lineCount) })}</span>
        <span aria-hidden="true">·</span>
        <span>{replace(t("workspace.filePreviewCharacters"), { count: String(characterCount) })}</span>
      </div>
    </div>
  );
}

export function filePreviewTitle(path: string) {
  return fileNameFromPath(path);
}

function replace(template: string, values: Record<string, string>) {
  return Object.entries(values).reduce((text, [key, value]) => text.replaceAll(`{${key}}`, value), template);
}
