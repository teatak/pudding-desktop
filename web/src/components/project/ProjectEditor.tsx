import * as monaco from "monaco-editor/editor";
// The API entry excludes folding and language registration.
import "monaco-editor/basic-languages/monaco.contribution";
import "monaco-editor/editor/contrib/folding/browser/folding";
import EditorWorker from "monaco-editor/editor/editor.worker?worker";
import { useCallback, useEffect, useRef, useState } from "react";

import { useEditorTypography } from "@/components/EditorTypographyProvider";
import { useI18n } from "@/i18n";
import { showDesktopEditorContextMenu, type DesktopEditorCommand } from "@/lib/desktopBridge";
import { languageFromPath } from "@/lib/fileLanguage";
import { referenceSelectionShortcut, shortcutKeycapClassName } from "@/lib/keyboardShortcuts";
import { observeEditorLayout } from "@/lib/editorLayout";
import { useTheme } from "@/theme/theme";

import { ProjectEditorFindBar } from "./ProjectEditorFindBar";
import type { ProjectCursor, ProjectEditorReveal } from "./projectReveal";

type MonacoScope = typeof self & {
  MonacoEnvironment?: { getWorker: () => Worker };
};

(self as MonacoScope).MonacoEnvironment = {
  getWorker: () => new EditorWorker(),
};

const lightTheme = "pudding-project-light";
const darkTheme = "pudding-project-dark";

monaco.editor.defineTheme(lightTheme, {
  base: "vs",
  inherit: true,
  rules: [],
  colors: {
    "editor.background": "#ffffff",
    "editorGutter.background": "#ffffff",
    "editor.lineHighlightBackground": "#f5f5f5",
    "editor.selectionBackground": "#add6ff",
    "editor.inactiveSelectionBackground": "#add6ff",
    "editor.selectionHighlightBackground": "#00000000",
    "editorLineNumber.foreground": "#737373",
    "editorLineNumber.activeForeground": "#262626",
    "editorWidget.background": "#ffffff",
    "editorWidget.border": "#e5e5e5",
    "editorWidget.foreground": "#262626",
    "input.background": "#f5f5f5",
    "input.border": "#e5e5e5",
    "input.foreground": "#262626",
    "focusBorder": "#a3a3a3",
    "editor.findMatchBackground": "#fde04788",
    "editor.findMatchHighlightBackground": "#fde04744",
  },
});

monaco.editor.defineTheme(darkTheme, {
  base: "vs-dark",
  inherit: true,
  rules: [],
  colors: {
    "editor.background": "#191919",
    "editorGutter.background": "#191919",
    "editor.lineHighlightBackground": "#ffffff08",
    "editor.selectionBackground": "#264f78",
    "editor.inactiveSelectionBackground": "#264f78",
    "editor.selectionHighlightBackground": "#00000000",
    "editorLineNumber.foreground": "#a3a3a3",
    "editorLineNumber.activeForeground": "#e5e5e5",
    "editorWidget.background": "#222222",
    "editorWidget.border": "#333333",
    "editorWidget.foreground": "#e5e5e5",
    "input.background": "#191919",
    "input.border": "#3a3a3a",
    "input.foreground": "#e5e5e5",
    "focusBorder": "#737373",
    "editor.findMatchBackground": "#eab30866",
    "editor.findMatchHighlightBackground": "#eab30833",
  },
});

export type ProjectEditorSelection = {
  startLine: number;
  startColumn: number;
  endLine: number;
  endColumn: number;
};

type SelectionAction = {
  range: ProjectEditorSelection;
  x: number;
  y: number;
};

export type ProjectHistory = { undo?: () => void; redo?: () => void };

