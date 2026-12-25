import { useClientCapabilities } from "@/lib/clientCapabilities";
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useCallback, useContext } from "react";
import { toast } from "@/lib/notifications";

import { APIError, getProjectEntry, getSessionOutputImage, listBrowserTabs, listProjectBrowserRoots, type ProjectBrowserRoot } from "@/api/client";
import { queryKeys } from "@/api/queryKeys";
import { useOpenBrowserTab } from "@/browser/useOpenBrowserTab";
import { useRevealSessionWorkspace, WorkspaceStartContext } from "@/hooks/useSessionWorkspacePresentation";
import { useI18n } from "@/i18n";
import { desktopBridge, openExternalURL, revealDesktopPath } from "@/lib/desktopBridge";
import { fileManagerLabels } from "@/lib/fileManager";
import { localFileBrowserURL, resolveMarkdownLink } from "@/lib/markdownLinks";
import { openBrowserReveal } from "@/state/browserRevealStore";
import { openFilePreview, openImageFilePreview, type FilePreviewInput } from "@/state/filePreviewStore";
import { projectBrowserError } from "./projectErrors";
import { resolveProjectMarkdownLink } from "./projectMarkdownLinks";
import { projectAbsolutePath } from "./projectPaths";
import { isProjectImagePath, isProjectPDFPath, isSystemFile, projectMediaKind } from "./projectPreviewKinds";
import type { ProjectSelection } from "./types";
import { ProjectFileNavigationContext } from "./ChildProjectNavigation";

