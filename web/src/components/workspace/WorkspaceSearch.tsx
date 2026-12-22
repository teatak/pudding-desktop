import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState, type RefObject } from "react";
import { APIError, type ProjectTreeResponse, type ScheduledTaskView, type Session } from "@/api/client";
import { queryKeys } from "@/api/queryKeys";
import { BrowserSuggestionField, SuggestionLabel, type BrowserSuggestion } from "@/browser/BrowserSuggestionField";
import { BrowserToolbar } from "@/browser/BrowserToolbar";
import { browserCompactURL, browserSearchURL, browserStartAddress, browserSuggestionKey } from "@/browser/helpers";
import type { ElectronBrowserSurfaceTab } from "@/browser/useElectronRequiredBrowserTabs";
import { AppTooltip } from "@/components/AppTooltip";
import { assistantTaskFinished, assistantTaskStatus } from "@/components/assistant/AssistantTaskCard";
import { ConversationOutputRow } from "@/components/ConversationOutputRow";
import type { ConversationOutput } from "@/components/conversationOutputs";
import type { ImageLightboxItem } from "@/components/ImageLightbox";
import { ArrowRight, Bot, Clock3, Globe, MessageCircle, Search, X } from "@/components/icons";
import { ProjectFileTypeIcon } from "@/components/project/ProjectFileTypeIcon";
import { projectAbsolutePath } from "@/components/project/projectPaths";
import { projectDirectoryQuery, projectRootsQuery } from "@/components/project/projectTreeRows";
import { Spinner } from "@/components/Spinner";
import { Button } from "@/components/ui/button";
import type { AssistantTask, ChildSession, LibraryEntry } from "@/contracts/api";
import type { WorkspaceStartNavigation } from "@/hooks/useSessionWorkspacePresentation";
import { useI18n } from "@/i18n";
import { useClientCapabilities } from "@/lib/clientCapabilities";
import { primaryShortcut, shortcutKeycapClassName } from "@/lib/keyboardShortcuts";
import { scheduleLabel, scheduledTaskStatus } from "@/lib/scheduledTasks";
import { turnFileChangeFullPath } from "@/lib/turnFileChanges";
import { cn } from "@/lib/utils";
import { hasAPIAuthentication } from "@/state/apiTransport";
import { requestProjectFileReveal } from "@/state/projectRevealStore";
import { childWorkspaceTabKey, scheduledTaskWorkspaceTabKey } from "@/state/workspaceStore";
import { LibraryResourceIcon } from "./LibraryResourceRow";
import { librarySearchTerms } from "./libraryPresentation";

