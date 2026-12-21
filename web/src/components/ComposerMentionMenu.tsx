import {
  Camera,
  ChevronLeft,
  ChevronRight,
  FolderOpen,
  MessageSquareText,
  Paperclip,
  ScanLine,
  WandSparkles,
} from "@/components/icons";
import { useEffect, useRef, type ReactNode } from "react";

import { AppIcon } from "@/components/AppIcon";
import { BuiltinPluginIcon } from "@/components/PluginIdentity";
import { StudioItemIcon } from "@/components/studio/StudioItemIcon";
import { IdentityIcon } from "@/components/IdentityIcon";
import { composerSuggestionPanelClassName } from "@/components/composerControlStyles";
import { type ComposerMentionReference } from "@/components/composerMentionReferences";
import type { ComposerMentionState } from "@/components/useComposerMentions";
import type { SessionMentionData } from "@/hooks/useSessionMentionReferences";
import { useImeCompositionGuard } from "@/hooks/useImeCompositionGuard";
import { useI18n } from "@/i18n";
import { scrollActiveIntoList } from "@/lib/menuScroll";
import { cn } from "@/lib/utils";

type MentionSection = {
  id: string;
  label: string;
  entries: Array<{ index: number; reference: ComposerMentionReference }>;
};

export function ComposerMentionMenu({
  references,
  selectedIndex,
  onHover,
  onSelect,
  navigation,
  sessionMentions,
}: {
  references: ComposerMentionReference[];
  selectedIndex: number;
  onHover: (index: number) => void;
  onSelect: (reference: ComposerMentionReference) => void;
  navigation?: ComposerMentionState;
  sessionMentions?: SessionMentionData;
}) {
  const { t } = useI18n();
  const ime = useImeCompositionGuard();
  const selectedRef = useRef<HTMLButtonElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const pointerSelectedIndexRef = useRef<number | null>(null);
  const sections = buildMentionSections(references, t);

  useEffect(() => {
    if (pointerSelectedIndexRef.current === selectedIndex) {
      return;
    }
    pointerSelectedIndexRef.current = null;
    scrollActiveIntoList(selectedRef.current, listRef.current);
  }, [references, selectedIndex]);

  return (
    <div
      ref={navigation?.menuRef}
      data-composer-mention-menu
      className={cn(
        "absolute bottom-full z-40 w-[min(16rem,calc(100%-2rem))] text-[13px]",
        composerSuggestionPanelClassName,
      )}
      onBlur={navigation?.onMenuBlur}
      onMouseDown={(event) => { if (!(event.target instanceof HTMLInputElement)) event.preventDefault(); }}
      onContextMenu={(event) => event.preventDefault()}
    >
      {navigation?.submenu === "sessions" ? (
        <div className="border-b border-border/60 p-1">
          <div className="flex h-8 items-center gap-1">
            <button
              type="button"
              className="pudding-round-action flex size-7 shrink-0 items-center justify-center text-muted-foreground hover:bg-interactive-hover hover:text-foreground"
              aria-label={t("composer.mentionBack")}
              onClick={navigation.back}
            >
              <ChevronLeft className="size-3.5" aria-hidden="true" />
            </button>
            <input
              autoFocus
              type="search"
              aria-label={t("composer.mentionSessionSearch")}
              placeholder={t("composer.mentionSessionSearch")}
              className="h-7 min-w-0 flex-1 rounded-md bg-transparent px-1 text-[13px] outline-none placeholder:text-muted-foreground"
              value={navigation.searchQuery}
              onChange={(event) => navigation.setSearchQuery(event.currentTarget.value)}
              onCompositionStart={ime.onCompositionStart}
              onCompositionEnd={ime.onCompositionEnd}
              onKeyDown={(event) => {
                if ((event.key === "Enter" || event.key === "Tab") && ime.isComposing(event)) return;
                navigation.onKeyDown(event);
              }}
            />
          </div>
          {sessionMentions?.loading ? <p role="status" className="px-2 py-1 text-xs text-muted-foreground">{t("common.loading")}</p> : null}
          {sessionMentions?.error ? <div className="px-2 py-1 text-xs text-muted-foreground">
            <p role="alert">{t("composer.mentionSessionsUnavailable")}</p>
            <button type="button" className="mt-1 underline" onClick={sessionMentions.refresh}>{t("common.refresh")}</button>
          </div> : null}
        </div>
      ) : null}
      {references.length === 0 ? (
        !(navigation?.submenu && sessionMentions?.loading) && <div className="flex h-9 items-center px-3 text-xs text-muted-foreground">{t("composer.mentionNoMatch")}</div>
      ) : (
        <div
          ref={listRef}
          role="listbox"
          aria-label={navigation?.submenu === "sessions" ? t("composer.mentionSessions") : t("composer.addMenuTitle")}
          className={cn("grid max-h-[20.25rem] gap-0.5 overflow-y-auto p-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
            navigation?.submenu && "max-h-[min(20.25rem,calc(var(--radix-popover-content-available-height,28rem)-3rem))]")}
        >
          {sections.map((section, sectionIndex) => (
            <div key={section.id} className="contents">
              {section.label ? (
                <div
                  className={cn(
                    "flex h-6 items-center px-2 text-[11px] font-medium text-muted-foreground",
                    sectionIndex > 0 && "mt-1 border-t border-border/50 pt-1",
                  )}
                >
                  {section.label}
                </div>
              ) : null}
              {section.entries.map(({ index, reference }) => (
                <button
                  key={`${reference.kind}:${reference.id}`}
                  ref={index === selectedIndex ? selectedRef : undefined}
                  aria-selected={index === selectedIndex}
                  className={cn(
                    "flex h-8 w-full min-w-0 items-center gap-1.5 rounded-md px-2 text-left hover:bg-interactive-hover active:bg-interactive-pressed",
                    index === selectedIndex &&
                      "bg-interactive-selected text-foreground hover:bg-interactive-selected",
                  )}
                  role="option"
                  type="button"
                  onMouseEnter={() => {
                    if (index !== selectedIndex) {
                      pointerSelectedIndexRef.current = index;
                    }
                    onHover(index);
                  }}
                  onMouseDown={(event) => {
                    event.preventDefault();
                  }}
                  onClick={(event) => {
                    event.preventDefault();
                    if (event.button === 0) {
                      onSelect(reference);
                    }
                  }}
                >
                  <MentionIcon reference={reference} />
                  <span className="min-w-0 flex-1 truncate">{reference.label}</span>
                  {reference.kind === "session" && !reference.submenu && reference.description ? (
                    <span className="max-w-[5.5rem] shrink-0 truncate text-[11px] text-muted-foreground/75">
                      {reference.description}
                    </span>
                  ) : null}
                  {reference.submenu ? <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" /> : null}
                </button>
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function buildMentionSections(references: ComposerMentionReference[], t: (key: string) => string): MentionSection[] {
  const entries = references.map((reference, index) => ({ index, reference }));
  const actionEntries = entries.filter(({ reference }) => reference.kind === "action" || reference.submenu);
  const groupedSections = [
    { id: "session", label: "", entries: entries.filter(({ reference }) => reference.kind === "session" && !reference.submenu) },
    { id: "plugin", label: t("composer.mentionPluginLabel"), entries: entries.filter(({ reference }) => reference.kind === "plugin") },
    { id: "page", label: t("page.name"), entries: entries.filter(({ reference }) => reference.kind === "page" || reference.kind === "note") },
    { id: "sheet", label: t("sheet.name"), entries: entries.filter(({ reference }) => reference.kind === "sheet") },
    { id: "widget", label: t("composer.mentionWidgetLabel"), entries: entries.filter(({ reference }) => reference.kind === "widget") },
    { id: "skill", label: t("composer.mentionSkillLabel"), entries: entries.filter(({ reference }) => reference.kind === "skill") },
  ].filter((section) => section.entries.length > 0);
  if (actionEntries.length === 0) {
    return groupedSections;
  }
  return [{ id: "actions", label: "", entries: actionEntries }, ...groupedSections];
}

function MentionIcon({ reference }: { reference: ComposerMentionReference }) {
  if (reference.kind === "session") return <ColoredMentionIcon tone="info" icon={<MessageSquareText className="size-3.5" />} />;
  if (reference.kind === "widget" || reference.kind === "page" || reference.kind === "note" || reference.kind === "sheet") {
    return <StudioItemIcon kind={reference.kind} icon={reference.itemIcon} iconColor={reference.itemIconColor} size="xs" />;
  }
  if (reference.pluginSource === "builtin" && reference.pluginID) {
    return <BuiltinPluginIcon pluginID={reference.pluginID} size="xs" />;
  }
  if (reference.kind === "plugin") {
    return <AppIcon icon={reference.pluginIcon} size="xs" src={reference.iconURL} />;
  }
  if (reference.iconURL) {
    return <IdentityIcon fallback={reference.kind === "skill" ? "skill" : "app"} fit="contain" size="xs" src={reference.iconURL} />;
  }
  if (reference.kind === "skill") {
    return <ColoredMentionIcon tone="info" icon={<WandSparkles className="size-3.5" />} />;
  }
  if (reference.kind === "action" && reference.actionID === "folder") {
    return <ColoredMentionIcon tone="amber" icon={<FolderOpen className="size-3.5" />} />;
  }
  if (reference.kind === "action" && reference.actionID === "screenshot") {
    return <ColoredMentionIcon tone="info" icon={<ScanLine className="size-3.5" />} />;
  }
  if (reference.kind === "action" && reference.actionID === "photo") {
    return <ColoredMentionIcon tone="emerald" icon={<Camera className="size-3.5" />} />;
  }
  return <ColoredMentionIcon tone="sky" icon={<Paperclip className="size-3.5" />} />;
}

function ColoredMentionIcon({ icon, tone }: { icon: ReactNode; tone: "amber" | "emerald" | "info" | "sky" }) {
  const toneClass = {
    amber: "bg-amber-600 text-white",
    emerald: "bg-emerald-600 text-white",
    info: "bg-blue-600 text-white",
    sky: "bg-sky-600 text-white",
  }[tone];
  return <span className={cn("grid size-5 shrink-0 place-items-center rounded-full", toneClass)}>{icon}</span>;
}

