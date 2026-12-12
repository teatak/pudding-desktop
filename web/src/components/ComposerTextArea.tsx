import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState, type ChangeEvent, type ClipboardEvent, type FocusEvent, type KeyboardEvent, type RefObject } from "react";
import { createPortal } from "react-dom";
import { useWatch, type Control, type UseFormRegisterReturn } from "react-hook-form";
import type { LucideIcon } from "@/components/icons";

import { ComposerMentionMenu } from "@/components/ComposerMentionMenu";
import { composerSuggestionPanelClassName } from "@/components/composerControlStyles";
import { useComposerMentions } from "@/components/useComposerMentions";
import { useImeCompositionGuard } from "@/hooks/useImeCompositionGuard";
import type { SessionMentionData } from "@/hooks/useSessionMentionReferences";
import { Textarea } from "@/components/ui/textarea";
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { isPrimaryModifier } from "@/lib/keyboardShortcuts";
import type { ComposerMentionActionID, ComposerMentionReference } from "@/components/composerMentionReferences";

export type SlashCommand = {
  command: string;
  description: string;
  hasArgs: boolean;
  icon: LucideIcon;
  id: "clear" | "compact" | "rename" | "summary";
  label: string;
};

export type SlashSubmitCommand =
  | { id: "clear" }
  | { id: "compact"; hint: string }
  | { id: "rename"; title: string }
  | { id: "summary"; hint: string };

export type ComposerTextAreaHandle = {
  openMentionMenu: () => void;
};

type ComposerTextAreaProps = {
  disabled?: boolean;
  menuHost?: HTMLElement | null;
  portalMenus?: boolean;
  control: Control<{ text: string }>;
  textField: UseFormRegisterReturn<"text">;
  textAreaRef: RefObject<HTMLTextAreaElement | null>;
  mentionReferences: ComposerMentionReference[];
  sessionMentions?: SessionMentionData;
  slashCommands: SlashCommand[];
  placeholder: string;
  nextPrompt?: string;
  hasAttachments: boolean;
  hasLocalFolders: boolean;
  hasProjectReferences: boolean;
  hasStudioReferences?: boolean;
  hasPendingAttachments: boolean;
  hasFailedAttachments: boolean;
  uploadedAttachmentsCount: number;
  formSetValue: (name: "text", value: string, options?: { shouldDirty?: boolean }) => void;
  setSessionDraftText: (sessionID: string, text: string) => void;
  sessionID: string;
  onCanSendChange: (canSend: boolean) => void;
  onHasContentChange: (hasContent: boolean) => void;
  onAddMenuOpenChange?: (open: boolean) => void;
  onMentionMenuOpenChange: (open: boolean) => void;
  onSlashMenuOpenChange: (open: boolean) => void;
  onDraftSlashCommandChange: (command: SlashSubmitCommand | null) => void;
  onAction: (actionID: ComposerMentionActionID) => void;
  onSlashCommandSelect: (command: SlashCommand) => void;
  onGuideQueueHead: () => void;
  onEnter: (info: {
    canSend: boolean;
    guideNow: boolean;
    mentionMenuOpen: boolean;
    slashMenuOpen: boolean;
    draftSlashCommand: SlashSubmitCommand | null;
  }) => void;
  onPaste: (event: ClipboardEvent<HTMLTextAreaElement>) => void;
  onClearError: () => void;
};

/** Filter composer slash commands by conversation type and provider capabilities. */
export function filterSlashCommands(
  commands: SlashCommand[],
  options: { assistantConversation?: boolean; localAgentSession?: boolean } = {},
): SlashCommand[] {
  return commands.filter((command) => {
    if (options.assistantConversation && (command.id === "clear" || command.id === "rename")) {
      return false;
    }
    if (options.localAgentSession && command.id === "compact") {
      return false;
    }
    return true;
  });
}

/** Parse a slash submission command, skipping /compact when the active provider manages compaction itself. */
export function parseSlashSubmitCommand(
  text: string,
  options?: { allowCompact?: boolean },
): SlashSubmitCommand | null {
  if (text === "/clear") {
    return { id: "clear" };
  }
  if (options?.allowCompact !== false) {
    const compactMatch = text.match(/^\/compact(?:\s+([\s\S]*))?$/);
    if (compactMatch) {
      return { id: "compact", hint: (compactMatch[1] || "").trim() };
    }
  }
  const renameMatch = text.match(/^\/rename(?:\s+([\s\S]*))?$/);
  if (renameMatch) {
    return { id: "rename", title: (renameMatch[1] || "").trim() };
  }
  const summaryMatch = text.match(/^\/summary(?:\s+([\s\S]*))?$/);
  if (summaryMatch) {
    return { id: "summary", hint: (summaryMatch[1] || "").trim() };
  }
  return null;
}

