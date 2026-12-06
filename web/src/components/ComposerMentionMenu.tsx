import {
  Camera,
  FolderOpen,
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
}: {
  references: ComposerMentionReference[];
  selectedIndex: number;
  onHover: (index: number) => void;
  onSelect: (reference: ComposerMentionReference) => void;
}) {
  const { t } = useI18n();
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
      className={cn(
        "absolute bottom-full z-40 w-[min(16rem,calc(100%-2rem))] text-sm",
        composerSuggestionPanelClassName,
      )}
      role="listbox"
      onMouseDown={(event) => event.preventDefault()}
      onContextMenu={(event) => event.preventDefault()}
    >
      {references.length === 0 ? (
        <div className="flex h-9 items-center px-3 text-xs text-muted-foreground">{t("composer.mentionNoMatch")}</div>
      ) : (
        <div
          ref={listRef}
          className="grid max-h-[20.25rem] gap-1 overflow-y-auto p-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
          {sections.map((section) => (
            <div key={section.id} className="contents">
              {section.label ? (
                <div className="flex h-9 items-center rounded-md px-2 text-[11px] font-medium text-muted-foreground">
                  {section.label}
                </div>
              ) : null}
              {section.entries.map(({ index, reference }) => (
                <button
                  key={`${reference.kind}:${reference.id}`}
                  ref={index === selectedIndex ? selectedRef : undefined}
                  aria-selected={index === selectedIndex}
                  className={cn(
                    "flex h-9 w-full min-w-0 items-center gap-2 rounded-md px-2 text-left hover:bg-interactive-hover active:bg-interactive-pressed",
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
                  <span className="min-w-0 flex-1 truncate font-medium">{reference.label}</span>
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
  const actionEntries = entries.filter(({ reference }) => reference.kind === "action");
  const groupedSections = [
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
    info: "bg-info text-info-foreground",
    sky: "bg-sky-600 text-white",
  }[tone];
  return <span className={cn("grid size-5 shrink-0 place-items-center rounded", toneClass)}>{icon}</span>;
}
