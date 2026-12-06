import { useEffect, useRef, useState, type CSSProperties } from "react";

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

/** 22 颗分景深雪花：8 颗慢速微糊远景雪点 + 9 颗中景雪点 + 5 颗近景六角雪晶 */
const WINTER_FLAKES: readonly FlakeSpec[] = [
  // 远景（慢、淡、微糊）
  { x: "5%", size: 2.3, dur: 14.8, delay: -2.1, sway: 2, drift: 4, op: 0.3, y: 20, blur: 0.85 },
  { x: "18%", size: 2.2, dur: 15.4, delay: -9.2, sway: -2, drift: -5, op: 0.28, y: 48, blur: 0.9 },
  { x: "33%", size: 2.6, dur: 13.8, delay: -5.4, sway: 3, drift: 5, op: 0.34, y: 26, blur: 0.75 },
  { x: "46%", size: 2.1, dur: 15.2, delay: -11.6, sway: -2, drift: -4, op: 0.28, y: 58, blur: 0.9 },
  { x: "59%", size: 2.5, dur: 14.2, delay: -3.7, sway: 2, drift: 5, op: 0.34, y: 18, blur: 0.8 },
  { x: "71%", size: 2.3, dur: 14.9, delay: -8.3, sway: -3, drift: -4, op: 0.3, y: 42, blur: 0.85 },
  { x: "83%", size: 2.6, dur: 13.6, delay: -1.3, sway: 2, drift: 4, op: 0.36, y: 30, blur: 0.7 },
  { x: "94%", size: 2.2, dur: 15.0, delay: -6.9, sway: -2, drift: -5, op: 0.3, y: 54, blur: 0.85 },

  // 中景（清晰柔点）
  { x: "8%", size: 3.3, dur: 10.8, delay: -6.2, sway: -4, drift: -6, op: 0.62, y: 56 },
  { x: "21%", size: 3.6, dur: 10.1, delay: -1.8, sway: 4, drift: 6, op: 0.68, y: 34 },
  { x: "37%", size: 3.1, dur: 11.4, delay: -8.5, sway: -3, drift: -6, op: 0.58, y: 66 },
  { x: "49%", size: 3.8, dur: 9.8, delay: -4.1, sway: 4, drift: 7, op: 0.7, y: 40 },
  { x: "62%", size: 3.2, dur: 11.0, delay: -9.9, sway: -4, drift: -5, op: 0.6, y: 62 },
  { x: "75%", size: 3.7, dur: 10.0, delay: -2.6, sway: 4, drift: 6, op: 0.68, y: 28 },
  { x: "86%", size: 3.1, dur: 11.2, delay: -7.4, sway: -3, drift: -6, op: 0.58, y: 64 },
  { x: "14%", size: 3.5, dur: 10.4, delay: -10.3, sway: 3, drift: 5, op: 0.64, y: 70 },
  { x: "91%", size: 3.4, dur: 10.6, delay: -4.8, sway: -4, drift: -6, op: 0.62, y: 46 },

  // 近景（均匀分布的六角雪晶）
  { x: "11%", size: 8.6, dur: 9.4, delay: -7.8, sway: 5, drift: 8, op: 0.76, y: 44, crystal: true, spin: 120 },
  { x: "29%", size: 9.6, dur: 8.7, delay: -2.9, sway: -5, drift: -8, op: 0.82, y: 60, crystal: true, spin: -135 },
  { x: "52%", size: 10.0, dur: 8.4, delay: -6.4, sway: 5, drift: 9, op: 0.82, y: 36, crystal: true, spin: 140 },
  { x: "70%", size: 9.0, dur: 9.1, delay: -0.9, sway: -5, drift: -7, op: 0.78, y: 58, crystal: true, spin: -125 },
  { x: "88%", size: 8.2, dur: 9.7, delay: -5.1, sway: 4, drift: 7, op: 0.72, y: 32, crystal: true, spin: 115 },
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
        {/* 向右平展、贴合顶边的松枝主茎与错落松针 */}
        <path d="M24 13.8 Q 40 10.6 58.5 13.0" stroke="var(--xmas-sprig-pine-deep)" strokeWidth="1.35" />
        <path d="M31 12.2 L 35.5 7.0 M36 11.7 L 41.5 6.6 M41.5 11.6 L 47.2 7.2 M47.2 11.8 L 52.8 8.4 M52.5 12.3 L 57.4 9.8" />
        <path d="M32.5 12.6 L 37.8 16.4 M38.5 12.3 L 44.2 16.0 M44.8 12.4 L 50.2 15.8 M50.8 12.7 L 55.6 15.6" />

        {/* 向左下方顺着圆角收短的短松枝，不压框内图标 */}
        <path d="M20.5 14.4 Q 12.6 15.6 8.2 21.0" stroke="var(--xmas-sprig-pine-deep)" strokeWidth="1.3" />
        <path d="M16.5 15.4 L 11.6 12.6 M12.8 17.2 L 7.6 15.6 M10.2 19.2 L 5.8 18.6" />
        <path d="M16.0 16.2 L 14.8 20.6 M12.4 18.2 L 11.4 22.4 M9.8 19.8 L 9.2 23.0" />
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
      <circle cx="42.2" cy="7.6" r="0.95" fill="var(--xmas-sprig-snow)" />
      <circle cx="53.6" cy="9.6" r="0.8" fill="var(--xmas-sprig-snow)" />
      <circle cx="11.8" cy="14.2" r="0.85" fill="var(--xmas-sprig-snow)" />
    </svg>
  );
}

