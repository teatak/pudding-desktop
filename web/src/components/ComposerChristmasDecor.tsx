import { useEffect, useState, type CSSProperties } from "react";

import { X } from "@/components/icons";
import { useI18n } from "@/i18n";
import { isChristmasComposerActive } from "@/lib/assistantSeasonal";
import { useSeasonalDecorStore } from "@/state/seasonalDecorStore";

type FlakeSpec = {
  x: string;
  size: number;
  dur: number;
  delay: number;
  sway: number;
  drift: number;
  op: number;
  y: number;
  blur?: number;
  crystal?: boolean;
  spin?: number;
};

/** 36 颗错落雪花：28 颗 2.4–4.6px 柔边雪点搭配 8 颗 7.8–10.4px 纤细六角雪晶 */
const WINTER_FLAKES: readonly FlakeSpec[] = [
  { x: "3%", size: 2.5, dur: 11.8, delay: -1.4, sway: 3, drift: 6, op: 0.48, y: 22, blur: 0.55 },
  { x: "6%", size: 3.7, dur: 9.6, delay: -5.8, sway: -4, drift: -6, op: 0.76, y: 64 },
  { x: "9%", size: 8.4, dur: 11.4, delay: -9.1, sway: 5, drift: 8, op: 0.66, y: 38, crystal: true, spin: 120 },
  { x: "12%", size: 4.1, dur: 8.9, delay: -2.7, sway: -4, drift: -7, op: 0.82, y: 78 },
  { x: "15%", size: 2.4, dur: 12.6, delay: -7.3, sway: 3, drift: 8, op: 0.44, y: 18, blur: 0.65 },
  { x: "18%", size: 3.4, dur: 10.3, delay: -4.2, sway: -5, drift: -5, op: 0.72, y: 52 },
  { x: "21%", size: 9.6, dur: 9.2, delay: -10.4, sway: 5, drift: 9, op: 0.74, y: 68, crystal: true, spin: -135 },
  { x: "24%", size: 2.7, dur: 12.1, delay: -0.9, sway: -3, drift: -6, op: 0.52, y: 28, blur: 0.5 },
  { x: "27%", size: 3.6, dur: 9.9, delay: -6.5, sway: 5, drift: 7, op: 0.74, y: 84 },
  { x: "30%", size: 3.1, dur: 10.9, delay: -3.1, sway: -4, drift: -8, op: 0.64, y: 44 },
  { x: "33%", size: 4.2, dur: 8.8, delay: -8.6, sway: 4, drift: 8, op: 0.82, y: 60 },
  { x: "36%", size: 8.0, dur: 11.8, delay: -1.9, sway: -4, drift: -6, op: 0.62, y: 20, crystal: true, spin: 110 },
  { x: "39%", size: 3.8, dur: 9.7, delay: -5.2, sway: 4, drift: 6, op: 0.76, y: 74 },
  { x: "42%", size: 3.2, dur: 10.6, delay: -11.0, sway: -4, drift: -7, op: 0.68, y: 34 },
  { x: "45%", size: 2.7, dur: 11.9, delay: -7.9, sway: 3, drift: 5, op: 0.52, y: 56, blur: 0.5 },
  { x: "48%", size: 10.4, dur: 9.0, delay: -2.3, sway: -6, drift: -9, op: 0.76, y: 86, crystal: true, spin: -145 },
  { x: "51%", size: 3.4, dur: 10.1, delay: -6.1, sway: 4, drift: 7, op: 0.72, y: 42 },
  { x: "54%", size: 2.4, dur: 12.8, delay: -9.7, sway: -3, drift: -6, op: 0.44, y: 26, blur: 0.65 },
  { x: "57%", size: 3.9, dur: 9.3, delay: -0.6, sway: 5, drift: 8, op: 0.78, y: 66 },
  { x: "60%", size: 8.8, dur: 10.8, delay: -4.8, sway: -5, drift: -7, op: 0.68, y: 48, crystal: true, spin: 130 },
  { x: "63%", size: 4.3, dur: 8.7, delay: -8.2, sway: 4, drift: 9, op: 0.82, y: 80 },
  { x: "66%", size: 2.9, dur: 11.5, delay: -3.6, sway: -3, drift: -5, op: 0.56, y: 30, blur: 0.45 },
  { x: "69%", size: 3.6, dur: 9.8, delay: -10.8, sway: 4, drift: 6, op: 0.74, y: 70 },
  { x: "72%", size: 2.6, dur: 12.3, delay: -1.7, sway: -4, drift: -6, op: 0.48, y: 16, blur: 0.6 },
  { x: "75%", size: 9.4, dur: 9.4, delay: -5.5, sway: 5, drift: 8, op: 0.72, y: 58, crystal: true, spin: -125 },
  { x: "78%", size: 3.0, dur: 11.0, delay: -9.3, sway: -3, drift: -7, op: 0.62, y: 40 },
  { x: "81%", size: 3.8, dur: 9.5, delay: -2.9, sway: 4, drift: 7, op: 0.76, y: 76 },
  { x: "84%", size: 2.7, dur: 12.0, delay: -7.1, sway: -4, drift: -5, op: 0.5, y: 24, blur: 0.55 },
  { x: "87%", size: 8.2, dur: 10.2, delay: -4.4, sway: 5, drift: 8, op: 0.68, y: 62, crystal: true, spin: 115 },
  { x: "90%", size: 3.2, dur: 10.5, delay: -11.4, sway: -3, drift: -6, op: 0.68, y: 46 },
  { x: "93%", size: 2.9, dur: 11.6, delay: -0.4, sway: 3, drift: 6, op: 0.56, y: 32, blur: 0.45 },
  { x: "96%", size: 3.5, dur: 9.9, delay: -6.8, sway: -4, drift: -7, op: 0.72, y: 72 },
  { x: "16%", size: 3.2, dur: 10.4, delay: -8.9, sway: 3, drift: 5, op: 0.66, y: 82 },
  { x: "38%", size: 4.6, dur: 9.2, delay: -11.7, sway: -3, drift: 6, op: 0.78, y: 50 },
  { x: "62%", size: 3.1, dur: 11.1, delay: -2.1, sway: 4, drift: -6, op: 0.62, y: 36 },
  { x: "82%", size: 7.8, dur: 10.6, delay: -9.8, sway: -4, drift: 7, op: 0.64, y: 88, crystal: true, spin: -110 },
];

