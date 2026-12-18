import React, { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { useI18n } from "@/i18n";

type SteppedSliderProps = {
  options: string[];
  value: string;
  onChange: (value: string) => void;
  onPreviewChange?: (value: string) => void;
  className?: string;
  optionLabel?: (value: string) => string;
  showLabels?: boolean;
};

type EffortColorConfig = { bg: string; text: string; legendary?: boolean };

// Gray, green, blue, purple, gold. Use a warmer purple to separate it from blue;
// dark surfaces keep that hue vivid without making the fill fluorescent.
const COLOR_PALETTE: EffortColorConfig[] = [
  {
    bg: "bg-gradient-to-b from-zinc-400 to-zinc-500 dark:from-zinc-400/90 dark:to-zinc-500/90",
    text: "text-zinc-600 dark:text-zinc-300 font-semibold",
  },
  {
    bg: "bg-gradient-to-b from-emerald-400 to-emerald-500 dark:from-emerald-400/85 dark:to-emerald-500/90",
    text: "text-emerald-600 dark:text-emerald-400 font-semibold",
  },
  {
    bg: "bg-gradient-to-b from-sky-400 to-blue-500 dark:from-sky-400/85 dark:to-blue-500/90",
    text: "text-blue-600 dark:text-blue-400 font-semibold",
  },
  {
    bg: "bg-gradient-to-b from-purple-400 to-purple-500 dark:from-purple-400/90 dark:to-purple-500/95",
    text: "text-purple-600 dark:text-purple-400 font-semibold",
  },
  {
    bg: "bg-gradient-to-b from-amber-400 to-amber-500 dark:from-amber-300/90 dark:to-amber-400/90",
    text: "text-amber-600 dark:text-amber-300/90 font-semibold",
    legendary: true,
  },
];

// Off plus all five effort levels needs a sixth stop to distinguish medium and high.
const SIX_LEVEL_PALETTE: EffortColorConfig[] = [
  ...COLOR_PALETTE.slice(0, 2),
  {
    bg: "bg-gradient-to-b from-cyan-400 to-cyan-500 dark:from-cyan-400/85 dark:to-cyan-500/90",
    text: "text-cyan-700 dark:text-cyan-400 font-semibold",
  },
  ...COLOR_PALETTE.slice(2),
];

const THUMB_SIZE = 20;
const TRACK_PADDING = 2;
const DRAG_THRESHOLD_PX = 3;

function fillTransform(ratio: number) {
  return `translate3d(calc(${ratio - 1} * (100% - ${THUMB_SIZE}px)), 0, 0)`;
}

function thumbTransform(ratio: number) {
  return `translate3d(calc(${ratio} * (100% - ${THUMB_SIZE}px)), 0, 0)`;
}

export function getEffortColor(index: number, totalOptions: number): EffortColorConfig {
  if (totalOptions <= 1) {
    return COLOR_PALETTE[COLOR_PALETTE.length - 1]!;
  }
  const palette = totalOptions === 6 ? SIX_LEVEL_PALETTE : COLOR_PALETTE;
  const paletteIndex = Math.round((index / (totalOptions - 1)) * (palette.length - 1));
  const clamped = Math.max(0, Math.min(paletteIndex, palette.length - 1));
  return palette[clamped]!;
}

export function SteppedSlider({
  options,
  value,
  onChange,
  onPreviewChange,
  className,
  optionLabel,
  showLabels = true,
}: SteppedSliderProps) {
  const { t } = useI18n();
  const label = optionLabel || ((opt: string) => t(`provider.reasoningEffort.${opt}`));
  const trackRef = useRef<HTMLDivElement>(null);
  const fillRef = useRef<HTMLDivElement>(null);
  const thumbRef = useRef<HTMLDivElement>(null);

  const pointerDownRef = useRef(false);
  const pointerDownValueRef = useRef(value);
  const hasDraggedRef = useRef(false);
  const dragStartXRef = useRef(0);
  const grabOffsetRef = useRef(0);
  const metricsRef = useRef<{ innerLeft: number; innerWidth: number } | null>(null);
  const liveDragRatioRef = useRef<number | null>(null);

  const [isDragging, setIsDragging] = useState(false);
  const [activeOption, setActiveOption] = useState(value);
  const activeOptionRef = useRef(value);

  // 外部 value 变更时（非拖拽中）同步内部即时状态
  useEffect(() => {
    if (!pointerDownRef.current) {
      setActiveOption(value);
      activeOptionRef.current = value;
    }
  }, [value]);

  const totalSteps = Math.max(options.length - 1, 1);
  const currentIndex = options.indexOf(activeOption);
  const activeIndex = currentIndex >= 0 ? currentIndex : Math.max(options.indexOf(value), 0);

  const ratioAndOptionForX = (clientX: number): { ratio: number; option: string } => {
    const metrics = metricsRef.current;
    if (!metrics) {
      return { ratio: activeIndex / totalSteps, option: activeOptionRef.current };
    }
    const relativeX = Math.max(0, Math.min(clientX - grabOffsetRef.current - metrics.innerLeft, metrics.innerWidth));
    const ratio = relativeX / metrics.innerWidth;
    const nearestIndex = Math.round(ratio * totalSteps);
    const clampedIndex = Math.max(0, Math.min(nearestIndex, options.length - 1));
    return { ratio, option: options[clampedIndex] ?? activeOptionRef.current };
  };

  const applyTransformDirect = (ratio: number, disableTransition: boolean) => {
    const fill = fillRef.current;
    const thumb = thumbRef.current;
    if (fill) {
      fill.style.transition = disableTransition ? "none" : "";
      fill.style.transform = fillTransform(ratio);
    }
    if (thumb) {
      thumb.style.transition = disableTransition ? "none" : "";
      thumb.style.transform = thumbTransform(ratio);
    }
  };

  const handlePointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    e.preventDefault();
    const track = trackRef.current;
    if (!track) return;
    const rect = track.getBoundingClientRect();
    const innerLeft = rect.left + TRACK_PADDING + THUMB_SIZE / 2;
    const innerWidth = Math.max(rect.width - TRACK_PADDING * 2 - THUMB_SIZE, 1);
    metricsRef.current = { innerLeft, innerWidth };

    const currentThumbCenterX = innerLeft + (activeIndex / totalSteps) * innerWidth;
    const grabbedThumb = Math.abs(e.clientX - currentThumbCenterX) <= THUMB_SIZE * 0.7;
    grabOffsetRef.current = grabbedThumb ? e.clientX - currentThumbCenterX : 0;

    pointerDownRef.current = true;
    pointerDownValueRef.current = value;
    hasDraggedRef.current = false;
    dragStartXRef.current = e.clientX;
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);

    if (!grabbedThumb) {
      const { option: nextOption } = ratioAndOptionForX(e.clientX);
      if (nextOption !== activeOptionRef.current) {
        setActiveOption(nextOption);
        activeOptionRef.current = nextOption;
        onPreviewChange?.(nextOption);
      }
    }
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    if (!pointerDownRef.current) return;
    if (!hasDraggedRef.current) {
      if (Math.abs(e.clientX - dragStartXRef.current) < DRAG_THRESHOLD_PX) return;
      hasDraggedRef.current = true;
      setIsDragging(true);
    }
    const { ratio, option: nextOption } = ratioAndOptionForX(e.clientX);
    liveDragRatioRef.current = ratio;
    applyTransformDirect(ratio, true);
    if (nextOption !== activeOptionRef.current) {
      setActiveOption(nextOption);
      activeOptionRef.current = nextOption;
      onPreviewChange?.(nextOption);
    }
  };

  const handlePointerUp = (e: React.PointerEvent) => {
    if (!pointerDownRef.current) return;
    pointerDownRef.current = false;
    const wasDragging = hasDraggedRef.current;
    hasDraggedRef.current = false;
    liveDragRatioRef.current = null;
    metricsRef.current = null;
    if (wasDragging) {
      setIsDragging(false);
    }
    (e.currentTarget as HTMLElement).releasePointerCapture?.(e.pointerId);

    const finalOption = activeOptionRef.current;
    const finalIndex = Math.max(options.indexOf(finalOption), 0);
    applyTransformDirect(finalIndex / totalSteps, false);

    if (options.includes(finalOption) && finalOption !== pointerDownValueRef.current) {
      onChange(finalOption);
    }
  };

  const handleSelect = (opt: string) => {
    liveDragRatioRef.current = null;
    setActiveOption(opt);
    activeOptionRef.current = opt;
    onPreviewChange?.(opt);
    if (opt !== value) {
      onChange(opt);
    }
  };

  const [enableTransition, setEnableTransition] = useState(false);

  useEffect(() => {
    // 挂载初次渲染完成后再开启过渡动画，避免从目录切回滑块时因容器尺寸更新产生动画
    const frame = requestAnimationFrame(() => {
      setEnableTransition(true);
    });
    return () => cancelAnimationFrame(frame);
  }, []);

  const snappedRatio = activeIndex / totalSteps;
  const renderRatio = liveDragRatioRef.current ?? snappedRatio;
  const animClass = enableTransition && !isDragging
    ? "transition-transform duration-150 ease-out"
    : "";
  const currentEffortColor = getEffortColor(activeIndex, options.length);

  return (
    <div className={cn("pudding-effort-slider w-full select-none pt-1 pb-0.5", className)}>
      {/* 滑块轨道区域：拖拽中为 cursor-grabbing，否则为 cursor-default */}
      <div
        ref={trackRef}
        className={cn(
          "pudding-effort-track relative flex h-6 w-full items-center rounded-full bg-muted/80 p-0.5 touch-none dark:bg-muted/50",
          isDragging ? "cursor-grabbing" : "cursor-default",
        )}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
      >
        {/* 激活区域的填充条：纯 transform 合成，避免每帧 width 布局重排 */}
        <div className="absolute inset-0.5 overflow-hidden rounded-full pointer-events-none">
          <div
            ref={fillRef}
            className={cn(
              "pudding-effort-fill relative h-full w-full overflow-hidden rounded-full pointer-events-none will-change-transform",
              currentEffortColor.bg,
              currentEffortColor.legendary && "pudding-effort-legendary-fill",
              animClass,
            )}
            style={{
              transform: fillTransform(renderRatio),
            }}
          />
        </div>

        {/* 内部相对定位容器 */}
        <div className="relative h-5 w-full pointer-events-none">
          {/* 各刻度圆点：鼠标点击统一由 track pointer 事件处理，这里仅保留 hover 与键盘触发 */}
          {options.map((opt, idx) => {
            const r = idx / totalSteps;
            const isFilled = r <= snappedRatio + 0.001;
            return (
              <button
                key={opt}
                type="button"
                aria-label={label(opt)}
                aria-pressed={showLabels ? undefined : idx === activeIndex}
                className="group/dot pointer-events-auto absolute top-0 bottom-0 flex w-5 -translate-x-1/2 cursor-default items-center justify-center rounded-full outline-none focus-visible:z-10 focus-visible:ring-2 focus-visible:ring-ring"
                style={{
                  left: `calc(${r} * (100% - ${THUMB_SIZE}px) + ${THUMB_SIZE / 2}px)`,
                }}
                onClick={(e) => {
                  if (e.detail === 0) {
                    handleSelect(opt);
                  }
                }}
              >
                <span
                  className={cn(
                    "size-1 rounded-full transition-transform duration-150 ease-out group-hover/dot:scale-150",
                    isFilled ? "bg-white/85" : "bg-muted-foreground/30",
                  )}
                />
              </button>
            );
          })}

          {/* 实体滑动圆钮 (Thumb)：全宽容器内通过 translate3d 位移，0 重排 */}
          <div
            ref={thumbRef}
            className={cn(
              "pointer-events-none absolute inset-0 will-change-transform",
              animClass,
            )}
            style={{
              transform: thumbTransform(renderRatio),
            }}
          >
            <div
              className={cn(
                "pudding-effort-thumb pointer-events-auto size-5 rounded-full bg-gradient-to-b from-white to-zinc-50 dark:from-zinc-200 dark:to-zinc-300 shadow-[0_1px_3px_rgba(0,0,0,0.16),0_0.5px_1px_rgba(0,0,0,0.08)] ring-1 ring-black/10 transition-transform",
                isDragging ? "cursor-grabbing scale-95" : "cursor-grab hover:scale-105 active:scale-95",
              )}
            />
          </div>
        </div>
      </div>

      {showLabels ? (
        /* 下方的刻度标签文字：首尾与轨道左右边缘对齐避免长文案贴边溢出，中间刻度与圆点中心对齐 */
        <div className="relative mt-1.5 h-4 w-full">
          {options.map((opt, idx) => {
            const r = idx / totalSteps;
            const isActive = idx === activeIndex;
            const isFirst = idx === 0 && options.length > 1;
            const isLast = idx === options.length - 1 && options.length > 1;
            return (
              <button
                key={opt}
                type="button"
                aria-pressed={isActive}
                className={cn(
                  "absolute cursor-default text-[11px] leading-4 whitespace-nowrap transition-colors",
                  !isFirst && !isLast && "-translate-x-1/2",
                  isActive
                    ? currentEffortColor.text
                    : "text-muted-foreground/65 hover:text-foreground",
                )}
                style={
                  isFirst
                    ? { left: "2px" }
                    : isLast
                      ? { right: "2px" }
                      : { left: `calc(${r} * (100% - ${THUMB_SIZE}px) + ${THUMB_SIZE / 2}px)` }
                }
                onClick={() => handleSelect(opt)}
              >
                {label(opt)}
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
