import { useEffect, useId, useState, type CSSProperties } from "react";

import { isChristmasComposerActive } from "@/lib/assistantSeasonal";

type FlakeSpec = {
  x: string;
  size: number;
  dur: number;
  delay: number;
  sway: number;
  drift: number;
  spin: number;
  op: number;
  y: number;
  type?: "crystal";
};

const CHRISTMAS_FLAKES: readonly FlakeSpec[] = [
  { x: "3%", size: 2.0, dur: 6.2, delay: -0.6, sway: 4, drift: 7, spin: 70, op: 0.58, y: 16 },
  { x: "6%", size: 2.6, dur: 7.1, delay: -3.4, sway: -5, drift: -6, spin: 90, op: 0.72, y: 34 },
  { x: "10%", type: "crystal", size: 6.8, dur: 8.4, delay: -5.1, sway: 5, drift: 10, spin: 180, op: 0.70, y: 24 },
  { x: "13%", size: 1.7, dur: 5.2, delay: -1.8, sway: -3, drift: -5, spin: 50, op: 0.48, y: 42 },
  { x: "16%", size: 2.4, dur: 6.8, delay: -4.6, sway: 4, drift: 8, spin: 80, op: 0.68, y: 18 },
  { x: "20%", size: 1.9, dur: 5.7, delay: -2.5, sway: -4, drift: -7, spin: 60, op: 0.54, y: 36 },
  { x: "23%", type: "crystal", size: 6.0, dur: 7.9, delay: -0.9, sway: 5, drift: -8, spin: -160, op: 0.64, y: 28 },
  { x: "26%", size: 2.7, dur: 7.3, delay: -6.1, sway: -4, drift: 9, spin: 100, op: 0.76, y: 14 },
  { x: "29%", size: 1.8, dur: 5.4, delay: -3.1, sway: 3, drift: -5, spin: 55, op: 0.50, y: 40 },
  { x: "33%", size: 2.3, dur: 6.5, delay: -5.5, sway: -5, drift: 7, spin: 85, op: 0.66, y: 22 },
  { x: "36%", type: "crystal", size: 7.2, dur: 8.8, delay: -2.2, sway: 6, drift: 11, spin: 200, op: 0.74, y: 32 },
  { x: "39%", size: 1.6, dur: 4.9, delay: -4.0, sway: -3, drift: -4, spin: 45, op: 0.46, y: 46 },
  { x: "42%", size: 2.5, dur: 7.0, delay: -1.1, sway: 4, drift: 8, spin: 95, op: 0.74, y: 19 },
  { x: "46%", size: 2.1, dur: 6.0, delay: -3.8, sway: -4, drift: -6, spin: 65, op: 0.60, y: 35 },
  { x: "49%", type: "crystal", size: 6.4, dur: 8.2, delay: -6.8, sway: 5, drift: -9, spin: -175, op: 0.68, y: 26 },
  { x: "52%", size: 2.8, dur: 7.5, delay: -2.7, sway: -5, drift: 9, spin: 110, op: 0.80, y: 15 },
  { x: "55%", size: 1.7, dur: 5.1, delay: -0.4, sway: 3, drift: -5, spin: 50, op: 0.48, y: 41 },
  { x: "59%", size: 2.2, dur: 6.4, delay: -4.9, sway: -4, drift: 7, spin: 75, op: 0.64, y: 23 },
  { x: "62%", type: "crystal", size: 5.8, dur: 7.7, delay: -1.6, sway: 4, drift: 8, spin: 165, op: 0.62, y: 33 },
  { x: "65%", size: 2.6, dur: 7.2, delay: -5.8, sway: -5, drift: -8, spin: 95, op: 0.74, y: 17 },
  { x: "69%", size: 1.9, dur: 5.6, delay: -3.3, sway: 4, drift: 6, spin: 60, op: 0.54, y: 39 },
  { x: "72%", type: "crystal", size: 7.4, dur: 9.0, delay: -7.4, sway: -6, drift: -10, spin: -195, op: 0.76, y: 25 },
  { x: "75%", size: 2.0, dur: 5.9, delay: -1.3, sway: 3, drift: 6, spin: 70, op: 0.58, y: 44 },
  { x: "79%", size: 2.5, dur: 6.9, delay: -4.2, sway: -4, drift: -7, spin: 85, op: 0.70, y: 20 },
  { x: "82%", type: "crystal", size: 6.2, dur: 8.1, delay: -6.3, sway: 5, drift: 9, spin: 170, op: 0.66, y: 31 },
  { x: "85%", size: 1.8, dur: 5.3, delay: -2.0, sway: -3, drift: -5, spin: 55, op: 0.50, y: 37 },
  { x: "88%", size: 2.4, dur: 6.7, delay: -5.0, sway: 4, drift: 7, spin: 80, op: 0.68, y: 16 },
  { x: "91%", type: "crystal", size: 5.6, dur: 7.6, delay: -0.7, sway: -4, drift: -7, spin: -155, op: 0.60, y: 29 },
  { x: "94%", size: 2.1, dur: 6.1, delay: -3.6, sway: 3, drift: 6, spin: 65, op: 0.60, y: 40 },
  { x: "97%", size: 1.7, dur: 5.0, delay: -1.5, sway: -3, drift: -4, spin: 45, op: 0.48, y: 22 },
];

