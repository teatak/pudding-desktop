import { useEffect, useState, type ReactNode } from "react";
import { AppTooltip } from "@/components/AppTooltip";
import { Download } from "@/components/icons";
import { ImageZoomControls, useImageZoom, ZoomableImage, type ImageActionProps } from "@/components/ImageZoom";
import { ShellActionButton } from "@/components/ShellActionButton";
import { useI18n } from "@/i18n";
import { fileNameFromPath } from "@/lib/fileLanguage";
import { downloadImageWithToast } from "@/lib/imageDownload";
import { ProjectFileToolbar } from "./ProjectFileToolbar";

function ImageAction({ label, ...props }: ImageActionProps) {
  return (
    <AppTooltip content={label}>
      <ShellActionButton size="icon-sm" aria-label={label} {...props} />
    </AppTooltip>
  );
}

export function ImageFilePreview({ active, file, path }: { active: boolean; file: File; path: string }) {
  const [src, setSrc] = useState("");
  useEffect(() => {
    const url = URL.createObjectURL(file);
    setSrc(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  return src ? <ProjectImagePreview active={active} alt={file.name} path={path} src={src} /> : null;
}

export function ProjectImagePreview({ active, alt, path = alt, src, viewModeToggle }: { active: boolean; alt: string; path?: string; src: string; viewModeToggle?: ReactNode }) {
  const { t } = useI18n();
  const [downloading, setDownloading] = useState(false);
  const [failed, setFailed] = useState(false);
  const view = useImageZoom(active, 24);

  return (
    <div className="flex h-full min-h-0 flex-col bg-[var(--workspace-file-editor-background)]">
      <ProjectFileToolbar path={path} actions={!failed ? (
          <>
            {viewModeToggle}
            <ImageZoomControls view={view} Action={ImageAction} />
            <ImageAction
              label={t("imageLightbox.download")}
              disabled={downloading}
              onClick={() => {
                setDownloading(true);
                void downloadImageWithToast({ url: src, name: fileNameFromPath(alt) }, t).finally(() => setDownloading(false));
              }}
            >
              <Download />
            </ImageAction>
          </>
        ) : null} />
      <div className="relative min-h-0 flex-1 overflow-hidden">
        {failed ? (
          <div role="status" className="grid h-full place-items-center p-6 text-sm text-muted-foreground">{t("project.browserUnsupportedFile")}</div>
        ) : (
          <ZoomableImage view={view} alt={alt} src={src} onError={() => setFailed(true)} />
        )}
      </div>
    </div>
  );
}