function slashCommandQuery(text: string, commands: SlashCommand[]): string | null {
  if (!text.startsWith("/") || /\s/.test(text)) {
    return null;
  }
  const query = text.slice(1);
  if (commands.some((command) => command.command === text)) {
    return null;
  }
  return query;
}

function SlashCommandIcon({ command }: { command: SlashCommand }) {
  const Icon = command.icon;
  return (
    <span className="grid size-5 shrink-0 place-items-center text-foreground/70">
      <Icon className="size-4" data-icon-weight="strong" />
    </span>
  );
}

function SlashCommandMenu({
  commands,
  selectedIndex,
  onHover,
  onSelect,
}: {
  commands: SlashCommand[];
  selectedIndex: number;
  onHover: (index: number) => void;
  onSelect: (command: SlashCommand) => void;
}) {
  const selectedRef = useRef<HTMLButtonElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    scrollActiveSlashCommandIntoList(selectedRef.current, listRef.current);
  }, [selectedIndex]);

  return (
    <div
      ref={listRef}
      className={cn(
        "absolute bottom-full z-40 max-h-64 w-[min(30rem,calc(100%-2rem))] overflow-y-auto p-1 text-sm",
        composerSuggestionPanelClassName,
      )}
      role="listbox"
      onMouseDown={(event) => event.preventDefault()}
    >
      {commands.map((command, index) => (
        <button
          key={command.id}
          ref={index === selectedIndex ? selectedRef : undefined}
          aria-selected={index === selectedIndex}
          aria-label={`${command.label} ${command.description}`}
          className={cn(
            "flex h-9 w-full min-w-0 items-center gap-2 rounded-md px-2 text-left text-[12px] hover:bg-interactive-hover active:bg-interactive-pressed",
            index === selectedIndex &&
              "bg-interactive-selected text-foreground hover:bg-interactive-selected",
          )}
          role="option"
          type="button"
          onMouseEnter={() => onHover(index)}
          onMouseDown={(event) => {
            event.preventDefault();
          }}
          onClick={(event) => {
            event.preventDefault();
            if (event.button === 0) {
              onSelect(command);
            }
          }}
        >
          <SlashCommandIcon command={command} />
          <span className="shrink-0 font-medium">{command.label}</span>
          <span className="ml-1 min-w-0 flex-1 truncate text-muted-foreground/65">{command.description}</span>
        </button>
      ))}
    </div>
  );
}

function scrollActiveSlashCommandIntoList(active: HTMLElement | null, list: HTMLElement | null) {
  if (!active || !list) {
    return;
  }
  const activeTop = active.offsetTop;
  const activeBottom = activeTop + active.offsetHeight;
  const visibleTop = list.scrollTop;
  const visibleBottom = visibleTop + list.clientHeight;
  if (activeTop < visibleTop) {
    list.scrollTop = activeTop;
  } else if (activeBottom > visibleBottom) {
    list.scrollTop = activeBottom - list.clientHeight;
  }
}