export function useChristmasComposerActive(): boolean {
  const [active, setActive] = useState(() => isChristmasComposerActive());

  useEffect(() => {
    let timer = 0;
    const scheduleNextDay = () => {
      window.clearTimeout(timer);
      const now = new Date();
      const nextDay = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
      timer = window.setTimeout(refresh, Math.max(1_000, nextDay.getTime() - now.getTime()));
    };
    const refresh = () => {
      setActive(isChristmasComposerActive(new Date()));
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

  return active;
}

export function ComposerChristmasDecor({ active }: { active: boolean }) {
  const snowCapGradientID = useId();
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
        {CHRISTMAS_FLAKES.map((flake, index) => {
          const style = {
            "--flake-x": flake.x,
            "--flake-size": `${flake.size}px`,
            "--flake-dur": `${flake.dur}s`,
            "--flake-delay": `${flake.delay}s`,
            "--flake-sway": `${flake.sway}px`,
            "--flake-sway-dur": `${(flake.dur * 0.52).toFixed(2)}s`,
            "--flake-drift": `${flake.drift}px`,
            "--flake-spin": `${flake.spin}deg`,
            "--flake-opacity": String(flake.op),
            "--flake-static-y": `${flake.y}px`,
          } as CSSProperties;
          return (
            <span
              key={index}
              className={flake.type === "crystal" ? "xmas-flake xmas-flake-crystal" : "xmas-flake xmas-flake-dot"}
              style={style}
            >
              {flake.type === "crystal" ? (
                <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round">
                  {[0, 60, 120].map((deg) => (
                    <path
                      key={deg}
                      d="M8 1.5v13M6.3 3.2 8 4.9l1.7-1.7M6.3 12.8 8 11.1l1.7 1.7"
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
        className="pudding-composer-christmas-layer pudding-composer-christmas-bg"
        data-composer-christmas="bg"
        aria-hidden="true"
      >
        <svg className="xmas-bg-watermark-tr" viewBox="0 0 108 62" fill="none">
          <g stroke="currentColor" strokeWidth="1" strokeLinecap="round" strokeLinejoin="round">
            {[0, 60, 120].map((deg) => (
              <path
                key={deg}
                d="M84 10v28M80.5 13.5 84 17l3.5-3.5M80.5 34.5 84 31l3.5 3.5"
                transform={deg ? `rotate(${deg} 84 24)` : undefined}
              />
            ))}
          </g>
          <circle cx="52" cy="18" r="1.4" fill="currentColor" />
          <circle cx="62" cy="40" r="1" fill="currentColor" />
          <path
            d="M36 16v8M32 20h8M33.2 17.2l5.6 5.6M38.8 17.2l-5.6 5.6"
            stroke="currentColor"
            strokeWidth="0.9"
            strokeLinecap="round"
          />
        </svg>
        <svg className="xmas-bg-watermark-bl" viewBox="0 0 112 50" fill="none">
          <path d="M2 44c16-4 32-11 46-21" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round" />
          <path
            d="M12 41l-5-11M18 39l-2-13M25 36l2-13M32 33l5-12M39 28l7-10M15 41l10 5M24 38l11 4M33 34l10 3"
            stroke="currentColor"
            strokeWidth="0.95"
            strokeLinecap="round"
          />
        </svg>
        <svg className="xmas-bg-watermark-br" viewBox="0 0 56 56" fill="none">
          <g stroke="currentColor" strokeWidth="1" strokeLinecap="round" strokeLinejoin="round">
            {[0, 60, 120].map((deg) => (
              <path
                key={deg}
                d="M34 22v18M31.8 24.4 34 26.6l2.2-2.2M31.8 37.6 34 35.4l2.2 2.2"
                transform={deg ? `rotate(${deg} 34 31)` : undefined}
              />
            ))}
          </g>
          <circle cx="18" cy="36" r="1.2" fill="currentColor" />
        </svg>
      </div>

      <div
        className="pudding-composer-christmas-layer pudding-composer-christmas-snowcap"
        data-composer-christmas="snowcap"
        aria-hidden="true"
      >
        <svg viewBox="0 0 720 22" preserveAspectRatio="none" fill="none">
          <defs>
            <linearGradient id={snowCapGradientID} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--xmas-snowcap-top)" />
              <stop offset="65%" stopColor="var(--xmas-snowcap-top)" stopOpacity="0.96" />
              <stop offset="100%" stopColor="var(--xmas-snowcap-bottom)" />
            </linearGradient>
          </defs>
          <path
            d="M0 11.5
               C 3 8.2, 10 6.1, 24 5.8
               C 62 5.2, 102 6.8, 148 5.6
               C 196 4.5, 244 6.6, 294 5.9
               C 346 5.1, 396 4.7, 448 6.1
               C 500 7.3, 550 5.0, 602 5.7
               C 644 6.3, 676 5.4, 698 5.9
               C 711 6.2, 717 8.2, 720 11.5
               L 720 12.4
               C 702 11.8, 682 12.1, 660 11.7
               C 636 11.3, 620 13.6, 606 13.7
               C 592 13.8, 582 11.5, 558 11.4
               C 520 11.3, 482 11.8, 448 11.6
               C 426 11.5, 414 14.1, 402 14.1
               C 389 14.1, 378 11.5, 354 11.5
               C 310 11.5, 268 11.9, 228 11.5
               C 204 11.3, 192 13.8, 180 13.8
               C 168 13.8, 158 11.5, 134 11.4
               C 106 11.3, 90 13.4, 78 13.4
               C 66 13.4, 56 11.5, 34 11.7
               C 18 11.8, 8 12.0, 0 12.4
               Z"
            fill={`url(#${snowCapGradientID})`}
          />
          <path
            d="M1.5 11.0
               C 4.5 8.0, 11 6.1, 24 5.8
               C 62 5.2, 102 6.8, 148 5.6
               C 196 4.5, 244 6.6, 294 5.9
               C 346 5.1, 396 4.7, 448 6.1
               C 500 7.3, 550 5.0, 602 5.7
               C 644 6.3, 676 5.4, 698 5.9
               C 710 6.2, 716 8.1, 718.5 11.0"
            stroke="var(--xmas-snowcap-stroke)"
            strokeWidth="0.9"
            strokeLinecap="round"
          />
        </svg>
      </div>
    </>
  );
}