export function ProjectEditor({
  onHistoryChange,
  path,
  autoFocus = false,
  cursorRef,
  readOnly = false,
  reveal,
  value,
  wordWrap = "off",
  findTrigger,
  onChange,
  onSave,
  onReferenceSelection,
}: {
  path: string;
  onHistoryChange?: (history: ProjectHistory) => void;
  autoFocus?: boolean;
  cursorRef?: React.RefObject<ProjectCursor>;
  readOnly?: boolean;
  reveal?: ProjectEditorReveal;
  value: string;
  wordWrap?: "off" | "on";
  findTrigger?: number;
  onChange?: (value: string) => void;
  onSave?: () => void;
  onReferenceSelection?: (selection: ProjectEditorSelection) => void;
}) {
  const { t } = useI18n();
  const { resolved } = useTheme();
  const typography = useEditorTypography();
  const dark = resolved === "dark";
  const containerRef = useRef<HTMLDivElement>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<monaco.editor.IStandaloneCodeEditor | null>(null);
  const darkRef = useRef(dark);
  const readOnlyRef = useRef(readOnly);
  const wordWrapRef = useRef(wordWrap);
  const onChangeRef = useRef(onChange);
  const focusOnMount = useRef(autoFocus);
  const onSaveRef = useRef(onSave);
  const onReferenceSelectionRef = useRef(onReferenceSelection);
  const revealRef = useRef(reveal);
  const typographyRef = useRef(typography);
  const syncingRef = useRef(false);
  const mouseSelectingRef = useRef(false);
  const valueRef = useRef(value);
  const selectionActionRef = useRef<SelectionAction | undefined>(undefined);
  const [selectionAction, setSelectionAction] = useState<SelectionAction>();
  const [findOpen, setFindOpen] = useState(false);
  const [findFocusSerial, setFindFocusSerial] = useState(0);
  const [findQuery, setFindQuery] = useState("");
  const [replaceValue, setReplaceValue] = useState("");
  const [replaceOpen, setReplaceOpen] = useState(false);
  const [matchCase, setMatchCase] = useState(false);
  const [wholeWord, setWholeWord] = useState(false);
  const [isRegex, setIsRegex] = useState(false);
  const [invalidRegex, setInvalidRegex] = useState(false);
  const [matchCount, setMatchCount] = useState(0);
  const [activeMatchIndex, setActiveMatchIndex] = useState(0);
  const [contentVersion, setContentVersion] = useState(0);
  const matchesRef = useRef<monaco.editor.FindMatch[]>([]);
  const findDecorationsRef = useRef<monaco.editor.IEditorDecorationsCollection | null>(null);
  const openFindRef = useRef<(withReplace?: boolean) => void>(() => {});
  const commitSelectionAction = (action?: SelectionAction) => {
    selectionActionRef.current = action;
    setSelectionAction(action);
  };
  const openFind = useCallback((withReplace = false) => {
    const editor = editorRef.current;
    const model = editor?.getModel();
    const selection = editor?.getSelection();
    if (model && selection && !selection.isEmpty() && selection.startLineNumber === selection.endLineNumber) {
      const selected = model.getValueInRange(selection);
      if (selected) setFindQuery(selected);
    }
    setFindOpen(true);
    if (withReplace && !readOnlyRef.current) setReplaceOpen(true);
    setFindFocusSerial((serial) => serial + 1);
  }, []);
  openFindRef.current = openFind;
  darkRef.current = dark;
  readOnlyRef.current = readOnly;
  wordWrapRef.current = wordWrap;
  onChangeRef.current = onChange;
  onSaveRef.current = onSave;
  onReferenceSelectionRef.current = onReferenceSelection;
  revealRef.current = reveal;
  typographyRef.current = typography;
  valueRef.current = value;

  useEffect(() => {
    if (!hostRef.current) return;
    let cancelled = false;
    let editor: monaco.editor.IStandaloneCodeEditor | undefined;
    let model: monaco.editor.ITextModel | undefined;
    let stopLayout: (() => void) | undefined;
    const disposables: monaco.IDisposable[] = [];
    const language = monacoLanguageFromPath(path);

    if (!cancelled && hostRef.current) {
      model = monaco.editor.createModel(valueRef.current, language);
      editor = monaco.editor.create(hostRef.current, {
        model,
        theme: darkRef.current ? darkTheme : lightTheme,
        automaticLayout: false,
        bracketPairColorization: { enabled: true },
        contextmenu: false, // Delegate right-clicks to Electron's native edit menu.
        domReadOnly: readOnlyRef.current,
        find: {
          addExtraSpaceOnTop: false,
          autoFindInSelection: "multiline",
          seedSearchStringFromSelection: "selection",
        },
        folding: true,
        fontFamily: typographyRef.current.fontFamily,
        fontSize: typographyRef.current.fontSize,
        glyphMargin: false,
        hideCursorInOverviewRuler: true,
        lineHeight: typographyRef.current.resolvedLineHeight,
        lineNumbersMinChars: 3,
        minimap: { enabled: false },
        occurrencesHighlight: "off",
        overviewRulerBorder: false,
        overviewRulerLanes: 0,
        padding: { top: 12, bottom: 12 },
        readOnly: readOnlyRef.current,
        renderLineHighlight: "all",
        scrollBeyondLastLine: false,
        selectionHighlight: false,
        showFoldingControls: "mouseover",
        stickyScroll: { enabled: false },
        unicodeHighlight: { ambiguousCharacters: false },
        wordWrap: wordWrapRef.current,
      });
      editorRef.current = editor;
      if (cursorRef) {
        disposables.push(editor.onDidChangeCursorPosition(({ position }) => {
          cursorRef.current = { line: position.lineNumber, column: position.column };
        }));
      }
      if (focusOnMount.current) editor.focus();
      stopLayout = observeEditorLayout(hostRef.current, (size) => editor?.layout(size, true));
      const hideSelectionAction = () => {
        if (!selectionActionRef.current) return;
        commitSelectionAction(undefined);
      };
      disposables.push(
        editor.onDidChangeModelContent(() => {
          setContentVersion((version) => version + 1);
          if (!syncingRef.current && !readOnlyRef.current) onChangeRef.current?.(editor?.getValue() || "");
        }),
        editor.onMouseDown((event) => {
          if (!event.event.leftButton) return;
          mouseSelectingRef.current = true;
          if (selectionActionRef.current) commitSelectionAction(undefined);
        }),
        editor.onMouseUp(() => {
          if (!mouseSelectingRef.current) return;
          mouseSelectingRef.current = false;
          requestAnimationFrame(() => {
            if (editorRef.current === editor && onReferenceSelectionRef.current) {
              updateSelectionAction(editor, containerRef.current, commitSelectionAction);
            }
          });
        }),
        editor.onDidChangeCursorSelection(() => {
          if (!mouseSelectingRef.current && onReferenceSelectionRef.current) {
            updateSelectionAction(editor, containerRef.current, commitSelectionAction);
          }
        }),
        // Repositioning the floating selection action on every Monaco scroll event
        // forces geometry reads and a React render in the editor's hot path. Hide it
        // while the viewport moves; the next selection event will place it again.
        editor.onDidScrollChange(() => {
          hideSelectionAction();
        }),
        editor.onDidLayoutChange(hideSelectionAction),
      );
      editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => {
        if (!readOnlyRef.current) onSaveRef.current?.();
      });
      editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyF, () => openFindRef.current(false));
      editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyMod.Alt | monaco.KeyCode.KeyF, () => openFindRef.current(true));
      editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyH, () => openFindRef.current(true));
      editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyL, () => {
        const onReference = onReferenceSelectionRef.current;
        if (!onReference || !editor) return;
        const range = selectedProjectRange(editor) ?? currentLineProjectRange(editor);
        if (!range) return;
        onReference(range);
        commitSelectionAction(undefined);
      });
      findDecorationsRef.current = editor.createDecorationsCollection();
      revealEditorPosition(editor, revealRef.current);
    }

    return () => {
      cancelled = true;
      stopLayout?.();
      findDecorationsRef.current?.clear();
      findDecorationsRef.current = null;
      matchesRef.current = [];
      disposables.forEach((disposable) => disposable.dispose());
      editor?.dispose();
      model?.dispose();
      if (editorRef.current === editor) editorRef.current = null;
    };
  }, [path]);

  useEffect(() => {
    const editor = editorRef.current;
    const model = editor?.getModel();
    if (!editor || !model || !onHistoryChange) return;
    onHistoryChange({
      undo: model.canUndo() ? () => runNativeEditorCommand(editor, "undo") : undefined,
      redo: model.canRedo() ? () => runNativeEditorCommand(editor, "redo") : undefined,
    });
  }, [contentVersion, path, onHistoryChange]);

  useEffect(() => {
    if (!editorRef.current) return;
    monaco.editor.setTheme(dark ? darkTheme : lightTheme);
  }, [dark]);

  useEffect(() => {
    editorRef.current?.updateOptions({
      domReadOnly: readOnly,
      fontFamily: typography.fontFamily,
      fontSize: typography.fontSize,
      lineHeight: typography.resolvedLineHeight,
      readOnly,
      wordWrap,
    });
  }, [readOnly, typography.fontFamily, typography.fontSize, typography.resolvedLineHeight, wordWrap]);

  useEffect(() => {
    if (!findTrigger) return;
    openFind(false);
  }, [findTrigger, openFind]);

  const applyFindDecorations = useCallback((matches: monaco.editor.FindMatch[], index: number, revealMatch: boolean) => {
    const collection = findDecorationsRef.current;
    const editor = editorRef.current;
    if (!collection || !editor) return;
    collection.set(
      matches.map((match, matchIndex) => ({
        range: match.range,
        options: {
          className: matchIndex === index ? "pudding-monaco-find-match-active" : "pudding-monaco-find-match",
        },
      })),
    );
    const active = matches[index];
    if (revealMatch && active) {
      editor.revealRangeInCenterIfOutsideViewport(active.range, monaco.editor.ScrollType.Smooth);
    }
  }, []);

  useEffect(() => {
    const editor = editorRef.current;
    const model = editor?.getModel();
    if (!findOpen || !findQuery || !editor || !model) {
      matchesRef.current = [];
      setInvalidRegex(false);
      setMatchCount(0);
      setActiveMatchIndex(0);
      findDecorationsRef.current?.clear();
      return;
    }
    try {
      if (isRegex) new RegExp(findQuery);
      const wordSeparators = wholeWord ? "`~!@#$%^&*()-=+[{]}\\|;:'\",.<>/?" : null;
      const found = model.findMatches(findQuery, false, isRegex, matchCase, wordSeparators, false, 10000);
      matchesRef.current = found;
      setInvalidRegex(false);
      setMatchCount(found.length);
      const nextIndex = found.length === 0 ? 0 : Math.min(activeMatchIndex, found.length - 1);
      setActiveMatchIndex(nextIndex);
      applyFindDecorations(found, nextIndex, found.length > 0);
    } catch {
      matchesRef.current = [];
      setInvalidRegex(true);
      setMatchCount(0);
      setActiveMatchIndex(0);
      findDecorationsRef.current?.clear();
    }
  }, [applyFindDecorations, contentVersion, findOpen, findQuery, isRegex, matchCase, path, wholeWord]);

  const navigateMatch = useCallback((delta: number) => {
    const matches = matchesRef.current;
    if (!matches.length) return;
    const nextIndex = (activeMatchIndex + delta + matches.length) % matches.length;
    setActiveMatchIndex(nextIndex);
    applyFindDecorations(matches, nextIndex, true);
  }, [activeMatchIndex, applyFindDecorations]);

  const replaceCurrent = useCallback(() => {
    const editor = editorRef.current;
    const match = matchesRef.current[activeMatchIndex];
    if (!editor || !match || readOnlyRef.current) return;
    editor.executeEdits("pudding-find", [{ range: match.range, text: replaceValue }]);
  }, [activeMatchIndex, replaceValue]);

  const replaceAllMatches = useCallback(() => {
    const editor = editorRef.current;
    const matches = matchesRef.current;
    if (!editor || !matches.length || readOnlyRef.current) return;
    editor.executeEdits(
      "pudding-find",
      matches.map((match) => ({ range: match.range, text: replaceValue })),
    );
  }, [replaceValue]);

  const closeFind = useCallback(() => {
    setFindOpen(false);
    setReplaceOpen(false);
    findDecorationsRef.current?.clear();
    editorRef.current?.focus();
  }, []);

  useEffect(() => {
    const editor = editorRef.current;
    if (!editor || editor.getValue() === value) return;
    syncingRef.current = true;
    editor.setValue(value);
    syncingRef.current = false;
  }, [value]);

  useEffect(() => {
    const editor = editorRef.current;
    if (!editor) return;
    revealEditorPosition(editor, reveal);
  }, [reveal?.serial]);

  return (
    <div
      ref={containerRef}
      className="relative h-full min-h-0 overflow-hidden bg-background dark:bg-[#191919]"
      onContextMenu={(event) => {
        const editor = editorRef.current;
        const model = editor?.getModel();
        if (!editor || !model) return;
        event.preventDefault();
        event.stopPropagation();
        const selection = editor.getSelection();
        const hasSelection = Boolean(selection && !selection.isEmpty());
        void showDesktopEditorContextMenu({
          canCopy: hasSelection,
          canCut: !readOnlyRef.current && hasSelection,
          canDelete: !readOnlyRef.current && hasSelection,
          canRedo: !readOnlyRef.current && model.canRedo(),
          canSelectAll: model.getValueLength() > 0,
          canUndo: !readOnlyRef.current && model.canUndo(),
          selectionText: selection ? model.getValueInRange(selection) : "",
        }).then((command) => runNativeEditorCommand(editor, command));
      }}
    >
      <div ref={hostRef} className="h-full min-h-0 overflow-hidden [contain:strict]" />
      {findOpen ? (
        <ProjectEditorFindBar
          activeMatch={matchCount > 0 ? activeMatchIndex + 1 : 0}
          focusSerial={findFocusSerial}
          invalidRegex={invalidRegex}
          isRegex={isRegex}
          matchCase={matchCase}
          matchCount={matchCount}
          query={findQuery}
          readOnly={readOnly}
          replaceOpen={replaceOpen}
          replaceValue={replaceValue}
          wholeWord={wholeWord}
          onClose={closeFind}
          onNext={() => navigateMatch(1)}
          onPrevious={() => navigateMatch(-1)}
          onQueryChange={(next) => {
            setFindQuery(next);
            setActiveMatchIndex(0);
          }}
          onReplace={replaceCurrent}
          onReplaceAll={replaceAllMatches}
          onReplaceValueChange={setReplaceValue}
          onToggleMatchCase={() => setMatchCase((value) => !value)}
          onToggleRegex={() => setIsRegex((value) => !value)}
          onToggleReplace={() => setReplaceOpen((value) => !value)}
          onToggleWholeWord={() => setWholeWord((value) => !value)}
        />
      ) : null}
      {selectionAction ? (
        <div
          data-project-selection-actions
          className="absolute z-30 inline-flex rounded-full border border-border bg-popover text-xs font-medium text-popover-foreground shadow-lg"
          style={{ left: selectionAction.x, top: selectionAction.y }}
          onMouseDown={(event) => event.preventDefault()}
        >
          <button
            data-project-selection-action
            aria-keyshortcuts={referenceSelectionShortcut().aria}
            aria-label={t("project.browserReferenceSelection")}
            className="pudding-round-action inline-flex h-8 items-center gap-1.5 px-3 hover:bg-interactive-hover"
            type="button"
            onClick={() => {
              onReferenceSelectionRef.current?.(selectionAction.range);
              commitSelectionAction(undefined);
            }}
          >
            <span>{t("project.browserReferenceSelectionShort")}</span>
            <kbd className={shortcutKeycapClassName}>{referenceSelectionShortcut().label}</kbd>
          </button>
        </div>
      ) : null}
    </div>
  );
}

