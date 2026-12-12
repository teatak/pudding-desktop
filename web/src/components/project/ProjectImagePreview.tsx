import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type ComponentProps, type ReactNode } from "react";
import { AppTooltip } from "@/components/AppTooltip";
import { Download, Maximize2, Minimize2, Minus, MoveHorizontal, Plus } from "@/components/icons";
import { ShellActionButton } from "@/components/ShellActionButton";
import { useI18n } from "@/i18n";
import { fileNameFromPath } from "@/lib/fileLanguage";
import { downloadImageWithToast } from "@/lib/imageDownload";
import { ProjectFileToolbar } from "./ProjectFileToolbar";

const imageInset = 24;
const minScale = 0.01;
const maxScale = 8;

function ImageAction({ label, ...props }: ComponentProps<typeof ShellActionButton> & { label: string }) {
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
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const imageRef = useRef<HTMLImageElement | null>(null);
  const anchorRef = useRef<{ clientX: number; clientY: number; imageX: number; imageY: number } | null>(null);
  const dragRef = useRef<{ pointerID: number; x: number; y: number } | null>(null);
  const [viewportSize, setViewportSize] = useState({ height: 0, width: 0 });
  const [imageSize, setImageSize] = useState({ height: 0, width: 0 });
  const [zoom, setZoom] = useState<"fit" | "width" | number>("fit");
  const layoutReady = Boolean(viewportSize.width && viewportSize.height && imageSize.width && imageSize.height);
  const availableWidth = viewportSize.width - 2 * imageInset;
  const availableHeight = viewportSize.height - 2 * imageInset;
  const widthScale = layoutReady ? availableWidth / imageSize.width : 1;
  const fitScale = layoutReady ? Math.min(1, widthScale, availableHeight / imageSize.height) : 1;
  const scale = clampImageScale(zoom === "fit" ? fitScale : zoom === "width" ? widthScale : zoom);
  const imageWidth = imageSize.width * scale;
  const imageHeight = imageSize.height * scale;
  const canPan = layoutReady && (imageWidth > availableWidth || imageHeight > availableHeight);

  function changeScale(factor: number, pointer?: WheelEvent) {
    const viewport = viewportRef.current;
    const image = imageRef.current;
    if (!viewport || !image || !layoutReady || clampImageScale(scale * factor) === scale) return;
    const bounds = viewport.getBoundingClientRect();
    const clientX = pointer?.clientX ?? bounds.left + viewport.clientWidth / 2;
    const clientY = pointer?.clientY ?? bounds.top + viewport.clientHeight / 2;
    const rect = image.getBoundingClientRect();
    anchorRef.current = { clientX, clientY, imageX: (clientX - rect.left) / scale, imageY: (clientY - rect.top) / scale };
    setZoom(current => clampImageScale((typeof current === "number" ? current : scale) * factor));
  }

  // The image can switch from centered to scrollable on either axis during a zoom.
  useLayoutEffect(() => {
    const anchor = anchorRef.current;
    const viewport = viewportRef.current;
    const image = imageRef.current;
    if (!anchor || !viewport || !image) return;
    anchorRef.current = null;
    const rect = image.getBoundingClientRect();
    viewport.scrollLeft += rect.left + anchor.imageX * scale - anchor.clientX;
    viewport.scrollTop += rect.top + anchor.imageY * scale - anchor.clientY;
  }, [scale]);

  const onWheel = useEffectEvent((event: WheelEvent) => {
    if ((!event.ctrlKey && !event.metaKey) || !event.deltaY) return;
    event.preventDefault();
    changeScale(event.deltaY < 0 ? 1.1 : 1 / 1.1, event);
  });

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
    viewport.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      viewport.removeEventListener("wheel", onWheel);
      observer.disconnect();
      if (resizeFrame) window.cancelAnimationFrame(resizeFrame);
    };
  }, [active, failed]);

  return (
    <div className="flex h-full min-h-0 flex-col bg-[var(--workspace-file-editor-background)]">
      <ProjectFileToolbar path={path} actions={!failed ? (
          <>
            {viewModeToggle}
            <ImageAction label={t("project.browserZoomOut")} disabled={scale <= minScale} onClick={() => changeScale(1 / 1.2)}>
              <Minus />
            </ImageAction>
            <span className="min-w-12 px-1.5 text-center text-xs tabular-nums">
              {layoutReady ? `${scale < 0.1 ? Math.round(scale * 1000) / 10 : Math.round(scale * 100)}%` : null}
            </span>
            <ImageAction label={t("project.browserZoomIn")} disabled={scale >= maxScale} onClick={() => changeScale(1.2)}>
              <Plus />
            </ImageAction>
            <ImageAction
              label={t("project.browserZoomFitWidth")}
              aria-pressed={zoom === "width"}
              onClick={() => setZoom(zoom === "width" ? "fit" : "width")}
            >
              <MoveHorizontal />
            </ImageAction>
            <ImageAction
              label={t(zoom === "fit" ? "project.browserZoomReset" : "project.browserZoomFit")}
              aria-pressed={zoom === "fit"}
              onClick={() => setZoom(zoom === "fit" ? 1 : "fit")}
            >
              {zoom === "fit" ? <Maximize2 /> : <Minimize2 />}
            </ImageAction>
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
          <div ref={viewportRef} className="h-full min-h-0 overflow-auto">
            <div
              className="flex min-h-full min-w-full items-center justify-center"
              style={{
                padding: imageInset,
                height: layoutReady ? imageHeight + 2 * imageInset : "100%",
                width: layoutReady ? imageWidth + 2 * imageInset : "100%",
              }}
            >
              <img
                ref={imageRef}
                alt={alt}
                className={`block shrink-0 select-none object-contain ${canPan ? "cursor-grab active:cursor-grabbing" : ""}`}
                draggable={false}
                src={src}
                style={layoutReady ? { height: imageHeight, width: imageWidth } : { maxHeight: "100%", maxWidth: "100%" }}
                onPointerDown={(event) => {
                  const viewport = viewportRef.current;
                  if (!viewport || !canPan || event.button !== 0 || event.pointerType === "touch") return;
                  event.currentTarget.setPointerCapture(event.pointerId);
                  dragRef.current = {
                    pointerID: event.pointerId,
                    x: event.clientX + viewport.scrollLeft,
                    y: event.clientY + viewport.scrollTop,
                  };
                }}
                onPointerMove={(event) => {
                  const viewport = viewportRef.current;
                  const drag = dragRef.current;
                  if (!viewport || !drag || drag.pointerID !== event.pointerId) return;
                  viewport.scrollLeft = drag.x - event.clientX;
                  viewport.scrollTop = drag.y - event.clientY;
                }}
                onLostPointerCapture={() => { dragRef.current = null; }}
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
  return Math.min(maxScale, Math.max(minScale, scale));
}