export function WorkspaceSearch({
  active, sessionID, token, searchRef, browserTab, navigating, loading, narrow, entries, openedItemIDs,
  assistantTasks, childSessions, schedules, outputs, onPreviewImage, onOpen, onOpenTab, onOpenBrowserURL,
}: {
  active: boolean;
  sessionID: string;
  token: string;
  searchRef: RefObject<HTMLInputElement | null>;
  browserTab?: ElectronBrowserSurfaceTab;
  navigating?: boolean;
  loading: boolean;
  narrow: boolean;
  entries: LibraryEntry[];
  openedItemIDs?: ReadonlySet<string>;
  assistantTasks: AssistantTask[];
  childSessions: ChildSession[];
  schedules: ScheduledTaskView[];
  outputs: ConversationOutput[];
  onPreviewImage: (image: ImageLightboxItem) => void;
  onOpen: (entry: LibraryEntry) => void;
  onOpenTab: WorkspaceStartNavigation["openTab"];
  onOpenBrowserURL: (url: string) => void;
}) {
  const { t, locale } = useI18n();
  const { embeddedBrowser, projects } = useClientCapabilities();
  const [search, setSearch] = useState("");
  const client = useQueryClient();
  const searchFiles = Boolean(active && search.trim() && projects && sessionID && hasAPIAuthentication(token));
  const roots = useQuery({ ...projectRootsQuery(token, sessionID), enabled: searchFiles });
  const directories = useQueries({
    queries: searchFiles ? (roots.data?.roots || []).map(root => projectDirectoryQuery(token, sessionID, root.id, ".")) : [],
  });

  const suggestions = () => {
    const items: BrowserSuggestion[] = [];
    for (const entry of entries) {
      if (!entry.available || (entry.kind === "studio" ? !entry.savedItemID : !entry.url || !embeddedBrowser)) continue;
      const title = entry.title || (entry.url ? browserCompactURL(entry.url) : t("studio.untitled"));
      const keywords = librarySearchTerms(entry, t);
      if (entry.savedItemID && openedItemIDs?.has(entry.savedItemID)) keywords.push(t("studio.opened"));
      items.push({
        id: entry.kind === "studio" ? "studio:" + entry.savedItemID : browserSuggestionKey(entry.url!),
        title, url: entry.url, keywords,
        action: () => <button type="button" tabIndex={-1} title={entry.url || title} onClick={() => onOpen(entry)}>
          <SuggestionLabel icon={<LibraryResourceIcon layout="shortcut" entry={entry} />} title={title}
            detail={entry.url ? browserCompactURL(entry.url) : keywords[0]}
            type={entry.favoriteID ? t("workspace.library.saved") : t("studio.title")} />
        </button>,
      });
    }
    for (const task of assistantTasks) {
      const target = client.getQueryState<Session>(queryKeys.session(task.sessionID));
      if (target?.data?.archivedAt || (target?.error instanceof APIError && target.error.status === 404)) continue;
      items.push({
        id: "assistant:" + task.sessionID, title: task.title,
        keywords: [task.summary, target?.data?.title, t(`collaboration.${assistantTaskStatus(task)}`),
          assistantTaskFinished(task) ? t("workspace.overview.finished") : t("assistant.tasks")],
        action: () => <Link to="/" search={{ session: task.sessionID }} tabIndex={-1}>
          <SuggestionLabel icon={<MessageCircle className="size-4" />} title={task.title} type={t("assistant.tasks")} />
        </Link>,
      });
    }
    for (const child of childSessions) {
      if (child.archivedAt) continue;
      const title = child.taskTitle || child.session.title || t("collaboration.task");
      const id = childWorkspaceTabKey(child.session.id);
      items.push({
        id, title, keywords: [child.session.title, child.summary, t(`collaboration.${child.status}`), t("collaboration.title")],
        action: () => <button type="button" tabIndex={-1} onClick={() => onOpenTab(id)}>
          <SuggestionLabel icon={<Bot className="size-4" />} title={title} type={t("collaboration.title")} />
        </button>,
      });
    }
    for (const task of schedules) {
      const status = scheduledTaskStatus(task);
      const id = scheduledTaskWorkspaceTabKey(task.id);
      items.push({
        id, title: task.name, keywords: [scheduleLabel(task.schedule, locale, t), t("schedule.title"),
          t(`schedule.${status === "completed" ? "done" : status}`)],
        action: () => <button type="button" tabIndex={-1} onClick={() => onOpenTab(id)}>
          <SuggestionLabel icon={<Clock3 className="size-4" />} title={task.name} type={t("schedule.title")} />
        </button>,
      });
    }
    const addFile = (item: Exclude<ConversationOutput, { kind: "studio" | "changes" }>) => {
      const path = item.kind === "attachment" ? item.attachment.name : item.path;
      const source = item.kind === "attachment" && item.attachment.sourcePath;
      items.push({
        id: source ? "file:" + source.replaceAll("\\", "/") : item.key,
        title: path.split(/[\\/]/).pop() || path, keywords: [path, source || undefined],
        action: () => <ConversationOutputRow item={item} token={token} sessionID={sessionID} onPreviewImage={onPreviewImage} />,
      });
    };
    for (const item of outputs) {
      if (item.kind === "studio") continue;
      if (item.kind !== "changes") {
        addFile(item);
        continue;
      }
      for (const change of item.changes) {
        if (change.kind === "deleted") continue;
        const path = turnFileChangeFullPath(change);
        addFile({ kind: "file", path, change, key: "file:" + path.replaceAll("\\", "/"), createdAt: item.createdAt });
      }
    }
    // Search authorized roots and previously browsed folders. Never start a
    // recursive content scan on every keystroke or reuse another session's tree.
    if (searchFiles) {
      const listings = client.getQueriesData<ProjectTreeResponse>({ queryKey: queryKeys.projectTrees(sessionID) });
      for (const [, listing] of listings) {
        if (!listing) continue;
        const root = roots.data?.roots.find(root => root.id === listing.rootID);
        if (!root) continue;
        for (const entry of listing.entries) {
          if (entry.type !== "file") continue;
          const path = projectAbsolutePath(root.path, entry.path);
          items.push({
            id: "file:" + path.replaceAll("\\", "/"), title: entry.name, keywords: [entry.path, path],
            action: () => <button type="button" tabIndex={-1} title={path} onClick={() => onOpenTab("project", () =>
              requestProjectFileReveal({ sessionID, absolutePath: path, rootPath: root.path, relativePath: entry.path }))}>
              <SuggestionLabel icon={<ProjectFileTypeIcon path={path} />} title={entry.name}
                detail={root.name + "/" + entry.path} type={t("workspace.kind.file")} />
            </button>,
          });
        }
      }
    }
    return items;
  };

  const label = t(embeddedBrowser ? "workspace.overview.search" : "workspace.overview.searchLocal");
  const address = embeddedBrowser && browserStartAddress(search);
  const webTarget = embeddedBrowser && search.trim() && (address || browserSearchURL(search.trim()));
  const busy = loading || (searchFiles && (roots.isLoading || directories.some(list => list.isLoading)));
  const field = (
    <BrowserSuggestionField active={active} token={token} sessionID={sessionID} inputRef={searchRef}
      workspace={suggestions} value={search} onChange={setSearch} pending={navigating}
      onSubmit={value => onOpenBrowserURL(browserStartAddress(value) || browserSearchURL(value.trim()))}
      leading={busy ? <Spinner className="size-3.5" /> : <Search className="size-3.5" />}
      aria-keyshortcuts={primaryShortcut("K").aria} data-overview-search aria-label={label}
      placeholder={embeddedBrowser && narrow ? t("browser.urlPlaceholder") : label}
      className={cn("placeholder-shown:text-ellipsis", webTarget ? "pr-16" : search ? "pr-9" : "pr-14 @max-[26rem]:pr-2.5")}>
      <div className={cn("absolute inset-y-0 my-auto flex items-center gap-1", search ? "right-[3px]" : "right-2")}>
        {webTarget && <AppTooltip content={address ? t("browser.openURL") : t("transcript.toolWebSearch")}>
          <Button size="icon-xs" variant="ghost" disabled={navigating}
            aria-label={address ? t("browser.openURL") : t("transcript.toolWebSearch")}
            onClick={() => onOpenBrowserURL(webTarget)}>
            {address ? <ArrowRight className="size-4" /> : <Globe className="size-4" />}
          </Button>
        </AppTooltip>}
        {search ? <AppTooltip content={t("workspace.clearSearch")}>
          <Button aria-label={t("workspace.clearSearch")} size="icon-xs" variant="ghost" className="text-muted-foreground"
            onClick={() => { setSearch(""); searchRef.current?.focus(); }}>
            <X className="size-3.5" />
          </Button>
        </AppTooltip> : <kbd className={cn(shortcutKeycapClassName, "@max-[26rem]:hidden")}>{primaryShortcut("K").label}</kbd>}
      </div>
    </BrowserSuggestionField>
  );
  return embeddedBrowser && active
    ? <BrowserToolbar activeTab={browserTab} sessionID={sessionID} token={token} addressField={field}
        onOpenFind={() => searchRef.current?.focus()} />
    : field;
}
