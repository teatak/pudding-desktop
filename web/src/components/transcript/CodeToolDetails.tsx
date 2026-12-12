import { copyText } from "@/lib/clipboard";
import {
  ArrowRight,
  Check,
  CheckCircle2,
  CircleAlert,
  Clock3,
  Copy,
  File,
  Folder,
  GitBranch,
  Info,
  PanelRightOpen,
  XCircle,
} from "@/components/icons";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { InlinePatchDiff } from "@/components/diff/InlinePatchDiff";
import { ProjectFileTypeIcon } from "@/components/project/ProjectFileTypeIcon";
import { HighlightedCode } from "./HighlightedCode";
import { useI18n } from "@/i18n";
import { backgroundProcessResultLabel, commandResultLabel, hasPipelineVerificationWarning, hasIncompleteTestVerification, hasProcessCleanupFailure, isBackgroundProcessStopped } from "@/lib/commandResult";
import { formatBytes } from "@/lib/fileSize";
import { isMissingPathResult } from "@/lib/fileResult";
import { searchCoverageSummary } from "@/lib/searchCoverage";
import { turnFilePathParts } from "@/lib/turnFileChanges";
import { cn } from "@/lib/utils";
import { requestProjectFileReveal } from "@/state/projectRevealStore";

const commandToolName = "builtin_command_run";
const backgroundProcessToolNames = new Set(["builtin_command_session"]);
const languageCodeToolNames = new Set([
  "builtin_code_symbols",
  "builtin_code_definition",
  "builtin_code_references",
  "builtin_code_diagnostics",
  "builtin_code_rename",
]);
const gitToolNames = new Set([
  "builtin_git_status",
  "builtin_git_diff",
  "builtin_git_log",
  "builtin_git_stage",
  "builtin_git_unstage",
  "builtin_git_commit",
]);
const patchToolNames = new Set(["builtin_file_patch"]);
const fileToolNames = new Set([
  "builtin_file_copy",
  "builtin_file_delete",
  "builtin_file_list",
  "builtin_file_move",
  "builtin_file_read",
  "builtin_file_search",
  "builtin_file_slice",
  "builtin_file_stat",
  "builtin_file_write",
]);

type Translator = (key: string) => string;
type UnknownRecord = Record<string, unknown>;

export function isCodeToolName(name: string) {
  return name === commandToolName || backgroundProcessToolNames.has(name) || languageCodeToolNames.has(name) || gitToolNames.has(name) || patchToolNames.has(name) || fileToolNames.has(name);
}

export function codeToolSummary(name: string, args: unknown, result: unknown, t: Translator) {
  if (!isCodeToolName(name)) {
    return "";
  }
  const input = toRecord(args);
  const output = toRecord(result);
  if (isMissingPathResult(output)) {
    return [preferredPath(output) || preferredPath(input), t("transcript.codePathNotFound")].filter(Boolean).join(" · ");
  }
  if (name === commandToolName) {
    if (readString(output, "processID") && !(output?.background === false && output?.running === false)) {
      return backgroundProcessSummary(input, output, t);
    }
    if (output) {
      const duration = readNumber(output, "durationMs");
      const status = isBackgroundProcessStopped(output) ? backgroundProcessResultLabel(output, t) : commandResultLabel(output, t);
      return duration != null ? `${status} · ${formatDuration(duration)}` : status;
    }
    return compactText(readString(output, "command") || readString(input, "command"), 100);
  }
  if (backgroundProcessToolNames.has(name)) {
    return backgroundProcessSummary(input, output, t);
  }
  if (name === "builtin_code_symbols") {
    return countSummary(output, "resultCount", "transcript.codeSymbols", t);
  }
  if (name === "builtin_code_diagnostics") {
    const count = countSummary(output, "diagnosticCount", "transcript.codeDiagnostics", t);
    const skipped = readStringArray(output, "unsupportedPaths").length;
    return [count, skipped ? replace(t("transcript.codeDiagnosticsSkipped"), { count: String(skipped) }) : ""].filter(Boolean).join(" · ");
  }
  if (name === "builtin_code_definition" || name === "builtin_code_references") {
    return countSummary(output, "locationCount", "transcript.codeLocations", t);
  }
  if (name === "builtin_code_rename") {
    const oldName = readString(output, "oldName");
    const newName = readString(output, "newName") || readString(input, "new_name");
    return compactText([oldName, newName].filter(Boolean).join(" → "), 100);
  }
  if (name === "builtin_git_status") {
    if (readBoolean(output, "clean")) {
      return t("transcript.codeGitClean");
    }
    return countSummary(output, "fileCount", "transcript.codeFiles", t, "transcript.codeFilesOne");
  }
  if (name === "builtin_git_diff") {
    const files = countSummary(output, "fileCount", "transcript.codeFiles", t, "transcript.codeFilesOne");
    const additions = readNumber(output, "additions") ?? 0;
    const deletions = readNumber(output, "deletions") ?? 0;
    return files ? `${files} · +${additions} -${deletions}` : "";
  }
  if (name === "builtin_git_log") {
    return countSummary(output, "count", "transcript.codeCommits", t);
  }
  if (name === "builtin_git_stage" || name === "builtin_git_unstage") {
    return countSummary(output, "pathCount", "transcript.codeFiles", t, "transcript.codeFilesOne");
  }
  if (name === "builtin_git_commit") {
    const commit = toRecord(output?.commit);
    return commit ? `${readString(commit, "shortHash")} · ${compactText(readString(commit, "subject"), 80)}` : "";
  }
  if (patchToolNames.has(name)) {
    const files = countSummary(output, "fileCount", "transcript.codeFiles", t, "transcript.codeFilesOne");
    const additions = readNumber(output, "additions") ?? 0;
    const deletions = readNumber(output, "deletions") ?? 0;
    return files ? `${files} · +${additions} -${deletions}` : "";
  }
  const path = preferredPath(output) || preferredPath(input);
  if (name === "builtin_file_search") {
    return path;
  }
  if (name === "builtin_file_list") {
    return path;
  }
  if (name === "builtin_file_copy") {
    const fromEndpoint = toRecord(input?.from);
    const toEndpoint = toRecord(input?.to);
    const from = readString(output, "fromRelativePath") || readString(output, "from") || readString(fromEndpoint, "path");
    const to = readString(output, "toRelativePath") || readString(output, "to") || readString(toEndpoint, "path");
    const fromScope = readString(output, "fromScope") || readString(fromEndpoint, "scope");
    const toScope = readString(output, "toScope") || readString(toEndpoint, "scope");
    const crossScope = fromScope && toScope && fromScope !== toScope;
    return from || to ? compactText(crossScope ? `[${fromScope}] ${from} → [${toScope}] ${to}` : `${from} → ${to}`, 100) : "";
  }
  if (name === "builtin_file_move") {
    const from = readString(output, "fromRelativePath") || readString(output, "from") || readString(input, "from_path");
    const to = readString(output, "toRelativePath") || readString(output, "to") || readString(input, "to_path");
    return from || to ? compactText(`${from} → ${to}`, 100) : "";
  }
  return path;
}

export function CodeToolDetails({
  args,
  callID,
  liveStderr,
  liveStdout,
  name,
  result,
  sessionID,
}: {
  args: unknown;
  callID?: string;
  liveStderr?: string;
  liveStdout?: string;
  name: string;
  result: unknown;
  sessionID?: string;
}) {
  const { locale, t } = useI18n();
  const input = toRecord(args);
  const output = toRecord(result);
  let body: ReactNode;
  if ((name === commandToolName || backgroundProcessToolNames.has(name)) && output?.background === false && output?.running === false) {
    body = <CommandDetails callID={callID} input={input} output={output} sessionID={sessionID} t={t} />;
  } else if (name === commandToolName && readString(output, "processID")) {
    body = <BackgroundProcessDetails input={input} output={output} t={t} />;
  } else if (name === commandToolName) {
    body = <CommandDetails callID={callID} input={input} liveStderr={liveStderr} liveStdout={liveStdout} output={output} sessionID={sessionID} t={t} />;
  } else if (backgroundProcessToolNames.has(name)) {
    body = <BackgroundProcessDetails input={input} output={output} t={t} />;
  } else if (languageCodeToolNames.has(name)) {
    body = <LanguageCodeDetails callID={callID} name={name} output={output} sessionID={sessionID} t={t} />;
  } else if (name === "builtin_git_status") {
    body = <GitStatusDetails output={output} t={t} />;
  } else if (name === "builtin_git_diff") {
    body = <GitDiffDetails output={output} t={t} />;
  } else if (name === "builtin_git_log") {
    body = <GitLogDetails locale={locale} output={output} t={t} />;
  } else if (name === "builtin_git_stage" || name === "builtin_git_unstage" || name === "builtin_git_commit") {
    body = <GitWriteDetails name={name} output={output} t={t} />;
  } else if (patchToolNames.has(name)) {
    body = <PatchDetails output={output} sessionID={sessionID} t={t} />;
  } else {
    body = <FileDetails callID={callID} input={input} name={name} output={output} locale={locale} sessionID={sessionID} t={t} />;
  }
  return <div className="min-w-0 max-w-full overflow-hidden">{body}</div>;
}