export function useMarkdownLink({ current, roots, sessionID, token, previewSessionImages = false, revealInFileManager = false }: {
  current?: ProjectSelection;
  roots?: ProjectBrowserRoot[];
  sessionID?: string;
  token: string;
  previewSessionImages?: boolean;
  revealInFileManager?: boolean;
}) {
  const capabilities = useClientCapabilities();
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const browser = useOpenBrowserTab(token);
  const revealWorkspace = useRevealSessionWorkspace(sessionID || "");
  const { revealFile } = useContext(ProjectFileNavigationContext);
  const start = useContext(WorkspaceStartContext);
  return useCallback((href: string) => {
    const openURL = (url: string) => {
      if (start) start.openURL(url);
      else if (sessionID && !browser.isPending) browser.mutate({ targetSessionID: sessionID, url });
    };
    const showProject = (show: () => void) => start ? start.openTab("project", show) : show();
    const showPreview = (preview: FilePreviewInput) => showProject(() => openFilePreview(preview));
    const open = async () => {
      const initial = resolveMarkdownLink(href);
      if (initial.kind === "session") {
        await navigate({ to: "/", search: { session: initial.sessionID } });
        return;
      }
      if (initial.kind === "browser-tab") {
        // A chat link can only reveal a tab already in this conversation.
        // The destination never supplies a session or an address to load.
        if (sessionID && capabilities.embeddedBrowser) {
          const { tabs } = await queryClient.fetchQuery({
            queryKey: queryKeys.browserTabs(sessionID),
            queryFn: () => listBrowserTabs(token, sessionID),
            staleTime: 0,
          });
          if (tabs.some(tab => tab.sessionID === sessionID && tab.id === initial.tabID)) {
            revealWorkspace(() => openBrowserReveal(sessionID, initial.tabID));
            return;
          }
        }
        toast.warning(t("browser.tabUnavailable"));
        return;
      }
      if (!capabilities.workspace) {
        if (initial.kind === "external" || initial.kind === "web") await openExternalURL(initial.url);
        else toast.warning(t("remote.filePathUnavailable"));
        return;
      }
      if (initial.kind === "external") { await openExternalURL(initial.url); return; }
      let linkHref = href;
      if (initial.kind === "browser-file") {
        try {
          const fileURL = new URL(initial.url);
          if (!/\.html?$/i.test(decodeURIComponent(fileURL.pathname))) {
            // Keep URL path escapes intact. A literal colon in a file URL names the file.
            linkHref = fileURL.pathname.replace(/:/g, "%3A") + fileURL.hash;
          }
        } catch {}
      }
      const effectiveInitial = linkHref !== href ? resolveMarkdownLink(linkHref) : initial;
      if (effectiveInitial.kind === "web" || effectiveInitial.kind === "browser-file") {
        if (!sessionID) {
          if (effectiveInitial.kind === "web") await openExternalURL(effectiveInitial.url);
          else toast.warning(t("project.browserLinkMissingSource"));
          return;
        }
        openURL(effectiveInitial.url);
        return;
      }
      // Relative paths need session roots before their base can be determined.
      if (effectiveInitial.kind === "invalid" && effectiveInitial.reason !== "missing_source") {
        toast.warning(t("project.browserLinkUnavailable"));
        return;
      }
      if (!sessionID) { toast.warning(t("project.browserLinkMissingSource")); return; }
      // Capture the clicked file before looking up roots. Loading it from disk
      // is only necessary if Core reports it is outside the session workspace.
      const readClickedImage = previewSessionImages && capabilities.nativeActions
        ? desktopBridge()?.takeClickedImagePreview?.() : undefined;
      const readClickedFile = previewSessionImages && capabilities.nativeActions
        ? desktopBridge()?.takeClickedFilePreview?.() : undefined;
      // Chat links follow the session's current directories, including after it
      // moves to another project. A document supplies its own location.
      let effectiveRoots: ProjectBrowserRoot[] = current ? roots ?? [] : [];
      let target = effectiveRoots.length > 0 ? resolveProjectMarkdownLink(linkHref, current, effectiveRoots, previewSessionImages) : undefined;
      if (!target || target.kind !== "file") {
        effectiveRoots = (await queryClient.fetchQuery({
          queryKey: queryKeys.projectBrowserRoots(sessionID),
          queryFn: () => listProjectBrowserRoots(token, sessionID),
          staleTime: 0,
        })).roots;
        target = resolveProjectMarkdownLink(linkHref, current, effectiveRoots, previewSessionImages);
      }
      if (target.kind === "session-image") {
        const path = target.path;
        await openImageFilePreview(sessionID, path, async () => {
          try {
            return await getSessionOutputImage(token, sessionID, path);
          } catch (error) {
            if (!(error instanceof APIError) || error.code !== "outside_session_workspace") throw error;
          }
          if (!readClickedImage || !/^(?:\/|[a-z]:\/)/i.test(path)) {
            toast.warning(t("project.browserFileAccessDenied"));
            return;
          }
          const result = await readClickedImage(path);
          if (result.ok) return new File([result.bytes], result.name, { type: result.type });
          toast.warning(t({
            denied: "project.browserFileAccessDenied",
            changed: "project.imagePreviewChanged",
            not_found: "project.browserFileUnavailable",
            too_large: "project.browserFileTooLarge",
            unsupported: "project.browserUnsupportedFile",
          }[result.reason]));
        }, showPreview);
        return;
      }
      if (target.kind !== "file") {
        if (target.kind === "invalid" && target.reason === "outside_project" && readClickedFile) {
          const projectRoots = effectiveRoots.filter(root => !root.temporary);
          const resolved = effectiveInitial.kind === "file"
            ? effectiveInitial
            : !current && projectRoots.length === 1
              ? resolveMarkdownLink(linkHref, { kind: "directory", path: projectRoots[0].path })
              : undefined;
          if (resolved?.kind === "file" && !/\.html?$/i.test(resolved.absolutePath) &&
              !isProjectImagePath(resolved.absolutePath) && !isProjectPDFPath(resolved.absolutePath)) {
            const result = await readClickedFile(resolved.absolutePath);
            if ("file" in result && result.file) {
              showPreview({ sessionID, source: "local-file", ...result.file, tooLarge: !result.ok && result.reason === "too_large" });
              return;
            }
            if (result.ok && "content" in result) {
              const rangeMatch = resolved.anchor?.match(/^L([1-9]\d*)(?:-L([1-9]\d*))?$/);
              showPreview({
                sessionID,
                path: resolved.absolutePath,
                source: "read",
                content: result.content,
                lineStart: 1,
                lineStep: 1,
                focusLine: rangeMatch ? Number(rangeMatch[1]) : undefined,
                truncated: false,
              });
              return;
            }
            if (!result.ok && (result.reason !== "unsupported" || initial.kind !== "browser-file")) {
              toast.warning(t({
                denied: "project.browserFileAccessDenied",
                changed: "project.imagePreviewChanged",
                not_found: "project.browserFileUnavailable",
                too_large: "project.browserFileTooLarge",
                unsupported: "project.browserUnsupportedFile",
              }[result.reason]));
              return;
            }
          }
        }
        if (effectiveInitial.kind === "file" && (isSystemFile(effectiveInitial.absolutePath) || projectMediaKind(effectiveInitial.absolutePath))) {
          toast.warning(t("project.browserFileAccessDenied"));
          return;
        }
        if (initial.kind === "browser-file") {
          openURL(initial.url);
          return;
        }
        const message = target.kind === "invalid" && target.reason === "outside_project" ? "project.browserLinkOutsideProject"
          : target.kind === "invalid" && target.reason === "missing_source" ? "project.browserLinkMissingSource"
          : "project.browserLinkUnavailable";
        toast.warning(t(message));
        return;
      }
      const root = effectiveRoots.find(item => item.id === target.selection.rootID)!;
      const entry = await getProjectEntry(token, sessionID, root.id, target.selection.path);
      if (entry.type === "file" && revealInFileManager && capabilities.nativeActions && desktopBridge()?.revealPath) {
        const revealed = await revealDesktopPath(projectAbsolutePath(root.path, entry.path));
        if (!revealed) toast.error(fileManagerLabels(t).revealFailed);
        return;
      }
      if (entry.type === "file" && /\.html?$/i.test(entry.path)) {
        openURL(localFileBrowserURL(`${root.path.replace(/[\\/]+$/, "")}/${entry.path}`, target.anchor));
        return;
      }
      const rangeMatch = target.anchor?.match(/^L([1-9]\d*)(?:-L([1-9]\d*))?$/);
      const line = rangeMatch ? Number(rangeMatch[1]) : undefined;
      const endLine = rangeMatch?.[2] ? Number(rangeMatch[2]) : undefined;
      showProject(() => revealFile({
        sessionID, rootPath: root.path, relativePath: entry.path, kind: entry.type,
        line,
        endLine,
        anchor: rangeMatch ? undefined : target.anchor,
      }, root));
    };
    void open().catch(error => toast.warning(projectBrowserError(error, t)));
    return true;
  }, [capabilities.workspace, capabilities.nativeActions, capabilities.embeddedBrowser, browser.isPending, browser.mutate, current, navigate, previewSessionImages, queryClient, revealFile, revealInFileManager, revealWorkspace, roots, sessionID, start, t, token]);
}