export const ComposerTextArea = forwardRef<ComposerTextAreaHandle, ComposerTextAreaProps>(function ComposerTextArea(
  {
    disabled = false,
    menuHost,
    portalMenus = false,
    control,
    textField,
    textAreaRef,
    mentionReferences,
    sessionMentions,
    slashCommands,
    placeholder,
    nextPrompt,
    hasAttachments,
    hasLocalFolders,
    hasProjectReferences,
    hasStudioReferences = false,
    hasPendingAttachments,
    hasFailedAttachments,
    uploadedAttachmentsCount,
    formSetValue,
    setSessionDraftText,
    sessionID,
    onCanSendChange,
    onHasContentChange,
    onAddMenuOpenChange,
    onMentionMenuOpenChange,
    onSlashMenuOpenChange,
    onDraftSlashCommandChange,
    onAction,
    onSlashCommandSelect,
    onGuideQueueHead,
    onEnter,
    onPaste,
    onClearError,
  },
  ref,
) {
  const [textFocused, setTextFocused] = useState(false);
  const [slashSelectedIndex, setSlashSelectedIndex] = useState(0);
  const pendingComposedSlashCommandRef = useRef<SlashCommand | null>(null);
  const suggestionsRef = useRef<HTMLDivElement | null>(null);

  const draftText = useWatch({ control, name: "text" }) ?? "";
  const trimmedDraftText = draftText.trim();

  const hasNonTextContent = hasAttachments || hasLocalFolders || hasProjectReferences || hasStudioReferences;
  const hasContent = Boolean(trimmedDraftText || hasNonTextContent);
  const visibleNextPrompt = !draftText && !hasContent ? nextPrompt : undefined;
  const canSend = Boolean(trimmedDraftText || uploadedAttachmentsCount || hasLocalFolders || hasProjectReferences || hasStudioReferences) && !hasPendingAttachments && !hasFailedAttachments;
  const allowCompact = slashCommands.some((command) => command.id === "compact");
  const draftSlashCommand = hasNonTextContent ? null : parseSlashSubmitCommand(trimmedDraftText, { allowCompact });
  const slashQuery = hasNonTextContent ? null : slashCommandQuery(trimmedDraftText, slashCommands);
  const visibleSlashCommands =
    !disabled && textFocused && slashQuery !== null
      ? slashCommands.filter((command) => command.command.startsWith("/" + slashQuery))
      : [];
  const slashMenuOpen = visibleSlashCommands.length > 0;

  const setComposerText = useCallback(
    (nextText: string) => {
      formSetValue("text", nextText, { shouldDirty: true });
      setSessionDraftText(sessionID, nextText);
      if (textAreaRef.current && textAreaRef.current.value !== nextText) {
        textAreaRef.current.value = nextText;
      }
    },
    [formSetValue, sessionID, setSessionDraftText, textAreaRef],
  );

  const mentions = useComposerMentions({
    references: mentionReferences,
    sessionReferences: sessionMentions?.references,
    text: draftText,
    setText: setComposerText,
    textAreaRef,
    onAction,
  });

  const mentionMenuOpen = !disabled && textFocused && mentions.open && !slashMenuOpen;
  const addMenuOpen = !disabled && textFocused && mentions.manualOpen && !slashMenuOpen;

  const ime = useImeCompositionGuard();

  const prevCanSendRef = useRef<boolean | undefined>(undefined);
  useEffect(() => {
    if (prevCanSendRef.current !== canSend) {
      prevCanSendRef.current = canSend;
      onCanSendChange(canSend);
    }
  }, [canSend, onCanSendChange]);

  const prevHasContentRef = useRef<boolean | undefined>(undefined);
  useEffect(() => {
    if (prevHasContentRef.current !== hasContent) {
      prevHasContentRef.current = hasContent;
      onHasContentChange(hasContent);
    }
  }, [hasContent, onHasContentChange]);

  const prevMentionMenuOpenRef = useRef(mentionMenuOpen);
  useEffect(() => {
    if (prevMentionMenuOpenRef.current !== mentionMenuOpen) {
      prevMentionMenuOpenRef.current = mentionMenuOpen;
      onMentionMenuOpenChange(mentionMenuOpen);
    }
  }, [mentionMenuOpen, onMentionMenuOpenChange]);

  const prevAddMenuOpenRef = useRef(addMenuOpen);
  useEffect(() => {
    if (prevAddMenuOpenRef.current !== addMenuOpen) {
      prevAddMenuOpenRef.current = addMenuOpen;
      onAddMenuOpenChange?.(addMenuOpen);
    }
  }, [addMenuOpen, onAddMenuOpenChange]);

  const prevSlashMenuOpenRef = useRef(slashMenuOpen);
  useEffect(() => {
    if (prevSlashMenuOpenRef.current !== slashMenuOpen) {
      prevSlashMenuOpenRef.current = slashMenuOpen;
      onSlashMenuOpenChange(slashMenuOpen);
    }
  }, [slashMenuOpen, onSlashMenuOpenChange]);

  const prevDraftSlashCommandRef = useRef<string | null>(null);
  const serializedCommand = draftSlashCommand ? JSON.stringify(draftSlashCommand) : null;
  useEffect(() => {
    if (prevDraftSlashCommandRef.current !== serializedCommand) {
      prevDraftSlashCommandRef.current = serializedCommand;
      onDraftSlashCommandChange(draftSlashCommand);
    }
  }, [serializedCommand, draftSlashCommand, onDraftSlashCommandChange]);

  useEffect(() => {
    if (!slashMenuOpen) {
      setSlashSelectedIndex(0);
      return;
    }
    setSlashSelectedIndex((index) => Math.min(index, visibleSlashCommands.length - 1));
  }, [slashMenuOpen, visibleSlashCommands.length]);

  const setTextAreaRef = (node: HTMLTextAreaElement | null) => {
    textAreaRef.current = node;
    textField.ref(node);
  };

  const handleTextBlur = (event: FocusEvent<HTMLTextAreaElement>) => {
    textField.onBlur(event);
    const related = event.relatedTarget as HTMLElement | null;
    // Electron may blur the textarea before pointerdown reaches the portal.
    // A pointer already over our menu owns this interaction; removing its
    // options here would make the subsequent click land on the canvas.
    if (mentions.menuRef.current?.contains(related) || suggestionsRef.current?.contains(related) || suggestionsRef.current?.matches(":hover")) {
      return;
    }
    mentions.close();
    setTextFocused(false);
  };

  const handleTextFocus = () => {
    setTextFocused(true);
    if (textAreaRef.current) {
      mentions.notifyCursor(textAreaRef.current.selectionStart);
    }
  };

  const handleTextCursorUpdate = (event: { currentTarget: HTMLTextAreaElement }) => {
    mentions.notifyCursor(event.currentTarget.selectionStart);
  };

  const handleTextChange = (event: ChangeEvent<HTMLTextAreaElement>) => {
    const previousText = draftText;
    const nextText = event.target.value;
    void textField.onChange(event);
    setSessionDraftText(sessionID, nextText);
    mentions.notifyChange(nextText, previousText, event.target.selectionStart);
    onClearError();
    setTextFocused(true);
  };

  const selectSlashCommand = (command: SlashCommand) => {
    if (!command.hasArgs) {
      formSetValue("text", "");
      setSessionDraftText(sessionID, "");
      setTextFocused(false);
      onSlashCommandSelect(command);
      return;
    }
    const nextText = command.command + " ";
    formSetValue("text", nextText);
    setSessionDraftText(sessionID, nextText);
    onSlashCommandSelect(command);
    window.requestAnimationFrame(() => {
      textAreaRef.current?.focus();
    });
  };

  const handleCompositionEnd = () => {
    ime.onCompositionEnd();
    const pendingCommand = pendingComposedSlashCommandRef.current;
    pendingComposedSlashCommandRef.current = null;
    if (pendingCommand) {
      window.requestAnimationFrame(() => selectSlashCommand(pendingCommand));
    }
  };

  const handleTextKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "@" && !event.metaKey && !event.ctrlKey && !event.altKey) {
      mentions.notifyCursor(event.currentTarget.selectionStart + 1);
    }
    if ((event.key === "Enter" || event.key === "Tab") && ime.isComposing(event)) {
      if (event.key === "Enter" && slashMenuOpen) {
        pendingComposedSlashCommandRef.current =
          visibleSlashCommands[slashSelectedIndex] ?? visibleSlashCommands[0] ?? null;
      }
      return;
    }
    if (mentions.onKeyDown(event)) {
      return;
    }
    if (slashMenuOpen) {
      switch (event.key) {
        case "ArrowDown":
          event.preventDefault();
          setSlashSelectedIndex((index) => (index + 1) % visibleSlashCommands.length);
          return;
        case "ArrowUp":
          event.preventDefault();
          setSlashSelectedIndex((index) => (index - 1 + visibleSlashCommands.length) % visibleSlashCommands.length);
          return;
        case "Enter":
        case "Tab": {
          event.preventDefault();
          const command = visibleSlashCommands[slashSelectedIndex] ?? visibleSlashCommands[0];
          if (command) {
            selectSlashCommand(command);
          }
          return;
        }
        case "Escape":
          event.preventDefault();
          setTextFocused(false);
          return;
      }
    }
    if (event.key === "Tab" && visibleNextPrompt && event.currentTarget.value === "" &&
      !event.shiftKey && !event.metaKey && !event.ctrlKey && !event.altKey) {
      event.preventDefault();
      setComposerText(visibleNextPrompt);
      event.currentTarget.setSelectionRange(visibleNextPrompt.length, visibleNextPrompt.length);
      onClearError();
      return;
    }
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();

      const currentText = event.currentTarget.value.trim();
      const guideNow = isPrimaryModifier(event);
      if (guideNow && !currentText && !hasNonTextContent) {
        if (!event.repeat) onGuideQueueHead();
        return;
      }
      const currentCanSend = Boolean(currentText || uploadedAttachmentsCount || hasLocalFolders || hasProjectReferences || hasStudioReferences) && !hasPendingAttachments && !hasFailedAttachments;
      const currentSlashCommand = hasNonTextContent ? null : parseSlashSubmitCommand(currentText, { allowCompact });

      onEnter({
        canSend: currentCanSend,
        guideNow,
        mentionMenuOpen,
        slashMenuOpen,
        draftSlashCommand: currentSlashCommand,
      });
    }
  };

  const openMentionMenu = useCallback(() => {
    setTextFocused(true);
    mentions.openManual();
  }, [mentions]);

  useImperativeHandle(ref, () => ({ openMentionMenu }), [openMentionMenu]);

  const suggestionMenu = mentionMenuOpen ? (
        <ComposerMentionMenu
          references={mentions.filtered}
          selectedIndex={mentions.activeIndex}
          onHover={mentions.setActiveIndex}
          onSelect={mentions.select}
          navigation={mentions}
          sessionMentions={sessionMentions}
        />
      ) : slashMenuOpen ? (
        <SlashCommandMenu
          commands={visibleSlashCommands}
          selectedIndex={slashSelectedIndex}
          onHover={setSlashSelectedIndex}
          onSelect={selectSlashCommand}
        />
      ) : null;
  return (
    <>
      {portalMenus ? <Popover open={!!suggestionMenu} onOpenChange={(open) => {
        if (!open) { mentions.close(); setTextFocused(false); }
      }}>
        <PopoverAnchor virtualRef={textAreaRef as RefObject<HTMLTextAreaElement>} />
        <PopoverContent
          ref={suggestionsRef}
          side="top"
          align="start"
          sideOffset={6}
          collisionPadding={8}
          data-composer-suggestions
          className={cn(
            "gap-0 p-0 overflow-hidden",
            mentionMenuOpen ? "w-64" : "w-80",
            "[&>[role=listbox]]:static [&>[role=listbox]]:w-full [&>[role=listbox]]:m-0 [&>[role=listbox]]:border-0 [&>[role=listbox]]:bg-transparent [&>[role=listbox]]:shadow-none [&>[role=listbox]]:rounded-none",
            "[&_[data-composer-mention-menu]]:static [&_[data-composer-mention-menu]]:w-full [&_[data-composer-mention-menu]]:m-0 [&_[data-composer-mention-menu]]:border-0 [&_[data-composer-mention-menu]]:bg-transparent [&_[data-composer-mention-menu]]:shadow-none [&_[data-composer-mention-menu]]:rounded-none",
            "[&_[data-composer-mention-menu]]:max-h-[var(--radix-popover-content-available-height)] [&>[role=listbox]]:max-h-[min(20rem,var(--radix-popover-content-available-height))]"
          )}
          onOpenAutoFocus={(event) => event.preventDefault()}
          onCloseAutoFocus={(event) => event.preventDefault()}
          onEscapeKeyDown={(event) => {
            if (mentions.submenu) {
              event.preventDefault();
              event.stopPropagation();
              mentions.back();
            }
          }}
          onInteractOutside={(event) => {
            if (event.target === textAreaRef.current) event.preventDefault();
          }}
        >
          {suggestionMenu}
        </PopoverContent>
      </Popover> : suggestionMenu && menuHost ? createPortal(suggestionMenu, menuHost) : suggestionMenu}
      <Textarea
        disabled={disabled}
        data-composer-text-input="true"
        className="block max-h-[120px] min-h-6 resize-none overflow-y-auto rounded-none border-0 bg-transparent p-0 text-sm leading-5 shadow-none focus-visible:ring-0 dark:bg-transparent"
        placeholder={visibleNextPrompt || placeholder}
        aria-keyshortcuts={visibleNextPrompt ? "Tab" : undefined}
        rows={1}
        name={textField.name}
        ref={setTextAreaRef}
        onBlur={handleTextBlur}
        onChange={handleTextChange}
        onCompositionEnd={handleCompositionEnd}
        onCompositionStart={ime.onCompositionStart}
        onClick={handleTextCursorUpdate}
        onFocus={handleTextFocus}
        onKeyDown={handleTextKeyDown}
        onKeyUp={handleTextCursorUpdate}
        onMouseUp={handleTextCursorUpdate}
        onPaste={onPaste}
        onSelect={handleTextCursorUpdate}
      />
    </>
  );
});