function runNativeEditorCommand(editor: monaco.editor.IStandaloneCodeEditor, command: DesktopEditorCommand | null) {
  if (!command) return;
  editor.focus();
  const editorCommand = {
    copy: "editor.action.clipboardCopyAction",
    cut: "editor.action.clipboardCutAction",
    delete: "deleteLeft",
    paste: "editor.action.clipboardPasteAction",
    pasteAndMatchStyle: "editor.action.clipboardPasteAction",
    redo: "redo",
    selectAll: "editor.action.selectAll",
    undo: "undo",
  } satisfies Record<DesktopEditorCommand, string>;
  editor.trigger("nativeContextMenu", editorCommand[command], null);
}

function revealEditorPosition(editor: monaco.editor.IStandaloneCodeEditor, reveal?: ProjectEditorReveal) {
  const model = editor.getModel();
  if (!model || !reveal || reveal.line <= 0) return;
  const lineCount = model.getLineCount();
  const lineNumber = Math.min(reveal.line, lineCount);
  const column = Math.max(1, Math.min(reveal.column || 1, model.getLineMaxColumn(lineNumber)));

  if (reveal.endLine && reveal.endLine > 0) {
    const startLineNumber = Math.min(Math.min(reveal.line, reveal.endLine), lineCount);
    const endLineNumber = Math.min(Math.max(reveal.line, reveal.endLine), lineCount);
    const endColumn = model.getLineMaxColumn(endLineNumber);
    editor.setSelection({
      startLineNumber,
      startColumn: 1,
      endLineNumber,
      endColumn,
    });
    editor.revealLinesInCenter(startLineNumber, endLineNumber, monaco.editor.ScrollType.Immediate);
  } else {
    const position = { lineNumber, column };
    editor.setPosition(position);
    editor.revealPositionInCenter(position, monaco.editor.ScrollType.Immediate);
  }
}