function isSnowAnimationPaused(): boolean {
  if (typeof document === "undefined") {
    return false;
  }
  return document.visibilityState === "hidden" || !document.hasFocus();
}

/** 冬青枝正下方贴合输入框顶边的细微积雪弧 */
function ComposerCornerSnowcap() {
  return (
    <svg className="xmas-snowcap-svg" viewBox="0 0 48 6" fill="none" aria-hidden="true">
      <path
        d="M2 5.2 C 9 4.8, 14 1.6, 23 1.9 C 31 2.2, 38 4.4, 46 5.2 Z"
        fill="var(--xmas-snowcap-fill)"
      />
    </svg>
  );
}

export function ComposerChristmasDecor({ active }: { active: boolean }) {
  const { t } = useI18n();
  const setEnabled = useSeasonalDecorStore((state) => state.setEnabled);
  const sprigRef = useRef<HTMLDivElement | null>(null);
  const [snowPaused, setSnowPaused] = useState(isSnowAnimationPaused);
  const [sendBurst, setSendBurst] = useState(0);
  const [bursting, setBursting] = useState(false);

  useEffect(() => {
    if (!active) {
      return;
    }
    const syncPaused = () => setSnowPaused(isSnowAnimationPaused());
    syncPaused();
    document.addEventListener("visibilitychange", syncPaused);
    window.addEventListener("blur", syncPaused);
    window.addEventListener("focus", syncPaused);
    return () => {
      document.removeEventListener("visibilitychange", syncPaused);
      window.removeEventListener("blur", syncPaused);
      window.removeEventListener("focus", syncPaused);
    };
  }, [active]);

  useEffect(() => {
    if (!active) {
      return;
    }
    const shell = sprigRef.current?.closest(".pudding-composer-shell");
    const form = sprigRef.current?.closest("form");
    let burstTimer = 0;
    const triggerBurst = () => {
      window.clearTimeout(burstTimer);
      setSendBurst((count) => count + 1);
      setBursting(true);
      burstTimer = window.setTimeout(() => setBursting(false), 950);
    };
    const handleClick = (event: Event) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest('button[type="submit"]')) {
        triggerBurst();
      }
    };

    form?.addEventListener("submit", triggerBurst, true);
    shell?.addEventListener("click", handleClick, true);
    return () => {
      window.clearTimeout(burstTimer);
      form?.removeEventListener("submit", triggerBurst, true);
      shell?.removeEventListener("click", handleClick, true);
    };
  }, [active]);

  if (!active) {
    return null;
  }

  return (
    <>
      <div
        className="pudding-composer-christmas-layer pudding-composer-christmas-snow"
        data-composer-christmas="snow"
        data-paused={snowPaused ? "true" : undefined}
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
        className="pudding-composer-christmas-layer pudding-composer-christmas-snowcap"
        data-composer-christmas="snowcap"
        aria-hidden="true"
      >
        <ComposerCornerSnowcap />
      </div>

      <div
        ref={sprigRef}
        key={sendBurst}
        className="pudding-composer-christmas-layer pudding-composer-christmas-sprig"
        data-composer-christmas="sprig"
        data-burst={bursting ? "true" : undefined}
        aria-hidden="true"
      >
        <ComposerCornerSprig />
        <span className="xmas-sprig-speck xmas-sprig-speck-1" />
        <span className="xmas-sprig-speck xmas-sprig-speck-2" />
        <span className="xmas-sprig-speck xmas-sprig-speck-3" />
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
