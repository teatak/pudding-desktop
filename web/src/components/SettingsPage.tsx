import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";

import {
  Activity,
  Archive,
  ArrowLeft,
  AudioLines,
  BookOpen,
  Bot,
  Globe,
  Info,
  MonitorSmartphone,
  Settings2,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Wrench,
  X,
  type LucideIcon,
} from "@/components/icons";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/AppDialog";
import { ShellActionButton } from "@/components/ShellActionButton";
import { AboutSettings } from "@/components/settings/AboutSettings";
import { AgentSettings } from "@/components/settings/AgentSettings";
import { ArchivesSettings } from "@/components/settings/ArchivesSettings";
import { BrowserSettings } from "@/components/settings/BrowserSettings";
import { GeneralSettings } from "@/components/settings/GeneralSettings";
import { PermissionsSettings } from "@/components/settings/PermissionsSettings";
import { ProviderSettings } from "@/components/settings/ProviderSettings";
import { RemoteAccessSettings } from "@/components/settings/RemoteAccessSettings";
import { SkillsSettings } from "@/components/settings/SkillsSettings";
import { ToolsSettings } from "@/components/settings/ToolsSettings";
import { VoiceSettings } from "@/components/settings/VoiceSettings";
import { Spinner } from "@/components/Spinner";
import { UnsavedChangesAlert } from "@/components/UnsavedChangesAlert";
import { useI18n } from "@/i18n";
import { useClientCapabilities } from "@/lib/clientCapabilities";
import { shouldKeepDialogOpenForSelectDismiss } from "@/lib/layerGuards";
import type { SettingsSectionID } from "@/lib/route";
import { cn } from "@/lib/utils";
import {
  closeSettings,
  setSettingsSection,
  useSettingsDialogStore,
} from "@/state/settingsDialogStore";

type SettingsSection = {
  id: SettingsSectionID;
  icon: LucideIcon;
  labelKey: string;
};

type PendingAction =
  | { type: "close" }
  | { type: "section"; section: SettingsSectionID };

type SectionSubheader = {
  title: string;
  onBack: () => void;
};

const SETTINGS_GROUPS: Array<{ labelKey: string; sections: SettingsSection[] }> = [
  {
    labelKey: "settings.group.common",
    sections: [
      { id: "dialogue", icon: SlidersHorizontal, labelKey: "settings.section.dialogue" },
      { id: "model", icon: Sparkles, labelKey: "settings.section.model" },
      { id: "agents", icon: Bot, labelKey: "agents.title" },
      { id: "voice", icon: AudioLines, labelKey: "settings.section.voice" },
    ],
  },
  {
    labelKey: "settings.group.capabilities",
    sections: [
      { id: "skills", icon: BookOpen, labelKey: "settings.section.skills" },
      { id: "tools", icon: Wrench, labelKey: "settings.section.tools" },
    ],
  },
  {
    labelKey: "settings.group.system",
    sections: [
      { id: "remote", icon: MonitorSmartphone, labelKey: "settings.section.remote" },
      { id: "permissions", icon: ShieldCheck, labelKey: "settings.section.permissions" },
      { id: "browser", icon: Globe, labelKey: "settings.section.browser" },
      { id: "usage", icon: Activity, labelKey: "settings.section.usage" },
      { id: "archives", icon: Archive, labelKey: "settings.section.archives" },
      { id: "advanced", icon: Settings2, labelKey: "settings.section.advanced" },
      { id: "about", icon: Info, labelKey: "settings.section.about" },
    ],
  },
];

const SETTINGS_GROUPS_WITHOUT_VOICE = SETTINGS_GROUPS.map((group) => ({
  ...group,
  sections: group.sections.filter((section) => section.id !== "voice"),
}));

// Usage charts pull in recharts; load them only when the usage section opens.
const UsageSettings = lazy(() =>
  import("@/components/settings/UsageSettings").then((module) => ({ default: module.UsageSettings })),
);

