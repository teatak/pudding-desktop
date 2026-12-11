import * as monaco from "monaco-editor/editor";
import "monaco-editor/basic-languages/monaco.contribution";
import "monaco-editor/editor/contrib/folding/browser/folding";
import EditorWorker from "monaco-editor/editor/editor.worker?worker";
import { useEffect, useRef, useState } from "react";

import { useEditorTypography } from "@/components/EditorTypographyProvider";
import { useI18n } from "@/i18n";
import { cn } from "@/lib/utils";
import { observeEditorLayout } from "@/lib/editorLayout";
import { useTheme } from "@/theme/theme";
import { monacoLanguageFromPath } from "../project/ProjectEditor";

const nlsDiffMessages: Record<string, Record<number, string>> = {
  "zh-CN": {
    140: "折叠未变更区域",
    141: "{0} 行隐藏内容",
    142: "点击或拖动向上展开更多",
    143: "显示未变更区域",
    144: "点击或拖动向下展开更多",
    145: "{0} 行隐藏内容",
    146: "双击展开",
  },
  "zh-TW": {
    140: "折疊未變更區域",
    141: "{0} 行隱藏內容",
    142: "按一下或拖曳向上展開更多",
    143: "顯示未變更區域",
    144: "按一下或拖曳向下展開更多",
    145: "{0} 行隱藏內容",
    146: "按兩下展開",
  },
};

function ensureMonacoDiffNLS(locale: string) {
  const messages =
    nlsDiffMessages[locale] ?? (locale.startsWith("zh") ? nlsDiffMessages["zh-CN"] : null);
  if (!messages) return;
  const current = (globalThis as Record<string, unknown>)._VSCODE_NLS_MESSAGES;
  const target = Array.isArray(current) ? current : [];
  for (const [key, val] of Object.entries(messages)) {
    target[Number(key)] = val;
  }
  (globalThis as Record<string, unknown>)._VSCODE_NLS_MESSAGES = target;
}

type MonacoScope = typeof self & {
  MonacoEnvironment?: { getWorker: () => Worker };
};

if (!(self as MonacoScope).MonacoEnvironment) {
  (self as MonacoScope).MonacoEnvironment = {
    getWorker: () => new EditorWorker(),
  };
}

const lightTheme = "pudding-project-light";
const darkTheme = "pudding-project-dark";

monaco.languages.register({ id: "diff" });
monaco.languages.setMonarchTokensProvider("diff", {
  tokenizer: { root: [
    [/^(?:diff |index |--- |\+\+\+ |@@).*$/, "diff.header"],
    [/^\+.*$/, "diff.add"],
    [/^-.*$/, "diff.remove"],
  ] },
});

monaco.editor.defineTheme(lightTheme, {
  base: "vs",
  inherit: true,
  rules: [{ token: "diff.header", foreground: "0550ae" }, { token: "diff.add", foreground: "116329" }, { token: "diff.remove", foreground: "a40e26" }],
  colors: {
    "editor.background": "#ffffff",
    "editorGutter.background": "#ffffff",
    "editor.lineHighlightBackground": "#f5f5f5",
    "editor.selectionBackground": "#add6ff",
    "editor.inactiveSelectionBackground": "#add6ff",
    "editor.selectionHighlightBackground": "#00000000",
    "editorLineNumber.foreground": "#737373",
    "editorLineNumber.activeForeground": "#262626",
    "diffEditor.insertedTextBackground": "#22c55e36",
    "diffEditor.removedTextBackground": "#ef444433",
    "diffEditor.insertedLineBackground": "#22c55e1e",
    "diffEditor.removedLineBackground": "#ef44441a",
    "diffEditorGutter.insertedLineBackground": "#22c55e1e",
    "diffEditorGutter.removedLineBackground": "#ef44441a",
    "diffEditor.diagonalFill": "#00000010",
    "diffEditorOverview.insertedForeground": "#16a34a66",
    "diffEditorOverview.removedForeground": "#dc262666",
  },
});