function selectedProjectRange(editor: monaco.editor.IStandaloneCodeEditor): ProjectEditorSelection | undefined {
  const selection = editor.getSelection();
  const model = editor.getModel();
  if (!selection || selection.isEmpty() || !model) return undefined;
  const start = selection.getStartPosition();
  const endOffset = Math.max(model.getOffsetAt(start), model.getOffsetAt(selection.getEndPosition()) - 1);
  const end = model.getPositionAt(endOffset);
  return {
    startLine: start.lineNumber,
    startColumn: start.column,
    endLine: end.lineNumber,
    endColumn: end.column,
  };
}

function currentLineProjectRange(editor: monaco.editor.IStandaloneCodeEditor): ProjectEditorSelection | undefined {
  const position = editor.getPosition();
  const model = editor.getModel();
  if (!position || !model) return undefined;
  const line = position.lineNumber;
  return {
    startLine: line,
    startColumn: 1,
    endLine: line,
    endColumn: Math.max(1, model.getLineLength(line)),
  };
}

function updateSelectionAction(
  editor: monaco.editor.IStandaloneCodeEditor | undefined,
  container: HTMLDivElement | null,
  setSelectionAction: (action?: SelectionAction) => void,
) {
  if (!editor || !container) {
    setSelectionAction(undefined);
    return;
  }
  const selection = editor.getSelection();
  const range = selectedProjectRange(editor);
  if (!range) {
    setSelectionAction(undefined);
    return;
  }
  const position = selection?.getPosition();
  const visible = position ? editor.getScrolledVisiblePosition(position) : null;
  if (!visible) {
    setSelectionAction(undefined);
    return;
  }
  const width = 220;
  const height = 34; // h-8 button plus the popover border
  const gap = 6;
  const margin = 8;
  const x = Math.max(margin, Math.min(visible.left, container.clientWidth - width - margin));
  // A whole-line selection leaves the caret at the start of the next line.
  // Use the inclusive range for both edges, including visually wrapped lines.
  const scrollTop = editor.getScrollTop();
  const above = editor.getTopForPosition(range.startLine, range.startColumn) - scrollTop - height - gap;
  const below = editor.getTopForPosition(range.endLine, range.endColumn) - scrollTop + visible.height + gap;
  const maxY = container.clientHeight - height - margin;
  let y = above;
  if (above < margin) {
    // When the selection fills the viewport, keep the action away from the caret.
    y = below <= maxY ? below : visible.top < container.clientHeight / 2 ? maxY : margin;
  }
  setSelectionAction({ range, x, y });
}

export function monacoLanguageFromPath(path: string) {
  const filename = path.split(/[\\/]/).filter(Boolean).pop()?.toLowerCase() || "";
  if (filename === "dockerfile" || filename.startsWith("dockerfile.")) return "dockerfile";
  if (filename === ".env" || filename.startsWith(".env.")) return "ini";
  const language = languageFromPath(path) || "plaintext";
  if (language === "c") return "cpp";
  if (language === "shellscript") return "shell";
  if (language === "json" || language === "jsonc") return "javascript";
  if (language === "jsx") return "javascript";
  if (language === "tsx") return "typescript";
  return language;
}
