import { useEffectEvent, useLayoutEffect, useRef, useState, type ComponentProps, type ComponentType, type PointerEvent } from "react";
import { Maximize2, Minimize2, Minus, MoveHorizontal, Plus } from "@/components/icons";
import { useI18n } from "@/i18n";
import { cn } from "@/lib/utils";

const minScale = 0.01;
const maxScale = 8;

export type ImageActionProps = ComponentProps<"button"> & { label: string };

export function useImageZoom(active: boolean, inset = 0) {
  const [viewport, setViewport] = useState<HTMLDivElement | null>(null);
  const imageRef = useRef<HTMLImageElement | null>(null);
  const anchorRef = useRef<{ clientX: number; clientY: number; imageX: number; imageY: number } | null>(null);
  const dragRef = useRef<{ pointerID: number; x: number; y: number } | null>(null);
  const [viewportSize, setViewportSize] = useState({ height: 0, width: 0 });
  const [imageSize, setImageSize] = useState({ height: 0, width: 0 });
  const [zoom, setZoom] = useState<"fit" | "width" | number>("fit");
  const layoutReady = Boolean(viewportSize.width && viewportSize.height && imageSize.width && imageSize.height);
  const availableWidth = viewportSize.width - 2 * inset;
  const availableHeight = viewportSize.height - 2 * inset;
  const widthScale = layoutReady ? availableWidth / imageSize.width : 1;
  const fitScale = layoutReady ? Math.min(1, widthScale, availableHeight / imageSize.height) : 1;
  const scale = clampImageScale(zoom === "fit" ? fitScale : zoom === "width" ? widthScale : zoom);
  const imageWidth = imageSize.width * scale;
  const imageHeight = imageSize.height * scale;
  const canPan = layoutReady && (imageWidth > availableWidth || imageHeight > availableHeight);

  function readSize(image: HTMLImageElement) {
    setImageSize({ height: image.naturalHeight, width: image.naturalWidth });
  }

  // Gallery slides stay mounted, so the next image may already have loaded.
  useLayoutEffect(() => {
    if (!viewport || !imageRef.current) return;
    readSize(imageRef.current);
    setZoom("fit");
    dragRef.current = null;
  }, [viewport]);

  function changeScale(factor: number, pointer?: { clientX: number; clientY: number }) {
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
    const image = imageRef.current;
    if (!anchor || !viewport || !image) return;
    anchorRef.current = null;
    const rect = image.getBoundingClientRect();
    viewport.scrollLeft += rect.left + anchor.imageX * scale - anchor.clientX;
    viewport.scrollTop += rect.top + anchor.imageY * scale - anchor.clientY;
  }, [scale, viewport]);

  const onWheel = useEffectEvent((event: WheelEvent) => {
    if ((!event.ctrlKey && !event.metaKey) || !event.deltaY) return;
    event.preventDefault();
    changeScale(event.deltaY < 0 ? 1.1 : 1 / 1.1, event);
  });

  useLayoutEffect(() => {
    if (!active || !viewport) return;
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
  }, [active, viewport]);

  return {
    setViewport, imageRef, readSize, inset, layoutReady, canPan, imageWidth, imageHeight,
    scale, zoom, setZoom, changeScale,
    onPointerDown(event: PointerEvent<HTMLImageElement>) {
      if (!viewport || !canPan || event.button !== 0 || event.pointerType === "touch") return;
      event.currentTarget.setPointerCapture(event.pointerId);
      dragRef.current = {
        pointerID: event.pointerId,
        x: event.clientX + viewport.scrollLeft,
        y: event.clientY + viewport.scrollTop,
      };
    },
    onPointerMove(event: PointerEvent<HTMLImageElement>) {
      const drag = dragRef.current;
      if (!viewport || !drag || drag.pointerID !== event.pointerId) return;
      viewport.scrollLeft = drag.x - event.clientX;
      viewport.scrollTop = drag.y - event.clientY;
    },
    onLostPointerCapture() { dragRef.current = null; },
  };
}

type ImageZoom = ReturnType<typeof useImageZoom>;

export function ImageZoomControls({ view, Action }: { view: ImageZoom; Action: ComponentType<ImageActionProps> }) {
  const { t } = useI18n();
  const { scale, layoutReady, changeScale, zoom, setZoom } = view;
  return (
    <>
      <Action label={t("project.browserZoomOut")} disabled={scale <= minScale} onClick={() => changeScale(1 / 1.2)}>
        <Minus />
      </Action>
      <span className="min-w-12 px-1.5 text-center text-xs tabular-nums">
        {layoutReady ? `${scale < 0.1 ? Math.round(scale * 1000) / 10 : Math.round(scale * 100)}%` : null}
      </span>
      <Action label={t("project.browserZoomIn")} disabled={scale >= maxScale} onClick={() => changeScale(1.2)}>
        <Plus />
      </Action>
      <Action
        label={t("project.browserZoomFitWidth")}
        aria-pressed={zoom === "width"}
        onClick={() => setZoom(zoom === "width" ? "fit" : "width")}
      >
        <MoveHorizontal />
      </Action>
      <Action
        label={t(zoom === "fit" ? "project.browserZoomReset" : "project.browserZoomFit")}
        aria-pressed={zoom === "fit"}
        onClick={() => {
          if (zoom !== "fit") setZoom("fit");
          else if (scale === 1) setZoom(1);
          else changeScale(1 / scale);
        }}
      >
        {zoom === "fit" ? <Maximize2 /> : <Minimize2 />}
      </Action>
    </>
  );
}

export function ZoomableImage({ view, src, alt, onError }: {
  view?: ImageZoom;
  src: string;
  alt: string;
  onError?: () => void;
}) {
  const inset = view?.inset ?? 0;
  return (
    <div ref={view?.setViewport} className={cn("h-full min-h-0 w-full overflow-auto", view?.canPan && "overscroll-contain")}>
      <div
        className="flex min-h-full min-w-full items-center justify-center"
        style={{
          padding: inset,
          height: view?.layoutReady ? view.imageHeight + 2 * inset : "100%",
          width: view?.layoutReady ? view.imageWidth + 2 * inset : "100%",
        }}
      >
        <img
          ref={view?.imageRef}
          alt={alt}
          className={cn("block shrink-0 object-contain select-none", view?.canPan && "cursor-grab active:cursor-grabbing")}
          draggable={false}
          src={src}
          style={view?.layoutReady ? { height: view.imageHeight, width: view.imageWidth } : { maxHeight: "100%", maxWidth: "100%" }}
          onPointerDown={view?.onPointerDown}
          onPointerMove={view?.onPointerMove}
          onLostPointerCapture={view?.onLostPointerCapture}
          onDoubleClick={(event) => {
            if (!view) return;
            if (view.zoom === "fit") view.changeScale(view.scale < 1 ? 1 / view.scale : 2, event);
            else view.setZoom("fit");
          }}
          onError={onError}
          onLoad={(event) => view?.readSize(event.currentTarget)}
        />
      </div>
    </div>
  );
}

function clampImageScale(scale: number) {
  return Math.min(maxScale, Math.max(minScale, scale));
}