monaco.editor.defineTheme(darkTheme, {
  base: "vs-dark",
  inherit: true,
  rules: [{ token: "diff.header", foreground: "79c0ff" }, { token: "diff.add", foreground: "7ee787" }, { token: "diff.remove", foreground: "ffa198" }],
  colors: {
    "editor.background": "#191919",
    "editorGutter.background": "#191919",
    "editor.lineHighlightBackground": "#ffffff08",
    "editor.selectionBackground": "#264f78",
    "editor.inactiveSelectionBackground": "#264f78",
    "editor.selectionHighlightBackground": "#00000000",
    "editorLineNumber.foreground": "#a3a3a3",
    "editorLineNumber.activeForeground": "#e5e5e5",
    "diffEditor.insertedTextBackground": "#22c55e2e",
    "diffEditor.removedTextBackground": "#ef44442e",
    "diffEditor.insertedLineBackground": "#16a34a2b",
    "diffEditor.removedLineBackground": "#dc26262b",
    "diffEditorGutter.insertedLineBackground": "#16a34a2b",
    "diffEditorGutter.removedLineBackground": "#dc26262b",
    "diffEditor.diagonalFill": "#ffffff12",
    "diffEditorOverview.insertedForeground": "#22c55e66",
    "diffEditorOverview.removedForeground": "#ef444466",
  },
});