function backgroundProcessSummary(input: UnknownRecord | null, output: UnknownRecord | null, t: Translator) {
  const status = readString(output, "status");
  if (output && status && !["running", "stopped", "session_closed", "daemon_closed"].includes(status)) {
    return backgroundProcessResultLabel(output, t);
  }
  const processID = readString(output, "processID") || readString(input, "process_id");
  if (status) {
    return [backgroundProcessResultLabel(output, t), processID ? compactText(processID, 24) : ""].filter(Boolean).join(" · ");
  }
  return compactText(readString(input, "command"), 100);
}

function BackgroundProcessDetails({ input, output, t }: { input: UnknownRecord | null; output: UnknownRecord | null; t: Translator }) {
  if (!output) {
    return <EmptyLine>{t("transcript.codeWaitingResult")}</EmptyLine>;
  }
  if (output.ok === false) {
    return <ErrorDetail output={output} t={t} />;
  }
  const command = readString(output, "command") || readString(input, "command");
  const shell = resolveCommandShell(output);
  const chunks = readRecordArray(output, "output");
  const outputText = chunks.map((chunk) => readString(chunk, "content")).join("");
  const status = readString(output, "status") || "running";
  const processID = readString(output, "processID") || readString(input, "process_id");
  const cwd = readString(output, "cwd");
  const exitCode = readNumber(output, "exitCode");
  const running = readBoolean(output, "running");
  const sandboxDenied = readBoolean(output, "sandboxDenied");
  const stopped = isBackgroundProcessStopped(output);
  const cleanupFailed = hasProcessCleanupFailure(output);
  const signal = readString(output, "signal");
  const { verificationWarning, incompleteTestVerification, unconfirmedTestCompletion, warningTestVerification } = resolveVerificationAttention(output);
  const StatusIcon = running ? Clock3 : stopped ? CheckCircle2 : cleanupFailed || signal || (exitCode != null && exitCode < 0) ? XCircle : sandboxDenied || verificationWarning || warningTestVerification ? CircleAlert : unconfirmedTestCompletion ? Info : status === "exited" && exitCode === 0 ? CheckCircle2 : CircleAlert;
  const statusText = backgroundProcessResultLabel(output, t);
  return (
    <div className="pudding-code-surface overflow-hidden rounded-lg border border-border/70">
      <div className="pudding-code-surface-header flex h-6.5 items-center justify-between gap-2 border-b border-border/60 px-3 text-[11px] font-medium text-muted-foreground">
        <span>{t(output.background === false ? "transcript.codeTerminal" : "transcript.codeBackgroundProcess")}</span>
        <span className="font-mono text-[10px] text-muted-foreground/75">{shell.label}</span>
      </div>
      {command ? (
        <section className="group/process-copy relative border-b border-border/50 py-2 pr-1 pl-3">
          <div className="flex max-h-48 items-start gap-1.5 overflow-auto pr-8 font-mono text-[12px] leading-5 text-foreground/85">
            <span className="select-none text-muted-foreground">$</span>
            <HighlightedCode className="min-w-0 flex-1" code={command} lang={shell.highlightLang} />
          </div>
          <ToolHoverCopyButton className="absolute top-1.5 right-3 group-hover/process-copy:opacity-100" text={command} />
        </section>
      ) : null}
      {chunks.length > 0 ? (
        <section className="group/process-copy relative min-h-12 px-3 pt-1 pb-2 pr-10">
          <pre className="max-h-72 overflow-auto whitespace-pre-wrap break-words font-mono text-[12px] leading-5 text-foreground/80">
            {chunks.map((chunk, index) => (
              <span key={`${readNumber(chunk, "offset") ?? index}:${index}`} className={readString(chunk, "stream") === "stderr" ? "text-destructive/85" : undefined}>
                {readString(chunk, "content")}
              </span>
            ))}
          </pre>
          <ToolHoverCopyButton className="absolute top-1.5 right-1.5 group-hover/process-copy:opacity-100" text={outputText} />
        </section>
      ) : null}
      {readString(output, "error") ? <CodeOutput label={t("transcript.codeProcessError")} text={readString(output, "error")} /> : null}
      {sandboxDenied ? <SandboxDeniedNotice t={t} /> : null}
      {verificationWarning ? <PipelineVerificationNotice t={t} /> : null}
      <div className="flex min-w-0 items-center gap-3 border-t border-border/50 px-3 py-2 text-[11px] text-muted-foreground">
        {cwd ? <code className="min-w-0 flex-1 truncate font-mono">{cwd}</code> : <span className="flex-1" />}
        {processID ? <code className="max-w-48 shrink truncate font-mono">{processID}</code> : null}
        <span className={cn("inline-flex shrink-0 items-center gap-1", (sandboxDenied || verificationWarning || warningTestVerification) && "text-warning", !sandboxDenied && !running && !stopped && (cleanupFailed || exitCode !== 0) && "text-destructive", !cleanupFailed && !sandboxDenied && !verificationWarning && !incompleteTestVerification && status === "exited" && exitCode === 0 && "text-success")}>
          <StatusIcon className="size-3.5" />
          {statusText}
          {exitCode != null && (running || stopped || Boolean(signal) || sandboxDenied) ? ` · ${replace(t("transcript.codeExitCode"), { code: String(exitCode) })}` : ""}
        </span>
      </div>
    </div>
  );
}

function LanguageCodeDetails({ callID, name, output, sessionID, t }: { callID?: string; name: string; output: UnknownRecord | null; sessionID?: string; t: Translator }) {
  if (!output) {
    return <EmptyLine>{t("transcript.codeWaitingResult")}</EmptyLine>;
  }
  if (output.ok === false) {
    return <ErrorDetail output={output} t={t} />;
  }
  if (name === "builtin_code_rename") {
    return <LanguageCodeRenameDetails output={output} sessionID={sessionID} t={t} />;
  }
  if (name === "builtin_code_diagnostics") {
    const diagnostics = readRecordArray(output, "diagnostics");
    const root = readString(output, "languageRoot");
    return (
      <div className="space-y-1">
        <FileResultMeta
          values={[
            ...codeLanguageMeta(output, t),
            readBoolean(output, "fresh") ? "" : t("transcript.codeResultNotFresh"),
            readBoolean(output, "truncated") ? t("transcript.codePartialResults") : "",
          ]}
        />
        <DiagnosticFilePaths label={t("transcript.codeDiagnosticsChecked")} paths={readStringArray(output, "checkedPaths")} root={root} />
        {diagnostics.length > 0
          ? <CommandDiagnosticList callID={callID} diagnostics={diagnostics} hideTitle sessionID={sessionID} t={t} />
          : <EmptyLine>{t("transcript.codeNoSemanticResults")}</EmptyLine>}
        <DiagnosticFilePaths label={t("transcript.codeErrorLanguageUnsupported")} paths={readStringArray(output, "unsupportedPaths")} root={root} />
      </div>
    );
  }
  const items = name === "builtin_code_symbols" ? readRecordArray(output, "symbols") : readRecordArray(output, "locations");
  const countKey = name === "builtin_code_symbols" ? "transcript.codeSymbols" : "transcript.codeLocations";
  const external = readNumber(output, "externalResultCount") ?? 0;
  return (
    <div className="space-y-1">
      <FileResultMeta
        values={[
          ...codeLanguageMeta(output, t),
          replace(t(countKey), { count: String(items.length) }),
          external > 0 ? replace(t("transcript.codeExternalResults"), { count: String(external) }) : "",
          readBoolean(output, "truncated") ? t("transcript.codePartialResults") : "",
        ]}
      />
      {items.length > 0
        ? <LanguageCodeLocationList callID={callID} items={items} sessionID={sessionID} symbols={name === "builtin_code_symbols"} t={t} />
        : <EmptyLine>{t("transcript.codeNoSemanticResults")}</EmptyLine>}
    </div>
  );
}

function DiagnosticFilePaths({ label, paths, root }: { label?: string; paths: string[]; root?: string }) {
  if (!paths.length) return null;
  return (
    <div className="min-w-0 text-[11px] text-muted-foreground">
      {label && <DetailLabel>{label}</DetailLabel>}
      <ul aria-label={label} className="max-h-32 overflow-y-auto">
        {paths.map((path, index) => <li className="break-all font-mono" key={`${path}:${index}`} title={path}>{displayPathWithinRoot(path, root) || path}</li>)}
      </ul>
    </div>
  );
}

