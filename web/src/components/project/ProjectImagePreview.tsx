import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AppTooltip } from "@/components/AppTooltip";
import { Download, Maximize2, Minimize2, Minus, Plus } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/i18n";
import { fileNameFromPath } from "@/lib/fileLanguage";
import { downloadImageWithToast } from "@/lib/imageDownload";
import { ProjectFileToolbar } from "./ProjectFileToolbar";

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
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const [viewportSize, setViewportSize] = useState({ height: 0, width: 0 });
  const [imageSize, setImageSize] = useState({ height: 0, width: 0 });
  const [zoomMode, setZoomMode] = useState<"fit" | "custom">("fit");
  const [customScale, setCustomScale] = useState(1);

  useLayoutEffect(() => {
    if (!active) return;
    const viewport = viewportRef.current;
    if (!viewport) return;
    let resizeFrame = 0;
    const updateSize = () => {
      resizeFrame = 0;
      const height = viewport.clientHeight;
      const width = viewport.clientWidth;
      setViewportSize((current) =>
        current.height === height && current.width === width ? current : { height, width },
      );
    };
    const scheduleSizeUpdate = () => {
      if (resizeFrame) return;
      resizeFrame = window.requestAnimationFrame(updateSize);
    };
    updateSize();
    const observer = new ResizeObserver(scheduleSizeUpdate);
    observer.observe(viewport);
    return () => {
      observer.disconnect();
      if (resizeFrame) window.cancelAnimationFrame(resizeFrame);
    };
  }, [active]);

  const fitScale = useMemo(() => {
    if (!viewportSize.width || !viewportSize.height || !imageSize.width || !imageSize.height) return 1;
    return Math.max(
      0.01,
      Math.min(
        1,
        (viewportSize.width - 48) / imageSize.width,
        (viewportSize.height - 48) / imageSize.height,
      ),
    );
  }, [imageSize.height, imageSize.width, viewportSize.height, viewportSize.width]);
  const layoutReady = Boolean(viewportSize.width && viewportSize.height && imageSize.width && imageSize.height);
  const scale = zoomMode === "fit" ? fitScale : customScale;
  const imageWidth = imageSize.width * scale;
  const imageHeight = imageSize.height * scale;

  const changeScale = (factor: number) => {
    setCustomScale(clampImageScale(scale * factor));
    setZoomMode("custom");
  };

  return (
    <div className="flex h-full min-h-0 flex-col bg-[var(--workspace-file-editor-background)]">
      <ProjectFileToolbar path={path} actions={!failed ? (
          <>
            {viewModeToggle}
            <AppTooltip content={t("project.browserZoomOut")}><Button
              aria-label={t("project.browserZoomOut")}
              disabled={scale <= 0.1}
              size="icon-sm"
              type="button"
              variant="ghost"
              onClick={() => changeScale(1 / 1.2)}
            >
              <Minus />
            </Button></AppTooltip>
            <span className="min-w-12 px-1.5 text-center text-xs tabular-nums">
              {layoutReady ? `${Math.round(scale * 100)}%` : null}
            </span>
            <AppTooltip content={t("project.browserZoomIn")}><Button
              aria-label={t("project.browserZoomIn")}
              disabled={scale >= 8}
              size="icon-sm"
              type="button"
              variant="ghost"
              onClick={() => changeScale(1.2)}
            >
              <Plus />
            </Button></AppTooltip>
            <AppTooltip content={t(zoomMode === "fit" ? "project.browserZoomReset" : "project.browserZoomFit")}><Button
              aria-label={t(zoomMode === "fit" ? "project.browserZoomReset" : "project.browserZoomFit")}
              aria-pressed={zoomMode === "fit"}
              size="icon-sm"
              type="button"
              variant="ghost"
              onClick={() => {
                if (zoomMode === "fit") {
                  setCustomScale(1);
                  setZoomMode("custom");
                  return;
                }
                setZoomMode("fit");
              }}
            >
              {zoomMode === "fit" ? <Maximize2 /> : <Minimize2 />}
            </Button></AppTooltip>
            <AppTooltip content={t("imageLightbox.download")}><Button
              aria-label={t("imageLightbox.download")}
              disabled={downloading}
              size="icon-sm"
              type="button"
              variant="ghost"
              onClick={() => {
                setDownloading(true);
                void downloadImageWithToast({ url: src, name: fileNameFromPath(alt) }, t).finally(() => setDownloading(false));
              }}
            >
              <Download />
            </Button></AppTooltip>
          </>
        ) : null} />
      <div className="relative min-h-0 flex-1 overflow-hidden">
        {failed ? (
          <div role="status" className="grid h-full place-items-center p-6 text-sm text-muted-foreground">{t("project.browserUnsupportedFile")}</div>
        ) : (
          <div
            ref={viewportRef}
            className="h-full min-h-0 overflow-auto"
            onWheel={(event) => {
              if (!event.ctrlKey && !event.metaKey) return;
              event.preventDefault();
              changeScale(event.deltaY < 0 ? 1.1 : 1 / 1.1);
            }}
          >
            <div
              className="flex min-h-full min-w-full items-center justify-center p-6"
              style={{
                height: layoutReady ? Math.max(viewportSize.height, imageHeight + 48) : "100%",
                width: layoutReady ? Math.max(viewportSize.width, imageWidth + 48) : "100%",
              }}
            >
              <img
                alt={alt}
                className="block shrink-0 object-contain"
                draggable={false}
                src={src}
                style={layoutReady ? { height: imageHeight, width: imageWidth } : { maxHeight: "100%", maxWidth: "100%" }}
                onError={() => setFailed(true)}
                onLoad={(event) => {
                  setImageSize({
                    height: event.currentTarget.naturalHeight,
                    width: event.currentTarget.naturalWidth,
                  });
                }}
              />
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function clampImageScale(scale: number) {
  return Math.min(8, Math.max(0.1, scale));
}