export function MonacoDiffEditor({
  newValue,
  oldValue,
  path,
  splitView = false,
  originalStartLine = 1,
  modifiedStartLine = 1,
  hideUnchangedRegions = true,
}: {
  newValue: string;
  oldValue: string;
  path: string;
  splitView?: boolean;
  originalStartLine?: number;
  modifiedStartLine?: number;
  hideUnchangedRegions?: boolean;
}) {
  const { locale } = useI18n();
  ensureMonacoDiffNLS(locale);

  const { resolved } = useTheme();
  const typography = useEditorTypography();
  const dark = resolved === "dark";
  const hostRef = useRef<HTMLDivElement>(null);
  const diffEditorRef = useRef<monaco.editor.IStandaloneDiffEditor | null>(null);
  const [readyProps, setReadyProps] = useState<{
    oldValue: string;
    newValue: string;
    path: string;
    originalStartLine: number;
    modifiedStartLine: number;
    hideUnchangedRegions: boolean;
  } | null>(null);
  const ready = readyProps !== null
    && readyProps.oldValue === oldValue
    && readyProps.newValue === newValue
    && readyProps.path === path
    && readyProps.originalStartLine === originalStartLine
    && readyProps.modifiedStartLine === modifiedStartLine
    && readyProps.hideUnchangedRegions === hideUnchangedRegions;
  const isSingleSide = (oldValue === "" && newValue !== "") || (oldValue !== "" && newValue === "");

  useEffect(() => {
    if (!hostRef.current) return;
    const deletedOnly = oldValue !== "" && newValue === "";
    const singleSideValue = oldValue === "" ? newValue : oldValue;
    const language = monacoLanguageFromPath(path);
    const originalModel = monaco.editor.createModel(isSingleSide ? singleSideValue : oldValue, language);
    const modifiedModel = monaco.editor.createModel(isSingleSide ? singleSideValue : newValue, language);

    const diffEditor = monaco.editor.createDiffEditor(hostRef.current, {
      theme: dark ? darkTheme : lightTheme,
      readOnly: true,
      originalEditable: false,
      renderSideBySide: isSingleSide ? false : splitView,
      renderSideBySideInlineBreakpoint: 0,
      automaticLayout: false,
      bracketPairColorization: { enabled: true },
      contextmenu: false,
      folding: true,
      fontFamily: typography.fontFamily,
      fontSize: typography.fontSize,
      lineHeight: typography.resolvedLineHeight,
      lineNumbersMinChars: 5,
      lineDecorationsWidth: 18,
      minimap: { enabled: false },
      overviewRulerBorder: false,
      overviewRulerLanes: 0,
      renderOverviewRuler: false,
      padding: { top: 12, bottom: 12 },
      renderLineHighlight: "all",
      scrollBeyondLastLine: false,
      stickyScroll: { enabled: false },
      wordWrap: "off",
      renderIndicators: !isSingleSide,
      ignoreTrimWhitespace: false,
      hideUnchangedRegions: {
        enabled: isSingleSide ? false : hideUnchangedRegions,
        minimumLineCount: 5,
        contextLineCount: 3,
      },
    });

    diffEditor.setModel({
      original: originalModel,
      modified: modifiedModel,
    });
    diffEditor.getOriginalEditor().updateOptions({ lineNumbers: line => String(Math.max(1, originalStartLine) + line - 1) });
    diffEditor.getModifiedEditor().updateOptions({ lineNumbers: line => String(Math.max(1, deletedOnly ? originalStartLine : modifiedStartLine) + line - 1) });
    diffEditorRef.current = diffEditor;

    let disposed = false;
    let readyTimer = 0;
    let raf1 = 0;
    let raf2 = 0;
    const cancelReadyFrames = () => {
      if (raf1) {
        window.cancelAnimationFrame(raf1);
        raf1 = 0;
      }
      if (raf2) {
        window.cancelAnimationFrame(raf2);
        raf2 = 0;
      }
    };
    const scheduleReady = () => {
      if (disposed) return;
      cancelReadyFrames();
      raf1 = window.requestAnimationFrame(() => {
        raf1 = 0;
        raf2 = window.requestAnimationFrame(() => {
          raf2 = 0;
          if (disposed) return;
          if (readyTimer) {
            window.clearTimeout(readyTimer);
            readyTimer = 0;
          }
          setReadyProps({ oldValue, newValue, path, originalStartLine, modifiedStartLine, hideUnchangedRegions });
        });
      });
    };
    const diffSub = diffEditor.onDidUpdateDiff(() => {
      if (diffEditor.getLineChanges() !== null) {
        scheduleReady();
      }
    });
    const hiddenSub = diffEditor.getModifiedEditor().onDidChangeHiddenAreas(() => {
      if (diffEditor.getLineChanges() !== null) {
        scheduleReady();
      }
    });
    readyTimer = window.setTimeout(scheduleReady, 500);

    const stopLayout = observeEditorLayout(hostRef.current, (size) => diffEditor.layout(size));

    return () => {
      disposed = true;
      cancelReadyFrames();
      if (readyTimer) window.clearTimeout(readyTimer);
      diffSub.dispose();
      hiddenSub.dispose();
      stopLayout();
      diffEditor.dispose();
      originalModel.dispose();
      modifiedModel.dispose();
      if (diffEditorRef.current === diffEditor) {
        diffEditorRef.current = null;
      }
    };
  }, [oldValue, newValue, path, originalStartLine, modifiedStartLine, hideUnchangedRegions, isSingleSide]);

  useEffect(() => {
    diffEditorRef.current?.updateOptions({
      renderSideBySide: isSingleSide ? false : splitView,
      renderSideBySideInlineBreakpoint: 0,
    });
  }, [splitView, isSingleSide]);

  useEffect(() => {
    diffEditorRef.current?.updateOptions({
      fontFamily: typography.fontFamily,
      fontSize: typography.fontSize,
      lineHeight: typography.resolvedLineHeight,
    });
  }, [typography.fontFamily, typography.fontSize, typography.resolvedLineHeight]);

  useEffect(() => {
    monaco.editor.setTheme(dark ? darkTheme : lightTheme);
  }, [dark]);

  return (
    <div
      ref={hostRef}
      className={cn(
        "h-full w-full min-h-0 overflow-hidden [contain:strict]",
        ready ? "opacity-100 transition-opacity duration-150" : "opacity-0",
      )}
    />
  );
}