export function useChristmasComposerActive(): boolean {
  const enabled = useSeasonalDecorStore((state) => state.enabled);
  const [inWindow, setInWindow] = useState(() => isChristmasComposerActive());

  useEffect(() => {
    let timer = 0;
    const scheduleNextDay = () => {
      window.clearTimeout(timer);
      const now = new Date();
      const nextDay = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
      timer = window.setTimeout(refresh, Math.max(1_000, nextDay.getTime() - now.getTime()));
    };
    const refresh = () => {
      setInWindow(isChristmasComposerActive(new Date()));
      scheduleNextDay();
    };

    scheduleNextDay();
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, []);

  return enabled && inWindow;
}

/** 搭在单层圆角输入框左上肩部的极简圣诞冬青松枝与红浆果小徽章 */
function ComposerCornerSprig() {
  return (
    <svg className="xmas-sprig-svg" viewBox="0 0 64 34" fill="none" aria-hidden="true">
      {/* 顺着左上圆弧与顶边舒展的松针枝 */}
      <g stroke="var(--xmas-sprig-pine)" strokeWidth="1.2" strokeLinecap="round">
        {/* 向右平展的松枝主茎与错落松针 */}
        <path d="M24 13.5 Q 40 9.6 58.5 12.2" stroke="var(--xmas-sprig-pine-deep)" strokeWidth="1.35" />
        <path d="M31 11.8 L 35.5 6.4 M36 11.2 L 41.5 6.0 M41.5 11.0 L 47.2 6.6 M47.2 11.2 L 52.8 7.6 M52.5 11.7 L 57.4 9.0" />
        <path d="M32.5 12.2 L 37.8 16.4 M38.5 11.8 L 44.2 16.0 M44.8 11.8 L 50.2 15.6 M50.8 12.1 L 55.6 15.2" />

        {/* 向左下方顺着圆角伏贴的短松枝 */}
        <path d="M20.5 14.4 Q 11.5 16.4 5.8 24.4" stroke="var(--xmas-sprig-pine-deep)" strokeWidth="1.3" />
        <path d="M16.5 15.8 L 11.2 12.8 M12.4 18.0 L 6.8 16.2 M9.4 20.6 L 4.4 20.0" />
        <path d="M15.8 16.6 L 14.6 22.0 M11.8 19.2 L 10.6 24.6 M8.6 22.0 L 8.2 26.8" />
      </g>

      {/* 两片极简冬青叶与淡叶脉 */}
      <path
        d="M23.5 12.5 C 25.5 7.2, 31.2 4.2, 37.2 4.8 C 35.2 7.2, 35.2 9.4, 37.0 10.8 C 32.0 11.2, 28.0 12.8, 23.5 12.5 Z"
        fill="var(--xmas-sprig-leaf)"
      />
      <path d="M25.2 11.5 Q 30.6 8.2 35.6 5.8" stroke="var(--xmas-sprig-vein)" strokeWidth="0.75" strokeLinecap="round" />

      <path
        d="M21.2 13.0 C 17.8 8.0, 12.4 6.4, 7.6 8.2 C 9.8 10.0, 10.4 11.8, 9.2 13.6 C 13.6 12.8, 17.6 13.4, 21.2 13.0 Z"
        fill="var(--xmas-sprig-pine-deep)"
      />
      <path d="M19.8 12.4 Q 14.8 10.2 9.2 8.9" stroke="var(--xmas-sprig-vein)" strokeWidth="0.75" strokeLinecap="round" />

      {/* 3 颗低饱和圣诞红浆果及微高光 */}
      <circle cx="25.6" cy="11.2" r="2.6" fill="var(--xmas-sprig-berry-deep)" />
      <circle cx="25.4" cy="10.9" r="2.2" fill="var(--xmas-sprig-berry)" />
      <circle cx="24.6" cy="10.1" r="0.65" fill="var(--xmas-sprig-highlight)" />

      <circle cx="20.8" cy="13.8" r="2.8" fill="var(--xmas-sprig-berry-deep)" />
      <circle cx="20.6" cy="13.5" r="2.4" fill="var(--xmas-sprig-berry)" />
      <circle cx="19.7" cy="12.6" r="0.7" fill="var(--xmas-sprig-highlight)" />

      <circle cx="25.8" cy="15.7" r="2.2" fill="var(--xmas-sprig-berry-deep)" />
      <circle cx="25.6" cy="15.5" r="1.85" fill="var(--xmas-sprig-berry)" />
      <circle cx="24.9" cy="14.8" r="0.55" fill="var(--xmas-sprig-highlight)" />

      {/* 极轻的霜雪微点呼应上方飘雪 */}
      <circle cx="42.2" cy="7.2" r="0.95" fill="var(--xmas-sprig-snow)" />
      <circle cx="53.6" cy="9.2" r="0.8" fill="var(--xmas-sprig-snow)" />
      <circle cx="11.4" cy="14.2" r="0.85" fill="var(--xmas-sprig-snow)" />
    </svg>
  );
}

export function ComposerChristmasDecor({ active }: { active: boolean }) {
  const { t } = useI18n();
  const setEnabled = useSeasonalDecorStore((state) => state.setEnabled);
  if (!active) {
    return null;
  }

  return (
    <>
      <div
        className="pudding-composer-christmas-layer pudding-composer-christmas-snow"
        data-composer-christmas="snow"
        aria-hidden="true"
      >
        {WINTER_FLAKES.map((flake, index) => {
          const style = {
            "--flake-x": flake.x,
            "--flake-size": `${flake.size}px`,
            "--flake-dur": `${flake.dur}s`,
            "--flake-delay": `${flake.delay}s`,
            "--flake-sway": `${flake.sway}px`,
            "--flake-sway-dur": `${(flake.dur * 0.54).toFixed(2)}s`,
            "--flake-drift": `${flake.drift}px`,
            "--flake-spin": `${flake.spin ?? 0}deg`,
            "--flake-opacity": String(flake.op),
            "--flake-static-y": `${flake.y}px`,
            "--flake-blur": `${flake.blur ?? 0}px`,
          } as CSSProperties;
          return (
            <span
              key={index}
              className={flake.crystal ? "xmas-flake xmas-flake-crystal" : "xmas-flake xmas-flake-dot"}
              style={style}
            >
              {flake.crystal ? (
                <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.05" strokeLinecap="round" strokeLinejoin="round">
                  {[0, 60, 120].map((deg) => (
                    <path
                      key={deg}
                      d="M8 1.4v13.2M6.4 3.2 8 4.8l1.6-1.6M6.4 12.8 8 11.2l1.6 1.6"
                      transform={deg ? `rotate(${deg} 8 8)` : undefined}
                    />
                  ))}
                </svg>
              ) : null}
            </span>
          );
        })}
      </div>

      <div
        className="pudding-composer-christmas-layer pudding-composer-christmas-sprig"
        data-composer-christmas="sprig"
        aria-hidden="true"
      >
        <ComposerCornerSprig />
      </div>

      <div className="pudding-composer-christmas-dismiss" data-composer-christmas="dismiss">
        <button
          type="button"
          data-christmas-dismiss=""
          className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-border/70 bg-background/92 px-2 py-0.5 text-[11px] leading-4 text-muted-foreground shadow-xs backdrop-blur-xs transition-colors hover:border-border hover:bg-background hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          onClick={() => setEnabled(false)}
        >
          <span>{t("composer.hideSeasonalDecor")}</span>
          <X className="size-3" aria-hidden="true" />
        </button>
      </div>
    </>
  );
}
