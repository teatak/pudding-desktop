import { useContext } from "react";
import { ChevronRight, FileDiff, Image } from "@/components/icons";
import { activityRowClass } from "@/components/ActivityGroup";
import { needsFileManager, type ConversationOutput } from "@/components/conversationOutputs";
import { DiffLineCounts } from "@/components/diff/DiffLineCounts";
import type { ImageLightboxItem } from "@/components/ImageLightbox";
import { ProjectFileTypeIcon } from "@/components/project/ProjectFileTypeIcon";
import { chatImageLinkPath, chatTextLinkPath } from "@/components/project/projectMarkdownLinks";
import { isProjectImagePath, isSystemFile, projectFileSupportsPreview, projectMediaKind } from "@/components/project/projectPreviewKinds";
import { useMarkdownLink } from "@/components/project/useMarkdownLink";
import { ProjectFileNavigationContext } from "@/components/project/ChildProjectNavigation";
import { ShellActionButton } from "@/components/ShellActionButton";
import { useRevealProjectResource, useRevealSessionWorkspace } from "@/hooks/useSessionWorkspacePresentation";
import { useI18n } from "@/i18n";
import { isImageAttachmentLike } from "@/lib/attachmentUploads";
import { attachmentResourceURL } from "@/lib/attachmentURL";
import { useClientCapabilities } from "@/lib/clientCapabilities";
import { desktopBridge } from "@/lib/desktopBridge";
import { fileManagerLabels } from "@/lib/fileManager";
import { localFileBrowserURL, markdownLinkHref } from "@/lib/markdownLinks";
import { cn } from "@/lib/utils";
import { openTurnFileChanges } from "@/state/filePreviewStore";

export function ConversationOutputRow({ item, sessionID, token, onPreviewImage, outputTime }: {
  item: Exclude<ConversationOutput, { kind: "studio" }>;
  sessionID: string;
  token: string;
  onPreviewImage: (image: ImageLightboxItem) => void;
  outputTime?: React.ReactNode;
}) {
  const { t } = useI18n();
  const { parentSessionID, revealFile } = useContext(ProjectFileNavigationContext);
  const reveal = useRevealProjectResource(parentSessionID ?? sessionID);
  const rowClass = outputTime
    ? "pudding-custom-radius h-10 w-full min-w-0 justify-start gap-2.5 rounded-lg px-2 text-left text-[13px]"
    : activityRowClass;
  const trailing = outputTime && <>{outputTime}<ChevronRight aria-hidden className="size-3.5 text-muted-foreground" /></>;
  if (item.kind === "changes") {
    const title = t(item.changes.length === 1 ? "transcript.turnFilesSummaryOne" : "transcript.turnFilesSummary")
      .replace("{count}", String(item.changes.length));
    return (
      <ShellActionButton className={rowClass} size="sm" aria-label={t("transcript.turnFilesReview") + " · " + title}
        onClick={() => reveal(() => openTurnFileChanges(parentSessionID ?? sessionID, item.turnID, item.changes))}>
        <span className="grid size-6 shrink-0 place-items-center rounded-md bg-muted text-muted-foreground in-data-[overview-output]:rounded-full"><FileDiff className="size-4" /></span>
        <span className="min-w-0 flex-1 truncate">{title}</span>
        <DiffLineCounts additions={item.changes.reduce((sum, change) => sum + change.additions, 0)}
          deletions={item.changes.reduce((sum, change) => sum + change.deletions, 0)} className="gap-1 text-[11px]" />
        {trailing}
      </ShellActionButton>
    );
  }

  const attachment = item.kind === "attachment" ? item.attachment : undefined;
  const path = item.kind === "attachment" ? item.attachment.name : item.path;
  const name = path.split(/[\\/]/).pop() || path;
  const image = attachment ? isImageAttachmentLike(attachment.mime, name) : isProjectImagePath(path);
  const url = attachmentResourceURL(attachment, token);
  const content = <>
    {image && url
      ? <img src={url} alt="" loading="lazy" className="size-6 shrink-0 rounded-md object-cover" />
      : <span className={cn("grid size-6 shrink-0 place-items-center rounded-md in-data-[overview-output]:rounded-full", image
        ? "bg-violet-500/10 text-violet-600 dark:text-violet-400" : "bg-muted")}>
          {image ? <Image className="size-4" /> : <ProjectFileTypeIcon path={path} />}
        </span>}
    <span className="min-w-0 flex-1 truncate">{name}</span>
    {trailing ?? <span className="text-[11px] font-normal text-muted-foreground">{t(image ? "workspace.kind.image" : "workspace.kind.file")}</span>}
  </>;
  const media = projectMediaKind(path);
  if (item.kind === "link" || item.kind === "file" && (media || !projectFileSupportsPreview(path))) {
    const href = item.kind === "link" ? item.href : localFileBrowserURL(path);
    const external = needsFileManager(path) || (item.kind === "file" && item.change.binary && !media && !isSystemFile(path));
    return <OutputLink sessionID={sessionID} token={token} href={href} path={path} external={external} className={rowClass}>{content}</OutputLink>;
  }
  if (item.kind === "file") {
    return (
      <ShellActionButton size="sm" className={rowClass} title={path} onClick={() => reveal(() =>
        revealFile({ sessionID, absolutePath: path, rootPath: item.change.rootPath, relativePath: item.change.path }))}>
        {content}
      </ShellActionButton>
    );
  }
  if (!image) {
    return <ShellActionButton asChild size="sm" className={rowClass}>
      <a href={url} title={path} target="_blank" rel="noreferrer">{content}</a>
    </ShellActionButton>;
  }
  return <ShellActionButton size="sm" className={rowClass} title={path}
    onClick={() => onPreviewImage({ id: item.attachment.id, name, size: item.attachment.size, url })}>
    {content}
  </ShellActionButton>;
}

function OutputLink({ href, path, sessionID, token, external, children, className }: {
  href: string; path: string; sessionID: string; token: string; external: boolean; children: React.ReactNode; className: string;
}) {
  const { t } = useI18n();
  const { nativeActions } = useClientCapabilities();
  const revealInFileManager = Boolean(external && nativeActions && desktopBridge()?.revealPath);
  const open = useMarkdownLink({ sessionID, token, previewSessionImages: !revealInFileManager, revealInFileManager });
  const reveal = useRevealSessionWorkspace(sessionID);
  const activate = () => revealInFileManager ? open(href) : reveal(() => open(href));
  return <ShellActionButton asChild size="sm" className={className}>
    <a href={markdownLinkHref(href)} role="link" tabIndex={0} data-chat-image-session={sessionID}
      title={revealInFileManager ? fileManagerLabels(t).reveal + " · " + path : path}
      data-chat-image-path={chatImageLinkPath(href)} data-chat-text-path={chatTextLinkPath(href)}
      onClick={event => { event.preventDefault(); activate(); }}
      onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); activate(); } }}
      onAuxClick={event => { event.preventDefault(); if (event.button === 1) activate(); }}>
      {children}
    </a>
  </ShellActionButton>;
}