// 大号居中设置弹窗：左侧分组导航，右侧滚动展示当前分区；
// 有未保存修改时，切换分区或关闭弹窗都会先弹出确认。
export function SettingsDialog({ token }: { token: string }) {
  const { t } = useI18n();
  const open = useSettingsDialogStore((state) => state.open);
  const section = useSettingsDialogStore((state) => state.section);
  const { voice } = useClientCapabilities();
  const groups = voice ? SETTINGS_GROUPS : SETTINGS_GROUPS_WITHOUT_VOICE;
  const sections = groups.flatMap((group) => group.sections);
  const current = sections.find((item) => item.id === section) ?? sections[0];
  // 有修改状态的分区（通用、模型配置、远程访问）自行上报，卸载或关闭时清掉。
  const [dirty, setDirty] = useState(false);
  const [pendingAction, setPendingAction] = useState<PendingAction | null>(null);
  const [subheader, setSubheader] = useState<SectionSubheader | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) {
      setDirty(false);
      setPendingAction(null);
      setSubheader(null);
    }
  }, [open]);

  useEffect(() => {
    setSubheader(null);
  }, [current.id]);

  const hasSubheader = Boolean(subheader);
  useEffect(() => {
    scrollContainerRef.current?.scrollTo({ top: 0 });
  }, [current.id, hasSubheader]);

  const requestClose = useCallback(() => {
    if (dirty) {
      setPendingAction({ type: "close" });
      return;
    }
    closeSettings();
  }, [dirty]);

  const requestSection = useCallback(
    (nextID: SettingsSectionID) => {
      if (nextID === current.id) {
        subheader?.onBack();
        return;
      }
      if (dirty) {
        setPendingAction({ type: "section", section: nextID });
        return;
      }
      setSettingsSection(nextID);
    },
    [current.id, dirty, subheader],
  );

  const handleOpenChange = useCallback(
    (nextOpen: boolean) => {
      if (!nextOpen) {
        requestClose();
      }
    },
    [requestClose],
  );

  const handleDiscard = useCallback(() => {
    const action = pendingAction;
    setPendingAction(null);
    setDirty(false);
    if (action?.type === "section") {
      setSettingsSection(action.section);
    } else if (action?.type === "close") {
      closeSettings();
    }
  }, [pendingAction]);

  return (
    <>
      <Dialog open={open} onOpenChange={handleOpenChange}>
        <DialogContent
          showCloseButton={false}
          data-settings-dialog={current.id}
          className="flex h-[min(700px,calc(100vh-3rem))] w-[min(960px,calc(100vw-2rem))] max-w-none flex-col gap-0 overflow-hidden p-0 ring-black/[0.08] sm:max-w-[960px] sm:flex-row dark:ring-white/[0.07]"
          onPointerDownOutside={(event) => {
            if (shouldKeepDialogOpenForSelectDismiss(event.target)) {
              event.preventDefault();
            }
          }}
          onInteractOutside={(event) => {
            if (shouldKeepDialogOpenForSelectDismiss(event.target)) {
              event.preventDefault();
            }
          }}
        >
          <aside
            data-settings-sidebar
            className="flex shrink-0 flex-col border-b border-border/70 bg-(--shell-sidebar-background) sm:w-[216px] sm:border-r sm:border-b-0"
          >
            <div className="flex h-12 shrink-0 items-center px-4">
              <DialogTitle className="text-[15px] font-semibold tracking-tight text-foreground">
                {t("settings.title")}
              </DialogTitle>
              <DialogDescription className="sr-only">{t("settings.title")}</DialogDescription>
            </div>
            <nav
              aria-label={t("settings.title")}
              className="flex min-h-0 flex-1 gap-1 overflow-x-auto px-2 pb-2.5 sm:flex-col sm:gap-0 sm:overflow-x-hidden sm:overflow-y-auto sm:pb-3"
            >
              {groups.map((group) => (
                <div
                  key={group.labelKey}
                  className="flex shrink-0 items-center gap-0.5 sm:flex-col sm:items-stretch sm:pt-3 sm:first:pt-1"
                >
                  <div className="hidden px-2.5 pb-1 text-[11px] font-medium text-muted-foreground sm:block">
                    {t(group.labelKey)}
                  </div>
                  {group.sections.map((item) => {
                    const Icon = item.icon;
                    const active = item.id === current.id;
                    return (
                      <button
                        key={item.id}
                        aria-current={active ? "page" : undefined}
                        className={cn(
                          "flex h-8 shrink-0 items-center gap-2 pudding-round-action px-2.5 text-[13px] font-normal transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
                          active
                            ? "bg-(--sidebar-selected-background) text-foreground"
                            : "text-(--rail-item-foreground) hover:bg-(--sidebar-hover-background) hover:text-foreground",
                        )}
                        data-active={active ? "true" : "false"}
                        data-settings-section={item.id}
                        type="button"
                        onClick={() => requestSection(item.id)}
                      >
                        <Icon className="size-4 shrink-0" />
                        <span className="truncate">{t(item.labelKey)}</span>
                      </button>
                    );
                  })}
                </div>
              ))}
            </nav>
          </aside>
          <section className="relative flex min-h-0 min-w-0 flex-1 flex-col bg-background" data-settings-page={current.id}>
            <header className="flex h-12 shrink-0 items-center gap-1.5 border-b border-border/70 pr-3 pl-4 sm:pl-6">
              {subheader ? (
                <ShellActionButton
                  aria-label={t("common.back")}
                  className="-ml-1.5 size-7 shrink-0 text-muted-foreground hover:text-foreground"
                  data-settings-subview-back
                  size="icon-sm"
                  onClick={subheader.onBack}
                >
                  <ArrowLeft className="size-4" />
                </ShellActionButton>
              ) : null}
              <h2 className="min-w-0 flex-1 truncate text-[15px] font-semibold tracking-tight text-foreground">
                {subheader?.title ?? t(current.labelKey)}
              </h2>
              <ShellActionButton
                aria-label={t("common.close")}
                className="size-7 shrink-0 text-muted-foreground hover:text-foreground"
                data-settings-close
                size="icon-sm"
                onClick={requestClose}
              >
                <X className="size-4" />
              </ShellActionButton>
            </header>
            <div ref={scrollContainerRef} className="pudding-settings-surface min-h-0 flex-1 overflow-x-hidden overflow-y-auto">
              <div className="flex min-w-0 flex-col gap-4 px-4 pt-7 pb-10 sm:px-6">
                {current.id === "dialogue" ? <GeneralSettings token={token} onDirtyChange={setDirty} /> : null}
                {current.id === "model" ? (
                  <ProviderSettings token={token} onDirtyChange={setDirty} onHeaderChange={setSubheader} />
                ) : null}
                {current.id === "agents" ? <AgentSettings token={token} /> : null}
                {current.id === "voice" ? <VoiceSettings token={token} /> : null}
                {current.id === "skills" ? <SkillsSettings token={token} /> : null}
                {current.id === "tools" ? <ToolsSettings token={token} /> : null}
                {current.id === "remote" ? <RemoteAccessSettings onDirtyChange={setDirty} /> : null}
                {current.id === "permissions" ? <PermissionsSettings /> : null}
                {current.id === "browser" ? <BrowserSettings /> : null}
                {current.id === "usage" ? (
                  <Suspense fallback={<div className="grid min-h-40 place-items-center"><Spinner className="size-6" /></div>}>
                    <UsageSettings token={token} />
                  </Suspense>
                ) : null}
                {current.id === "archives" ? <ArchivesSettings token={token} /> : null}
                {current.id === "advanced" ? (
                  <div className="grid gap-8">
                    <GeneralSettings token={token} view="advanced" onDirtyChange={setDirty} />
                    {voice && <VoiceSettings token={token} view="advanced" />}
                  </div>
                ) : null}
                {current.id === "about" ? <AboutSettings token={token} /> : null}
              </div>
            </div>
          </section>
        </DialogContent>
      </Dialog>
      <UnsavedChangesAlert
        open={pendingAction !== null}
        onDiscard={handleDiscard}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) {
            setPendingAction(null);
          }
        }}
      />
    </>
  );
}