function LanguageCodeRenameDetails({ output, sessionID, t }: { output: UnknownRecord; sessionID?: string; t: Translator }) {
  const oldName = readString(output, "oldName");
  const newName = readString(output, "newName");
  const editCount = readNumber(output, "editCount");
  return (
    <div className="space-y-2">
      <div className="flex min-w-0 items-center gap-2 text-[12px] text-foreground/90">
        {oldName ? <code className="min-w-0 truncate font-mono">{oldName}</code> : null}
        {oldName ? <ArrowRight aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" /> : null}
        <code className="min-w-0 truncate font-mono font-medium">{newName}</code>
      </div>
      <FileResultMeta
        values={[
          ...codeLanguageMeta(output, t),
          editCount != null ? replace(t("transcript.codeReplacementCount"), { count: String(editCount) }) : "",
        ]}
      />
      <PatchDetails output={output} sessionID={sessionID} t={t} />
    </div>
  );
}

function LanguageCodeLocationList({ callID, items, sessionID, symbols, t }: { callID?: string; items: UnknownRecord[]; sessionID?: string; symbols: boolean; t: Translator }) {
  return (
    <div className="max-h-72 overflow-auto border-t border-border/50 pt-1">
      {items.slice(0, 500).map((item, index) => {
        const path = readString(item, "path");
        const providedRelativePath = readString(item, "relativePath");
        const relativePath = providedRelativePath || path;
        const line = readNumber(item, "line") ?? 1;
        const column = readNumber(item, "column") ?? 1;
        const excerpt = readString(item, "excerpt");
        const title = symbols ? readString(item, "name") : relativePath;
        const locationLabel = `${relativePath}:${line}:${column}`;
        const detail = symbols
          ? [readString(item, "kind"), readString(item, "containerName")].filter(Boolean).join(" · ")
          : `${line}:${column}`;
        const previewable = Boolean(sessionID && path && excerpt);
        const content = (
          <>
            <span className="min-w-0">
              <span className="block truncate font-mono text-[11px] text-foreground/90">{title}</span>
              {symbols ? <span className="block truncate font-mono text-[10px] text-muted-foreground">{locationLabel}</span> : null}
            </span>
            <span className="min-w-0 truncate text-right text-[10px] text-muted-foreground">{detail}</span>
            {previewable ? <PanelRightOpen aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover/code-location:opacity-100" /> : <span />}
          </>
        );
        return previewable ? (
          <button
            key={`${path}:${line}:${column}:${index}`}
            aria-label={`${t("transcript.codeOpenInWorkspace")} ${locationLabel}`}
            className="group/code-location grid min-h-9 w-full grid-cols-[minmax(0,1fr)_minmax(0,40%)_1rem] items-center gap-2 rounded-sm px-1 text-left transition-colors hover:bg-interactive-hover dark:hover:bg-white/[0.04]"
            type="button"
            onClick={() => requestProjectFileReveal({
              absolutePath: path,
              column,
              fallback: {
                callID,
                content: excerpt,
                focusLine: line,
                lineStart: readNumber(item, "lineStart") ?? line,
                lineStep: 1,
                path,
                sessionID: sessionID!,
                source: "code-location",
                truncated: true,
              },
              line,
              relativePath: providedRelativePath,
              sessionID: sessionID!,
            })}
          >
            {content}
          </button>
        ) : (
          <div key={`${path}:${line}:${column}:${index}`} className="grid min-h-9 grid-cols-[minmax(0,1fr)_minmax(0,40%)_1rem] items-center gap-2 px-1">{content}</div>
        );
      })}
    </div>
  );
}

function PatchDetails({ output, sessionID, t }: { output: UnknownRecord | null; sessionID?: string; t: Translator }) {
  const [selectedPath, setSelectedPath] = useState<string | undefined>(undefined);
  if (!output) {
    return <EmptyLine>{t("transcript.codeWaitingResult")}</EmptyLine>;
  }
  if (output.ok === false) {
    return <ErrorDetail output={output} t={t} />;
  }
  const files = readRecordArray(output, "files");
  const diff = readString(output, "diff");
  const projectRoot = readString(output, "scope") === "widget" ? "" : readString(output, "projectRoot");
  const activePath = selectedPath ?? (files.length > 0 ? readString(files[0], "path") : undefined);
  const onReveal = !diff && sessionID
    ? (file: UnknownRecord) => {
        const target = resolvePatchTarget(file, projectRoot);
        if (target) {
          requestProjectFileReveal({ ...target, sessionID });
        }
      }
    : undefined;
  if (files.length === 0 && !diff && readString(output, "status") === "applied") {
    return <EmptyLine>{t("transcript.codePatchApplied")}</EmptyLine>;
  }
  return (
    <div className="space-y-2">
      {files.length > 0 ? (
        <PatchFileList
          activePath={diff ? activePath : undefined}
          files={files}
          projectRoot={onReveal ? projectRoot : undefined}
          onReveal={onReveal}
          onSelect={diff ? setSelectedPath : undefined}
          t={t}
        />
      ) : null}
      {diff ? <InlinePatchDiff patch={diff} selectedPath={activePath} showHeader={files.length > 1} /> : null}
    </div>
  );
}

function PatchFileList({
  activePath,
  files,
  projectRoot,
  onReveal,
  onSelect,
  t,
}: {
  activePath?: string;
  files: UnknownRecord[];
  projectRoot?: string;
  onReveal?: (file: UnknownRecord) => void;
  onSelect?: (path: string) => void;
  t: Translator;
}) {
  const visibleFiles = files.slice(0, 100);
  const maxDeletionChars = visibleFiles.reduce((max, file) => {
    const deletions = readNumber(file, "deletions") ?? 0;
    return Math.max(max, deletions > 0 ? String(deletions).length + 1 : 0);
  }, 0);

  return (
    <div className="max-h-64 overflow-auto">
      {visibleFiles.map((file, index) => {
        const path = readString(file, "path");
        const operation = readString(file, "operation");
        const additions = readNumber(file, "additions") ?? 0;
        const deletions = readNumber(file, "deletions") ?? 0;
        const selected = Boolean(onSelect && path && activePath === path);
        const canSelect = Boolean(onSelect && path);
        const canReveal = Boolean(!canSelect && onReveal && resolvePatchTarget(file, projectRoot));
        const clickable = canSelect || canReveal;
        const { base, dir } = turnFilePathParts(path.replaceAll("\\", "/"));
        const directory = dir.replace(/\/$/, "");
        const showOperation = additions === 0 && deletions === 0 && Boolean(operation);
        const rowClass = cn(
          "group/patch-row flex min-h-7 w-full min-w-0 items-center justify-between gap-2 rounded-sm px-1.5 text-left transition-colors",
          clickable && "hover:bg-interactive-hover dark:hover:bg-white/[0.04]",
          selected && "bg-interactive-selected text-foreground dark:bg-white/[0.06]",
        );
        const content = (
          <>
            <span className="flex min-w-0 flex-1 items-center gap-2 overflow-hidden" title={path}>
              <ProjectFileTypeIcon className="size-4 shrink-0" path={path} />
              <span className="min-w-0 truncate text-xs font-medium text-foreground">{base || path}</span>
              {directory ? <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground/75">{directory}</span> : null}
            </span>
            <span className="flex shrink-0 items-center gap-2">
              {additions > 0 ? (
                <span className="shrink-0 text-right font-mono text-xs tabular-nums text-git-added opacity-80 group-hover/patch-row:opacity-100">
                  +{additions}
                </span>
              ) : null}
              {maxDeletionChars > 0 ? (
                deletions > 0 ? (
                  <span
                    className="shrink-0 text-right font-mono text-xs tabular-nums text-git-deleted opacity-80 group-hover/patch-row:opacity-100"
                    style={{ minWidth: `${maxDeletionChars}ch` }}
                  >
                    −{deletions}
                  </span>
                ) : (
                  <span aria-hidden="true" className="shrink-0 font-mono text-xs tabular-nums" style={{ minWidth: `${maxDeletionChars}ch` }} />
                )
              ) : null}
              {showOperation ? (
                <span className="shrink-0 text-[11px] text-muted-foreground">
                  {t(`transcript.codePatchOperation.${operation}`)}
                </span>
              ) : null}
            </span>
          </>
        );
        return clickable ? (
          <button
            key={`${path}:${index}`}
            className={rowClass}
            type="button"
            onClick={() => (canSelect ? onSelect?.(path) : onReveal?.(file))}
          >
            {content}
          </button>
        ) : (
          <div key={`${path}:${index}`} className={rowClass}>{content}</div>
        );
      })}
      <OmittedCount count={files.length - visibleFiles.length} t={t} />
    </div>
  );
}

function resolvePatchTarget(file: UnknownRecord, projectRoot = "") {
  const path = readString(file, "path");
  if (!path || readString(file, "operation") === "delete") {
    return null;
  }
  const isAbsolute = path.startsWith("/") || /^[A-Za-z]:[\\/]/.test(path);
  if (!isAbsolute && !projectRoot) {
    return null;
  }
  const trimmedRoot = projectRoot.replace(/[\\/]+$/, "");
  const cleanRelative = path.replace(/^[\\/]+/, "");
  const absolutePath = isAbsolute ? path : `${trimmedRoot}/${cleanRelative}`;
  return {
    absolutePath,
    relativePath: !isAbsolute && projectRoot ? path : undefined,
    rootPath: projectRoot || undefined,
  };
}

function resolveCommandShell(output: UnknownRecord | null) {
  const raw = readString(output, "shell").trim().toLowerCase();
  const label = raw || "sh";
  const highlightLang = !raw || raw === "sh" || raw === "bash" || raw === "zsh" ? "bash" : undefined;
  return { label, highlightLang };
}

function CommandDetails({ callID, input, liveStderr = "", liveStdout = "", output, sessionID, t }: { callID?: string; input: UnknownRecord | null; liveStderr?: string; liveStdout?: string; output: UnknownRecord | null; sessionID?: string; t: Translator }) {
  const command = readString(output, "command") || readString(input, "command");
  const shell = resolveCommandShell(output);
  const cwd = readString(output, "cwd") || readString(input, "cwd");
  const stdout = output ? readString(output, "stdout") : liveStdout;
  const stderr = output ? readString(output, "stderr") : liveStderr;
  const processOutput = joinTerminalOutput(stdout, stderr);
  const exitCode = readNumber(output, "exitCode");
  const duration = readNumber(output, "durationMs");
  const timedOut = readBoolean(output, "timedOut");
  const cancelled = readBoolean(output, "cancelled");
  const sandboxDenied = readBoolean(output, "sandboxDenied");
  const verificationKind = readString(output, "verificationKind");
  const verificationStatus = readString(output, "verificationStatus");
  const { verificationWarning, unconfirmedTestCompletion, warningTestVerification } = resolveVerificationAttention(output);
  const diagnostics = readRecordArray(output, "diagnostics");
  const testFailures = readRecordArray(output, "testFailures");
  const cleanupFailed = hasProcessCleanupFailure(output);
  const processCompleted = exitCode != null && !timedOut && !cancelled;
  const commandFailed = processCompleted && (cleanupFailed || exitCode !== 0 || Boolean(readString(output, "signal")));
  const toolFailed = cleanupFailed || (output?.ok === false && !processCompleted) || (commandFailed && exitCode < 0);
  const terminalOutput = processOutput || ((toolFailed || commandFailed || timedOut || cancelled) ? readString(output, "detail") || readString(output, "error") || readString(output, "reason") : "");
  const commandSucceeded = processCompleted && !commandFailed;
  const verificationPassed = !verificationWarning && verificationStatus === "passed" && commandSucceeded;
  const verificationFailed = verificationStatus === "failed" || (Boolean(verificationKind) && commandFailed);
  const StatusIcon = timedOut || cancelled ? Clock3 : toolFailed ? XCircle : sandboxDenied || commandFailed || verificationWarning || warningTestVerification ? CircleAlert : unconfirmedTestCompletion ? Info : verificationPassed || commandSucceeded ? CheckCircle2 : output ? CircleAlert : Clock3;
  const statusText = commandResultLabel(output, t);
  const outputRef = useRef<HTMLPreElement | null>(null);
  useEffect(() => {
    if (outputRef.current && !output) {
      outputRef.current.scrollTop = outputRef.current.scrollHeight;
    }
  }, [output, terminalOutput]);
  return (
    <div className="pudding-code-surface overflow-hidden rounded-lg border border-border/70">
      <div className="pudding-code-surface-header flex h-6.5 items-center justify-between gap-2 border-b border-border/60 px-3 text-[11px] font-medium text-muted-foreground">
        <span>{t("transcript.codeTerminal")}</span>
        <span className="font-mono text-[10px] text-muted-foreground/75">{shell.label}</span>
      </div>
      {command ? (
        <section className="group/terminal-copy relative border-b border-border/50 py-2 pr-1 pl-3">
          <div className="flex max-h-48 items-start gap-1.5 overflow-auto pr-8 font-mono text-[12px] leading-5 text-foreground/85">
            <span className="select-none text-muted-foreground">$</span>
            <HighlightedCode className="min-w-0 flex-1" code={command} lang={shell.highlightLang} />
          </div>
          <ToolHoverCopyButton className="absolute top-1.5 right-3 group-hover/terminal-copy:opacity-100" text={command} />
        </section>
      ) : null}
      <section className="group/terminal-copy relative min-h-12 pt-1 pr-1 pb-2 pl-3">
        <pre ref={outputRef} className={cn("max-h-72 overflow-auto pr-8 whitespace-pre-wrap break-words font-mono text-[12px] leading-5 text-foreground/80", toolFailed && !sandboxDenied && "text-destructive/90")}>
          {terminalOutput || (output ? t("transcript.codeNoOutput") : t("transcript.codeRunning"))}
        </pre>
        <ToolHoverCopyButton className="absolute top-1.5 right-3 group-hover/terminal-copy:opacity-100" text={terminalOutput} />
      </section>
      {cleanupFailed && processOutput && readString(output, "error") ? <CodeOutput label={t("transcript.codeProcessError")} text={readString(output, "error")} /> : null}
      {sandboxDenied ? <SandboxDeniedNotice t={t} /> : null}
      {verificationWarning ? <PipelineVerificationNotice t={t} /> : null}
      {diagnostics.length > 0 ? <CommandDiagnosticList callID={callID} diagnostics={diagnostics} sessionID={sessionID} t={t} /> : null}
      {readBoolean(output, "diagnosticsTruncated") ? <div className="px-3 py-2 text-[11px] text-muted-foreground">{t("transcript.codePartialResults")}</div> : null}
      {testFailures.length > 0 ? <CommandDiagnosticList callID={callID} diagnostics={testFailures} sessionID={sessionID} t={t} title={replace(t("transcript.codeFailedTests"), { count: String(testFailures.length) })} /> : null}
      {readBoolean(output, "testFailuresTruncated") ? <div className="px-3 py-2 text-[11px] text-muted-foreground">{t("transcript.codePartialResults")}</div> : null}
      <CommandOutputFiles output={output} t={t} />
      <div className="flex min-w-0 items-center gap-3 border-t border-border/50 px-3 py-2 text-[11px] text-muted-foreground">
        {cwd ? <code className="min-w-0 flex-1 truncate font-mono">{cwd}</code> : <span className="flex-1" />}
        {readBoolean(output, "stdoutTruncated") || readBoolean(output, "stderrTruncated") ? <span className="shrink-0 text-warning">{t("transcript.codeTruncated")}</span> : null}
        {duration != null ? <span className="shrink-0">{formatDuration(duration)}</span> : null}
        <span className={cn("inline-flex shrink-0 items-center gap-1", (sandboxDenied || verificationWarning || warningTestVerification) && "text-warning", !timedOut && !cancelled && !sandboxDenied && (toolFailed || commandFailed || verificationFailed) && "text-destructive", !sandboxDenied && !verificationWarning && (verificationPassed || (!verificationKind && commandSucceeded)) && "text-success")}>
          <StatusIcon className="size-3.5" />
          {!sandboxDenied && !verificationWarning && !verificationKind && commandSucceeded ? t("transcript.codeSucceeded") : statusText}
        </span>
      </div>
    </div>
  );
}

function CommandOutputFiles({ output, t }: { output: UnknownRecord | null; t: Translator }) {
  const files = toRecord(output?.outputFiles);
  if (!files) return null;
  return <div className="border-t border-border/50 px-3 py-2 text-[11px] text-muted-foreground">
    {["stdout", "stderr"].map((stream) => {
      const file = toRecord(files[stream]);
      if (!file) return null;
      const path = readString(file, "path");
      const reason = readString(file, "reason");
      const label = file.complete === true ? "transcript.codeOutputSaved"
        : reason === "stream_limit" || reason === "session_limit" ? "transcript.codeOutputLimit" : "transcript.codeOutputSaveFailed";
      return <div key={stream} className="group/output-file relative py-1 pr-7" data-command-output-file={stream}>
        <span>{stream} · {t(label)}</span>
        {path ? <><code className="block break-all">{path}</code><ToolHoverCopyButton className="absolute right-0 top-1 group-hover/output-file:opacity-100" text={path} /></> : null}
      </div>;
    })}
  </div>;
}

function SandboxDeniedNotice({ t }: { t: Translator }) {
  return (
    <div className="flex items-start gap-1.5 border-t border-warning/30 bg-warning/5 px-3 py-2 text-[11px] text-warning">
      <CircleAlert className="mt-0.5 size-3.5 shrink-0" />
      <span>{t("transcript.codeSandboxDeniedHint")}</span>
    </div>
  );
}

function PipelineVerificationNotice({ t }: { t: Translator }) {
  return (
    <div className="flex items-start gap-1.5 border-t border-warning/30 bg-warning/5 px-3 py-2 text-[11px] text-warning">
      <CircleAlert className="mt-0.5 size-3.5 shrink-0" />
      <span>{t("transcript.codePipelineVerificationHint")}</span>
    </div>
  );
}

function CommandDiagnosticList({ callID, diagnostics, hideTitle = false, sessionID, t, title }: { callID?: string; diagnostics: UnknownRecord[]; hideTitle?: boolean; sessionID?: string; t: Translator; title?: string }) {
  return (
    <section className="border-t border-border/50 px-3 py-2">
      {!hideTitle ? (
        <div className="mb-1 text-[10px] font-medium text-muted-foreground">
          {title ?? replace(t("transcript.codeDiagnostics"), { count: String(diagnostics.length) })}
        </div>
      ) : null}
      <div className="max-h-64 overflow-auto">
        {diagnostics.slice(0, 500).map((diagnostic, index) => {
          const path = readString(diagnostic, "path");
          const providedRelativePath = readString(diagnostic, "relativePath");
          const relativePath = providedRelativePath || path || readString(diagnostic, "rawPath");
          const line = readNumber(diagnostic, "line") ?? 1;
          const column = readNumber(diagnostic, "column");
          const excerpt = readString(diagnostic, "excerpt");
          const severity = readString(diagnostic, "severity");
          const rawCode = readString(diagnostic, "code");
          const source = readString(diagnostic, "source");
          const badge = rawCode && rawCode !== "default" ? rawCode : source;
          const SeverityIcon = severity === "error" || severity === "warning" ? CircleAlert : Info;
          const previewable = Boolean(sessionID && path && excerpt);
          const content = (
            <>
              <SeverityIcon className={cn("mt-0.5 size-3.5 shrink-0", severity === "error" ? "text-destructive" : severity === "warning" ? "text-warning" : "text-muted-foreground")} />
              <span className="min-w-0">
                {readString(diagnostic, "name") ? <span className="block break-words text-left text-[11px] font-medium">{readString(diagnostic, "name")}</span> : null}
                {readString(diagnostic, "package") ? <code className="block truncate text-[10px] text-muted-foreground">{readString(diagnostic, "package")}</code> : null}
                {relativePath ? <code className="block truncate font-mono text-[10px] text-muted-foreground">
                  {relativePath}:{line}{column != null && column > 0 ? `:${column}` : ""}
                </code> : null}
                <span className="block whitespace-pre-wrap break-words text-left text-[11px] leading-4 text-foreground/85">
                  {readString(diagnostic, "message")}
                  {badge ? <code className="ml-1.5 inline-block rounded bg-muted px-1 py-px text-[10px] text-muted-foreground">{badge}</code> : null}
                </span>
              </span>
            </>
          );
          return previewable ? (
            <button
              key={`${path}:${line}:${column ?? 0}:${index}`}
              aria-label={`${t("transcript.codeOpenInWorkspace")} ${relativePath}:${line}:${column ?? 1}`}
              className="group/code-diagnostic grid w-full grid-cols-[1rem_minmax(0,1fr)_1rem] gap-1.5 rounded-sm px-1 py-1.5 text-left transition-colors hover:bg-interactive-hover dark:hover:bg-white/[0.04]"
              type="button"
              onClick={() => requestProjectFileReveal({
                absolutePath: path,
                column: column ?? undefined,
                fallback: {
                  callID,
                  content: excerpt,
                  focusLine: line,
                  lineStart: readNumber(diagnostic, "lineStart") ?? line,
                  lineStep: 1,
                  path,
                  sessionID: sessionID!,
                  source: "diagnostic",
                  truncated: true,
                },
                line,
                relativePath: providedRelativePath,
                sessionID: sessionID!,
              })}
            >
              {content}
              <PanelRightOpen aria-hidden="true" className="mt-0.5 size-3.5 text-muted-foreground opacity-0 transition-opacity group-hover/code-diagnostic:opacity-100" />
            </button>
          ) : (
            <div key={`${path}:${line}:${column ?? 0}:${index}`} className="grid grid-cols-[1rem_minmax(0,1fr)] gap-1.5 px-1 py-1.5">{content}</div>
          );
        })}
      </div>
    </section>
  );
}

export function ToolHoverCopyButton({ className, text }: { className?: string; text: string }) {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);
  const resetTimer = useRef<number | null>(null);
  useEffect(() => () => {
    if (resetTimer.current) {
      window.clearTimeout(resetTimer.current);
    }
  }, []);
  if (!text) {
    return null;
  }
  return (
    <Button
      aria-label={copied ? t("common.copied") : t("common.copy")}
      className={cn("size-6 bg-transparent opacity-0 transition-opacity hover:opacity-100", className)}
      size="icon-xs"
      tabIndex={-1}
      type="button"
      variant="ghost"
      onClick={(event) => {
        event.preventDefault();
        event.stopPropagation();
        void copyText(text).then(() => {
          setCopied(true);
          if (resetTimer.current) {
            window.clearTimeout(resetTimer.current);
          }
          resetTimer.current = window.setTimeout(() => setCopied(false), 1500);
        });
      }}
    >
      {copied ? <Check className="text-success" /> : <Copy />}
    </Button>
  );
}

function joinTerminalOutput(stdout: string, stderr: string) {
  if (!stdout) {
    return stderr;
  }
  if (!stderr) {
    return stdout;
  }
  return stdout + (stdout.endsWith("\n") ? "" : "\n") + stderr;
}

function GitStatusDetails({ output, t }: { output: UnknownRecord | null; t: Translator }) {
  if (!output) {
    return <EmptyLine>{t("transcript.codeWaitingResult")}</EmptyLine>;
  }
  if (output.ok === false) {
    return <ErrorDetail output={output} t={t} />;
  }
  const files = readRecordArray(output, "files");
  const branch = readString(output, "branch") || shortHash(readString(output, "head")) || t("transcript.codeDetached");
  const clean = readBoolean(output, "clean");
  const ahead = readNumber(output, "ahead") ?? 0;
  const behind = readNumber(output, "behind") ?? 0;
  return (
    <div className="space-y-2">
      <div className="flex min-w-0 items-center gap-2 text-[12px]">
        <GitBranch className="size-3.5 shrink-0 text-muted-foreground" />
        <code className="min-w-0 truncate font-mono text-foreground/90">{branch}</code>
        <span className={cn("ml-auto shrink-0 text-[11px]", clean ? "text-success" : "text-muted-foreground")}>
          {clean ? t("transcript.codeGitClean") : t("transcript.codeGitChanged")}
        </span>
      </div>
      <MetricRow
        metrics={[
          metric(readNumber(output, "fileCount"), t("transcript.codeFilesLabel")),
          metric(readNumber(output, "stagedCount"), t("transcript.codeStaged")),
          metric(readNumber(output, "unstagedCount"), t("transcript.codeUnstaged")),
          metric(readNumber(output, "untrackedCount"), t("transcript.codeUntracked")),
          metric(readNumber(output, "conflictedCount"), t("transcript.codeConflicts")),
        ]}
      />
      {ahead || behind ? (
        <div className="text-[11px] text-muted-foreground">
          {ahead ? replace(t("transcript.codeAhead"), { count: String(ahead) }) : null}
          {ahead && behind ? " · " : null}
          {behind ? replace(t("transcript.codeBehind"), { count: String(behind) }) : null}
        </div>
      ) : null}
      <GitStatusFileList files={files} t={t} />
    </div>
  );
}

function GitStatusFileList({ files, t }: { files: UnknownRecord[]; t: Translator }) {
  const visible = files.slice(0, 200);
  if (visible.length === 0) {
    return null;
  }
  return (
    <div className="max-h-72 overflow-auto border-t border-border/50 pt-1">
      {visible.map((file, index) => {
        const path = readString(file, "path");
        const originalPath = readString(file, "originalPath");
        const status = `${readString(file, "indexStatus")}${readString(file, "worktreeStatus")}`;
        return (
          <div key={`${path}:${index}`} className="grid min-h-6 grid-cols-[2rem_minmax(0,1fr)] items-center gap-1 text-[11px]">
            <code className={cn("font-mono", gitKindTone(readString(file, "kind")))}>{status}</code>
            <div className="flex min-w-0 items-center gap-1 font-mono text-foreground/85">
              {originalPath ? <span className="min-w-0 truncate text-muted-foreground line-through">{originalPath}</span> : null}
              {originalPath ? <ArrowRight className="size-3 shrink-0 text-muted-foreground" /> : null}
              <span className="min-w-0 truncate">{path}</span>
            </div>
          </div>
        );
      })}
      <OmittedCount count={files.length - visible.length} t={t} />
    </div>
  );
}

function GitDiffDetails({ output, t }: { output: UnknownRecord | null; t: Translator }) {
  const [selectedPath, setSelectedPath] = useState<string | undefined>(undefined);
  if (!output) {
    return <EmptyLine>{t("transcript.codeWaitingResult")}</EmptyLine>;
  }
  if (output.ok === false) {
    return <ErrorDetail output={output} t={t} />;
  }
  const files = readRecordArray(output, "files");
  const diff = readString(output, "diff");
  const visible = files.slice(0, 100);
  const activePath = selectedPath ?? (visible.length > 0 ? readString(visible[0], "path") : undefined);
  return (
    <div className="space-y-2">
      <MetricRow
        metrics={[
          metric(readNumber(output, "fileCount"), t("transcript.codeFilesLabel")),
          metric(readNumber(output, "additions"), t("transcript.codeAdditions"), "text-git-added"),
          metric(readNumber(output, "deletions"), t("transcript.codeDeletions"), "text-git-deleted"),
        ]}
      />
      {visible.length > 0 ? (
        <div className="max-h-64 overflow-auto border-t border-border/50 pt-1">
          {visible.map((file, index) => {
            const path = readString(file, "path");
            const originalPath = readString(file, "originalPath");
            const selected = Boolean(diff && path && activePath === path);
            const rowClass = cn(
              "grid min-h-6 w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-2 rounded px-1.5 text-left text-[11px]",
              diff && path && "transition-colors hover:bg-interactive-hover dark:hover:bg-white/[0.04]",
              selected && "bg-interactive-selected text-foreground dark:bg-white/[0.06]",
            );
            const content = (
              <>
                <div className="flex min-w-0 items-center gap-1 font-mono text-foreground/85">
                  {originalPath ? <span className="min-w-0 truncate text-muted-foreground">{originalPath}</span> : null}
                  {originalPath ? <ArrowRight className="size-3 shrink-0 text-muted-foreground" /> : null}
                  <span className="min-w-0 truncate">{path}</span>
                </div>
                <span className="shrink-0 font-mono">
                  <span className="text-git-added">+{readNumber(file, "additions") ?? 0}</span>{" "}
                  <span className="text-git-deleted">-{readNumber(file, "deletions") ?? 0}</span>
                </span>
              </>
            );
            return diff && path ? (
              <button key={`${path}:${index}`} className={rowClass} type="button" onClick={() => setSelectedPath(path)}>{content}</button>
            ) : (
              <div key={`${path}:${index}`} className={rowClass}>{content}</div>
            );
          })}
          <OmittedCount count={files.length - visible.length} t={t} />
        </div>
      ) : null}
      {diff ? <InlinePatchDiff patch={diff} selectedPath={activePath} showHeader={visible.length > 1} truncated={readBoolean(output, "truncated")} /> : files.length === 0 ? <EmptyLine>{t("transcript.codeNoChanges")}</EmptyLine> : null}
    </div>
  );
}

function GitLogDetails({ locale, output, t }: { locale: string; output: UnknownRecord | null; t: Translator }) {
  if (!output) {
    return <EmptyLine>{t("transcript.codeWaitingResult")}</EmptyLine>;
  }
  if (output.ok === false) {
    return <ErrorDetail output={output} t={t} />;
  }
  const commits = readRecordArray(output, "commits");
  if (commits.length === 0) {
    return <EmptyLine>{t("transcript.codeNoCommits")}</EmptyLine>;
  }
  return (
    <div className="max-h-80 overflow-auto">
      {commits.map((commit, index) => (
        <div key={`${readString(commit, "hash")}:${index}`} className="grid grid-cols-[4.5rem_minmax(0,1fr)] gap-2 border-b border-border/40 py-1.5 last:border-b-0">
          <code className="font-mono text-[11px] text-muted-foreground">{readString(commit, "shortHash")}</code>
          <div className="min-w-0">
            <div className="truncate text-[12px] text-foreground/90">{readString(commit, "subject")}</div>
            <div className="mt-0.5 flex min-w-0 flex-wrap gap-x-2 text-[10px] text-muted-foreground">
              <span className="min-w-0 truncate">{readString(commit, "authorName")}</span>
              <span className="min-w-0 truncate">{formatDate(readString(commit, "authoredAt"), locale)}</span>
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

function GitWriteDetails({ name, output, t }: { name: string; output: UnknownRecord | null; t: Translator }) {
  if (!output) {
    return <EmptyLine>{t("transcript.codeWaitingResult")}</EmptyLine>;
  }
  if (output.ok === false) {
    return <ErrorDetail output={output} t={t} />;
  }
  const commit = toRecord(output.commit);
  const statusKey = name === "builtin_git_stage"
    ? "transcript.codeGitStaged"
    : name === "builtin_git_unstage"
      ? "transcript.codeGitUnstaged"
      : "transcript.codeGitCommitted";
  return (
    <div className="space-y-2">
      <div className="flex min-w-0 items-center gap-2 text-[12px]">
        <CheckCircle2 className="size-3.5 shrink-0 text-success" />
        <span className="shrink-0 text-foreground/90">{t(statusKey)}</span>
        {commit ? <code className="min-w-0 truncate font-mono text-muted-foreground">{readString(commit, "shortHash")}</code> : null}
        {commit ? <span className="min-w-0 truncate text-muted-foreground">{readString(commit, "subject")}</span> : null}
      </div>
      <MetricRow
        metrics={[
          metric(readNumber(output, "stagedCount"), t("transcript.codeStaged")),
          metric(readNumber(output, "unstagedCount"), t("transcript.codeUnstaged")),
          metric(readNumber(output, "untrackedCount"), t("transcript.codeUntracked")),
          metric(readNumber(output, "conflictedCount"), t("transcript.codeConflicts")),
        ]}
      />
      <GitStatusFileList files={readRecordArray(output, "files")} t={t} />
    </div>
  );
}

function FileDetails({
  callID,
  input,
  locale,
  name,
  output,
  sessionID,
  t,
}: {
  callID?: string;
  input: UnknownRecord | null;
  locale: string;
  name: string;
  output: UnknownRecord | null;
  sessionID?: string;
  t: Translator;
}) {
  if (output?.ok === false) {
    return <ErrorDetail output={output} t={t} />;
  }
  const path = preferredPath(output) || preferredPath(input);
  const entries = readRecordArray(output, "entries");
  const matches = readRecordArray(output, "matches");
  const content = readString(output, "content");
  const compactPreviewTool = name === "builtin_file_read" || name === "builtin_file_slice" || name === "builtin_file_write";
  const previewContent = name === "builtin_file_write" ? readString(input, "content") : content;
  const previewable = Boolean(sessionID && path && previewContent && compactPreviewTool && output);
  const order = readString(output, "order");
  const lineStart = name === "builtin_file_slice" && order === "reverse"
    ? readNumber(output, "end") ?? 1
    : readNumber(output, "start") ?? 1;
  if (!output) {
    return <EmptyLine>{t("transcript.codeWaitingResult")}</EmptyLine>;
  }
  if (compactPreviewTool) {
    const fileType = fileTypeLabel(path);
    // Older slices have no EOF information. Only a forward read from the
    // first line can confirm that the preview covers the whole file.
    const partial = readBoolean(output, "truncated") || (name === "builtin_file_slice" &&
      (output.hasMore !== false || lineStart !== 1 || order === "reverse"));
    const metadata = name === "builtin_file_write"
      ? [fileType, formatOptionalBytes(readNumber(output, "bytes")), t("transcript.codeSaved")]
      : [
          fileType,
          formatCount(readNumber(output, "chars") ?? Array.from(content).length, t("transcript.codeCharacters"), locale),
          partial ? t("transcript.codePartialContent") : t("transcript.codeReadOnlySnapshot"),
        ];
    return (
      <div className="flex min-w-0 items-center justify-between gap-3">
        <FileResultMeta values={metadata} />
        {previewable ? (
          <Button
            className="shrink-0 text-muted-foreground"
            size="xs"
            type="button"
            variant="ghost"
            onClick={() =>
              requestProjectFileReveal({
                absolutePath: readString(output, "path") || readString(input, "path"),
                fallback: {
                  callID,
                  content: previewContent,
                  lineStart: name === "builtin_file_write" ? 1 : lineStart,
                  lineStep: order === "reverse" ? -1 : 1,
                  path,
                  sessionID: sessionID!,
                  source: name === "builtin_file_slice" ? "slice" : name === "builtin_file_write" ? "write" : "read",
                  truncated: name !== "builtin_file_write" && partial,
                },
                line: name === "builtin_file_write" ? 1 : lineStart,
                relativePath: readString(output, "relativePath"),
                rootPath: readString(output, "root"),
                sessionID: sessionID!,
              })
            }
          >
            <PanelRightOpen />
            {t("transcript.codeOpenPreview")}
          </Button>
        ) : null}
      </div>
    );
  }
  if (name === "builtin_file_delete") {
    return <FileResultMeta values={[t("transcript.codeDeleted")]} />;
  }
  if (name === "builtin_file_copy") {
    return (
      <FileResultMeta
        values={[
          fileObjectTypeLabel(readString(output, "copied"), t),
          formatOptionalBytes(readNumber(output, "bytes")),
          t("transcript.codeCopied"),
        ]}
      />
    );
  }
  if (name === "builtin_file_move") {
    return <FileResultMeta values={[t("transcript.codeMoved")]} />;
  }
  if (name === "builtin_file_stat") {
    if (output.exists === false) {
      return <FileResultMeta values={[t("transcript.codeMissing")]} />;
    }
    const objectType = readString(output, "type");
    const mtime = readString(output, "mtime");
    return (
      <FileResultMeta
        values={[
          fileObjectTypeLabel(objectType, t),
          formatOptionalBytes(objectType === "file" ? readNumber(output, "size") : null),
          mtime ? replace(t("transcript.codeModifiedAt"), { time: formatDate(mtime, locale) }) : "",
        ]}
      />
    );
  }
  if (name === "builtin_file_list") {
    return (
      <div className="space-y-2">
        <FileResultMeta
          values={[
            replace(t("transcript.codeItems"), { count: formatNumber(readNumber(output, "totalCount") ?? entries.length, locale) }),
            searchCoverageSummary(output.complete, output.skipped, t) || (readBoolean(output, "truncated") ? t("transcript.codePartialResults") : ""),
          ]}
        />
        {entries.length > 0 ? <FileEntryList entries={entries} showPath={readBoolean(output, "recursive")} t={t} /> : null}
      </div>
    );
  }
  if (name === "builtin_file_search") {
    const filesOnly = readString(output, "outputMode") === "files";
    const files = Array.isArray(output.files) ? output.files.filter((path): path is string => typeof path === "string") : [];
    return (
      <div className="space-y-2">
        <FileResultMeta
          values={[
            filesOnly
              ? (() => {
                  const fileCount = readNumber(output, "fileCount") ?? files.length;
                  return replace(
                    t(fileCount === 1 ? "transcript.codeFilesOne" : "transcript.codeFiles"),
                    { count: formatNumber(fileCount, locale) },
                  );
                })()
              : replace(t("transcript.codeMatches"), { count: formatNumber(readNumber(output, "matchCount") ?? matches.length, locale) }),
            replace(t("transcript.codeScannedFiles"), { count: formatNumber(readNumber(output, "filesScanned") ?? 0, locale) }),
            readString(output, "searchType") === "regex" ? t("transcript.codeRegexSearch") : t("transcript.codeLiteralSearch"),
            output.caseSensitive === false ? t("transcript.codeCaseInsensitive") : "",
            searchCoverageSummary(output.complete, output.skipped, t) || (readBoolean(output, "resultsCapped") ? t("transcript.codePartialResults") : ""),
          ]}
        />
        {filesOnly ? <FileEntryList entries={files.map((path) => ({ path, type: "file" }))} showPath t={t} /> : matches.length > 0 ? (
          <FileMatchList
            callID={callID}
            matches={matches}
            rootPath={readString(output, "root")}
            sessionID={sessionID}
            t={t}
          />
        ) : null}
      </div>
    );
  }
  return null;
}

function FileEntryList({ entries, showPath = false, t }: { entries: UnknownRecord[]; showPath?: boolean; t: Translator }) {
  const visible = entries.slice(0, 200);
  return (
    <div className="max-h-72 overflow-auto border-t border-border/50 pt-1">
      {visible.map((entry, index) => {
        const directory = readString(entry, "type") === "dir";
        return (
          <div key={`${readString(entry, "path")}:${index}`} className="grid min-h-6 grid-cols-[1rem_minmax(0,1fr)_auto] items-center gap-1 text-[11px]">
            {directory ? <Folder className="size-3 text-muted-foreground" /> : <File className="size-3 text-muted-foreground" />}
            <span className="min-w-0 truncate font-mono text-foreground/85">{showPath ? readString(entry, "path") : readString(entry, "name") || readString(entry, "path")}</span>
            {readNumber(entry, "size") != null ? <span className="text-muted-foreground">{formatBytes(readNumber(entry, "size") || 0)}</span> : null}
          </div>
        );
      })}
      <OmittedCount count={entries.length - visible.length} t={t} />
    </div>
  );
}

function FileMatchList({ callID, matches, rootPath, sessionID, t }: { callID?: string; matches: UnknownRecord[]; rootPath?: string; sessionID?: string; t: Translator }) {
  const visible = matches.slice(0, 200);
  return (
    <div className="max-h-72 overflow-auto border-t border-border/50 pt-1">
      {visible.map((match, index) => {
        const path = readString(match, "path");
        const line = readNumber(match, "line") ?? 1;
        const excerpt = readString(match, "excerpt") || readString(match, "text");
        const previewable = Boolean(sessionID && path && excerpt);
        const matchRelativePath = readString(match, "relativePath");
        const isAbsolute = path ? path.startsWith("/") || /^[a-z]:[\\/]/i.test(path) : false;
        const resolvedAbsolutePath = isAbsolute ? path : rootPath ? `${rootPath.replace(/[\\/]+$/, "")}/${path}` : undefined;
        const resolvedRelativePath = matchRelativePath || (!isAbsolute ? path : displayPathWithinRoot(path, rootPath) || undefined);
        const displayPath = resolvedRelativePath || path;
        const content = (
          <>
            <code className="block truncate font-mono text-muted-foreground">{displayPath}:{line}</code>
            <span className="whitespace-pre-wrap break-words text-left font-mono leading-4 text-foreground/85">{readString(match, "text")}</span>
          </>
        );
        return previewable ? (
          <button
            key={`${path}:${line}:${index}`}
            className="grid w-full grid-cols-[minmax(0,1fr)] rounded-sm px-1 py-1 text-left text-[11px] transition-colors hover:bg-interactive-hover dark:hover:bg-white/[0.04]"
            type="button"
            onClick={() => requestProjectFileReveal({
              absolutePath: resolvedAbsolutePath || path,
              fallback: {
                callID,
                content: excerpt,
                lineStart: readNumber(match, "lineStart") ?? line,
                lineStep: 1,
                path,
                sessionID: sessionID!,
                source: "search",
                truncated: true,
              },
              line,
              relativePath: resolvedRelativePath,
              rootPath,
              sessionID: sessionID!,
            })}
          >
            {content}
          </button>
        ) : (
          <div key={`${path}:${line}:${index}`} className="grid grid-cols-[minmax(0,1fr)] px-1 py-1 text-[11px]">{content}</div>
        );
      })}
      <OmittedCount count={matches.length - visible.length} t={t} />
    </div>
  );
}

function ErrorDetail({ output, t }: { output: UnknownRecord; t: Translator }) {
  const missingPath = isMissingPathResult(output);
  const reason = readString(output, "reason");
  const detail = readString(output, "detail") || readString(output, "error") || reason;
  const friendlyDetail = codeErrorMessage(output, t);
  const hint = codeErrorHint(reason, output, t) || readString(output, "hint");
  return (
    <div className={cn("max-h-48 overflow-auto border-t pt-2 text-[11px]", missingPath ? "border-warning/30" : "border-destructive/30")} role={missingPath ? "status" : "alert"}>
      <div className={cn("flex items-start gap-1.5", missingPath ? "text-warning" : "text-destructive")}>
        <CircleAlert className="mt-0.5 size-3.5 shrink-0" />
        <span className="break-words">{friendlyDetail || detail || t("transcript.toolFailed")}</span>
      </div>
      {hint ? <div className="mt-1 break-words pl-5 text-muted-foreground">{hint}</div> : null}
      <DiagnosticFilePaths paths={readStringArray(output, "unsupportedPaths")} />
    </div>
  );
}

function codeLanguageMeta(output: UnknownRecord, t: Translator) {
  const language = readString(output, "language");
  const server = readString(output, "server");
  const languageLabel = language === "go" ? "Go" : language === "typescript" ? "TypeScript / JavaScript" : language;
  return [
    [languageLabel, server].filter(Boolean).join(" · "),
    readBoolean(output, "rootFallback") ? t("transcript.codeRootFallback") : "",
  ].filter(Boolean);
}

function codeErrorMessage(output: UnknownRecord, t: Translator) {
  const reason = readString(output, "reason");
  const server = readString(output, "server") || t("transcript.codeLanguageServer");
  const keys: Record<string, string> = {
    cancelled: "transcript.codeErrorCancelled",
    document_too_large: "transcript.codeErrorDocumentTooLarge",
    invalid_position: "transcript.codeErrorInvalidPosition",
    language_ambiguous: "transcript.codeErrorLanguageAmbiguous",
    language_not_supported: "transcript.codeErrorLanguageUnsupported",
    language_server_capacity: "transcript.codeErrorServerCapacity",
    language_server_crashed: "transcript.codeErrorServerCrashed",
    language_server_initialize_failed: "transcript.codeErrorServerInitialize",
    language_server_protocol_error: "transcript.codeErrorProtocol",
    language_server_start_failed: "transcript.codeErrorServerStart",
    language_server_timeout: "transcript.codeErrorServerTimeout",
    language_server_unavailable: "transcript.codeErrorServerUnavailable",
    mixed_language_targets: "transcript.codeErrorMixedTargets",
    path_not_authorized: "transcript.codeErrorPathUnauthorized",
    path_not_found: "transcript.codePathNotFoundDetail",
    rename_conflict: "transcript.codeErrorRenameConflict",
    rename_failed: "transcript.codeErrorRenameFailed",
    rename_no_changes: "transcript.codeErrorRenameNoChanges",
    rename_not_available: "transcript.codeErrorRenameNotAvailable",
    rename_outside_project: "transcript.codeErrorRenameOutsideProject",
    rename_rejected: "transcript.codeErrorRenameRejected",
    rename_too_large: "transcript.codeErrorRenameTooLarge",
    unsafe_workspace_edit: "transcript.codeErrorUnsafeWorkspaceEdit",
  };
  const key = keys[reason];
  return key ? replace(t(key), { server }) : "";
}

function codeErrorHint(reason: string, output: UnknownRecord, t: Translator) {
  if (reason === "path_not_found") {
    return t("transcript.codePathNotFoundHint");
  }
  if (reason === "language_server_unavailable") {
    return replace(t("transcript.codeErrorHintInstall"), { server: readString(output, "server") || t("transcript.codeLanguageServer") });
  }
  if (reason === "language_ambiguous") {
    return t("transcript.codeErrorHintLanguage");
  }
  if (reason === "mixed_language_targets") {
    return t("transcript.codeErrorHintSplitTargets");
  }
  return "";
}

function CodeOutput({ destructive, label, text, truncated }: { destructive?: boolean; label: string; text: string; truncated?: boolean }) {
  const { t } = useI18n();
  return (
    <section className="border-t border-border/50 pt-2">
      <div className="mb-1 flex items-center gap-2">
        <DetailLabel>{label}</DetailLabel>
        {truncated ? <span className="text-[10px] text-warning">{t("transcript.codeTruncated")}</span> : null}
      </div>
      <pre className={cn("block max-h-80 w-full min-w-0 max-w-full overflow-auto whitespace-pre font-mono text-[11px] leading-4 text-foreground/80", destructive && "text-destructive/90")}>{text}</pre>
    </section>
  );
}

function MetricRow({ metrics }: { metrics: Array<{ className?: string; label: string; value: number } | null> }) {
  const visible = metrics.filter((item): item is { className?: string; label: string; value: number } => item != null);
  if (visible.length === 0) {
    return null;
  }
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-muted-foreground">
      {visible.map((item) => (
        <span key={item.label} className={item.className}>
          <strong className="font-mono font-medium text-foreground/90">{item.value}</strong> {item.label}
        </span>
      ))}
    </div>
  );
}

function FileResultMeta({ values }: { values: string[] }) {
  const visible = values.filter(Boolean);
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1 text-[11px] text-muted-foreground">
      {visible.map((value, index) => (
        <span key={`${value}:${index}`} className="inline-flex items-center gap-1.5">
          {index > 0 ? <span aria-hidden="true">·</span> : null}
          <span>{value}</span>
        </span>
      ))}
    </div>
  );
}

function DetailLabel({ children }: { children: ReactNode }) {
  return <div className="text-[10px] font-medium text-muted-foreground">{children}</div>;
}

function EmptyLine({ children }: { children: ReactNode }) {
  return <div className="text-[11px] text-muted-foreground">{children}</div>;
}

function OmittedCount({ count, t }: { count: number; t: Translator }) {
  return count > 0 ? <div className="py-1 text-[10px] text-muted-foreground">{replace(t("transcript.codeMoreItems"), { count: String(count) })}</div> : null;
}

function metric(value: number | null, label: string, className?: string) {
  return value == null ? null : { className, label, value };
}

function toRecord(value: unknown): UnknownRecord | null {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value as UnknownRecord;
  }
  if (typeof value !== "string" || !value.trim()) {
    return null;
  }
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as UnknownRecord) : null;
  } catch {
    return null;
  }
}

function readString(record: UnknownRecord | null, key: string) {
  return typeof record?.[key] === "string" ? (record[key] as string) : "";
}

function readNumber(record: UnknownRecord | null, key: string) {
  return typeof record?.[key] === "number" && Number.isFinite(record[key]) ? (record[key] as number) : null;
}

function readBoolean(record: UnknownRecord | null, key: string) {
  return record?.[key] === true;
}

function readRecordArray(record: UnknownRecord | null, key: string) {
  const value = record?.[key];
  return Array.isArray(value) ? value.map(toRecord).filter((item): item is UnknownRecord => item != null) : [];
}

function readStringArray(record: UnknownRecord | null, key: string): string[] {
  const value = record?.[key];
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

function preferredPath(record: UnknownRecord | null) {
  return readString(record, "relativePath") || readString(record, "path");
}

function resolveVerificationAttention(output: UnknownRecord | null) {
  const verificationWarning = hasPipelineVerificationWarning(output);
  const incompleteTestVerification = hasIncompleteTestVerification(output);
  const unconfirmedTestCompletion = incompleteTestVerification && readString(output, "verificationStatus") === "completed";
  const warningTestVerification = incompleteTestVerification && !unconfirmedTestCompletion;
  return { verificationWarning, incompleteTestVerification, unconfirmedTestCompletion, warningTestVerification };
}

function displayPathWithinRoot(filePath: string, rootPath?: string) {
  if (!rootPath) {
    return "";
  }
  const normalizedRoot = rootPath.replace(/[\\/]+$/, "");
  if (!normalizedRoot) {
    return "";
  }
  const matchesPrefix = (prefix: string) =>
    filePath.startsWith(prefix)
    || (/^[a-z]:/i.test(normalizedRoot) && filePath.toLowerCase().startsWith(prefix.toLowerCase()));
  if (matchesPrefix(`${normalizedRoot}/`) || matchesPrefix(`${normalizedRoot}\\`)) {
    return filePath.slice(normalizedRoot.length + 1);
  }
  return "";
}

function formatDuration(milliseconds: number) {
  if (milliseconds < 1000) {
    return `${Math.max(0, Math.round(milliseconds))}ms`;
  }
  return `${(milliseconds / 1000).toFixed(milliseconds < 10000 ? 1 : 0)}s`;
}

function formatOptionalBytes(bytes: number | null) {
  return bytes == null ? "" : formatBytes(bytes);
}

function formatCount(value: number, label: string, locale: string) {
  return `${formatNumber(value, locale)} ${label}`;
}

function formatNumber(value: number, locale: string) {
  return new Intl.NumberFormat(locale).format(value);
}

function fileObjectTypeLabel(type: string, t: Translator) {
  switch (type) {
    case "file":
      return t("transcript.codeFile");
    case "dir":
    case "directory":
      return t("transcript.codeDirectory");
    case "symlink":
      return t("transcript.codeSymlink");
    case "other":
      return t("transcript.codeOtherFileType");
    default:
      return "";
  }
}

function fileTypeLabel(path: string) {
  const filename = path.split(/[\\/]/).filter(Boolean).pop() || "";
  const dot = filename.lastIndexOf(".");
  if (dot <= 0 || dot === filename.length - 1) {
    return "";
  }
  const extension = filename.slice(dot + 1).toLowerCase();
  const labels: Record<string, string> = {
    cjs: "JavaScript",
    css: "CSS",
    go: "Go",
    htm: "HTML",
    html: "HTML",
    js: "JavaScript",
    json: "JSON",
    jsx: "JSX",
    markdown: "Markdown",
    md: "Markdown",
    mjs: "JavaScript",
    py: "Python",
    sh: "Shell",
    ts: "TypeScript",
    tsx: "TSX",
    txt: "Text",
    yaml: "YAML",
    yml: "YAML",
    zsh: "Shell",
  };
  return labels[extension] || extension.toUpperCase();
}

function formatDate(value: string, locale: string) {
  const date = new Date(value);
  if (!value || Number.isNaN(date.getTime())) {
    return value;
  }
  return new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(date);
}

function gitKindTone(kind: string) {
  if (kind === "added" || kind === "untracked") {
    return "text-git-added";
  }
  if (kind === "deleted") {
    return "text-git-deleted";
  }
  if (kind === "renamed") {
    return "text-git-renamed";
  }
  if (kind === "conflicted") {
    return "text-git-conflicted";
  }
  return "text-git-modified";
}

function countSummary(
  record: UnknownRecord | null,
  key: string,
  messageKey: string,
  t: Translator,
  singularMessageKey?: string,
) {
  const count = readNumber(record, key);
  if (count == null) {
    return "";
  }
  const templateKey = count === 1 && singularMessageKey ? singularMessageKey : messageKey;
  return replace(t(templateKey), { count: String(count) });
}

function replace(template: string, values: Record<string, string>) {
  return Object.entries(values).reduce((text, [key, value]) => text.replace(`{${key}}`, value), template);
}

function shortHash(value: string) {
  return value.slice(0, 8);
}

function compactText(value: string, limit: number) {
  return value.length > limit ? `${value.slice(0, limit)}...` : value;
}
