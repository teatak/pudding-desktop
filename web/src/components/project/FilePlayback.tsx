import { useEffect, useRef, useState } from "react";
import { AppTooltip } from "@/components/AppTooltip";
import { AudioLines, ExternalLink, FolderOpen } from "@/components/icons";
import { ShellActionButton } from "@/components/ShellActionButton";
import { Spinner } from "@/components/Spinner";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/i18n";
import { useClientCapabilities } from "@/lib/clientCapabilities";
import { desktopBridge, revealDesktopPath } from "@/lib/desktopBridge";
import { fileNameFromPath } from "@/lib/fileLanguage";
import { fileManagerLabels } from "@/lib/fileManager";
import { formatBytes } from "@/lib/fileSize";
import { toast } from "@/lib/notifications";
import { ProjectFileToolbar } from "./ProjectFileToolbar";
import { ProjectFileTypeIcon } from "./ProjectFileTypeIcon";
import { projectMediaKind } from "./projectPreviewKinds";

function FileActions({ path, compact }: { path: string; compact: boolean }) {
  const { t } = useI18n();
  const { nativeActions } = useClientCapabilities();
  const [opening, setOpening] = useState(false);
  const bridge = desktopBridge();
  if (!nativeActions || !bridge) return null;
  const manager = fileManagerLabels(t);
  const openLabel = t("project.openSystemFile");
  const open = async () => {
    setOpening(true);
    try {
      if (!await bridge.openSystemFile?.(path)) toast.error(t("project.openSystemFileFailed"));
    } catch {
      toast.error(t("project.openSystemFileFailed"));
    } finally {
      setOpening(false);
    }
  };
  const reveal = async () => {
    if (!await revealDesktopPath(path)) toast.error(manager.revealFailed);
  };
  const openProps = { "data-open-system-file": path, "aria-label": openLabel, disabled: opening, onClick: open };
  if (compact) return <>
    {bridge.openSystemFile && <AppTooltip content={openLabel}>
      <ShellActionButton size="icon-sm" {...openProps}><ExternalLink /></ShellActionButton>
    </AppTooltip>}
    {bridge.revealPath && <AppTooltip content={manager.reveal}>
      <ShellActionButton size="icon-sm" aria-label={manager.reveal} onClick={reveal}><FolderOpen /></ShellActionButton>
    </AppTooltip>}
  </>;
  return <div className="flex flex-wrap justify-center gap-2 pt-2">
    {bridge.openSystemFile && <Button type="button" size="sm" {...openProps}><ExternalLink />{openLabel}</Button>}
    {bridge.revealPath && <Button type="button" size="sm" variant="outline" onClick={reveal}><FolderOpen />{manager.reveal}</Button>}
  </div>;
}

// Project resources, clicked chat files and dropped files use the same player.
// Only the transport differs. A preview never opens a native application.
export function FilePlayback({ path, absolutePath, src, dropped, size, tooLarge }: {
  path: string;
  absolutePath?: string;
  src?: string;
  dropped?: File;
  size?: number;
  tooLarge?: boolean;
}) {
  const { t } = useI18n();
  const [failed, setFailed] = useState(false);
  const [videoReady, setVideoReady] = useState(false);
  const [objectURL, setObjectURL] = useState<string>();
  const video = useRef<HTMLVideoElement>(null);
  const audio = useRef<HTMLAudioElement>(null);
  const kind = projectMediaKind(path);
  const playingVideo = kind === "video" && !failed;
  const name = fileNameFromPath(path);
  useEffect(() => {
    if (!dropped || !kind) return;
    const url = URL.createObjectURL(dropped);
    setObjectURL(url);
    return () => URL.revokeObjectURL(url);
  }, [dropped, kind]);
  useEffect(() => {
    const player = video.current ?? audio.current;
    return () => player?.pause();
  }, []);
  const local = dropped || src?.startsWith("pudding-media:");
  const loadingVideo = !videoReady && (!src || local);
  const playerProps = {
    controls: true, controlsList: "nodownload", preload: local ? "auto" : "metadata", "aria-label": name,
    src: src || objectURL, onError: () => setFailed(true),
  };
  return <div className="flex h-full min-h-0 flex-col bg-[var(--workspace-file-editor-background)]">
    <ProjectFileToolbar path={path} actions={kind && !failed && absolutePath
      ? <FileActions path={absolutePath} compact /> : undefined} />
    {playingVideo ? (
      <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden">
        {loadingVideo && <span className="absolute inline-flex animate-in text-muted-foreground fade-in-0 [animation-delay:150ms] [animation-fill-mode:backwards]">
          <Spinner aria-label={t("common.loading")} />
        </span>}
        <video ref={video} playsInline onLoadedData={() => setVideoReady(true)}
          className={`max-h-full w-full bg-black object-contain${loadingVideo ? " invisible" : ""}`} {...playerProps} />
      </div>
    ) : (
      <div className="min-h-0 flex-1 overflow-auto p-5">
        <div className="mx-auto flex min-h-full max-w-md flex-col items-center justify-center gap-2.5 text-center">
          {kind === "audio" && !failed
            ? <AudioLines className="mb-1 size-10 text-muted-foreground" />
            : <ProjectFileTypeIcon path={path} className="mb-1 size-12" />}
          <bdi className="max-w-full select-text text-sm font-medium [overflow-wrap:anywhere]">{name}</bdi>
          {size != null && <span className="text-xs text-muted-foreground">{formatBytes(size)}</span>}
          {kind === "audio" && !failed ? (
            <audio ref={audio} className="mt-2 w-full" {...playerProps} />
          ) : <>
            <p role="status" className="text-xs text-muted-foreground">
              {t(failed ? "project.mediaPlaybackFailed" : tooLarge ? "project.browserFileTooLarge" : "project.browserUnsupportedFile")}
            </p>
            {absolutePath && <FileActions path={absolutePath} compact={false} />}
          </>}
        </div>
      </div>
    )}
  </div>;
}
