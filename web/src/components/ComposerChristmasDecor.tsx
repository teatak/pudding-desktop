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
  { x: "7%", size: 3.5, dur: 6.4, delay: -1.2, sway: 5, drift: 8, spin: 80, op: 0.65, y: 18 },
  { x: "13%", type: "crystal", size: 10, dur: 8.6, delay: -4.1, sway: -6, drift: 12, spin: 180, op: 0.72, y: 30 },
  { x: "19%", size: 2.8, dur: 5.5, delay: -2.8, sway: 4, drift: -6, spin: 60, op: 0.52, y: 40 },
  { x: "25%", size: 4.2, dur: 7.4, delay: -5.3, sway: -5, drift: 10, spin: 90, op: 0.75, y: 22 },
  { x: "31%", type: "crystal", size: 8.5, dur: 8.1, delay: -0.9, sway: 5, drift: -9, spin: -160, op: 0.62, y: 34 },
  { x: "37%", size: 3.2, dur: 6.1, delay: -3.7, sway: 6, drift: 7, spin: 50, op: 0.58, y: 16 },
  { x: "44%", size: 4.4, dur: 7.9, delay: -6.2, sway: -4, drift: 11, spin: 120, op: 0.78, y: 28 },
  { x: "50%", type: "crystal", size: 11, dur: 9.2, delay: -2.3, sway: 6, drift: -10, spin: 210, op: 0.76, y: 20 },
  { x: "57%", size: 3.0, dur: 5.8, delay: -4.8, sway: -5, drift: 8, spin: 40, op: 0.54, y: 38 },
  { x: "63%", size: 3.8, dur: 6.9, delay: -1.6, sway: 4, drift: -7, spin: 90, op: 0.68, y: 25 },
  { x: "69%", type: "crystal", size: 9, dur: 8.4, delay: -5.9, sway: -6, drift: 9, spin: -190, op: 0.66, y: 33 },
  { x: "75%", size: 3.2, dur: 6.2, delay: -3.1, sway: 5, drift: 6, spin: 70, op: 0.56, y: 17 },
  { x: "81%", size: 4.0, dur: 7.5, delay: -0.5, sway: -4, drift: -8, spin: 100, op: 0.74, y: 29 },
  { x: "86%", type: "crystal", size: 9.5, dur: 8.8, delay: -6.7, sway: 5, drift: 10, spin: 170, op: 0.68, y: 22 },
  { x: "91%", size: 2.8, dur: 5.6, delay: -2.0, sway: -4, drift: -5, spin: 60, op: 0.52, y: 36 },
  { x: "94%", size: 3.6, dur: 7.1, delay: -4.4, sway: 4, drift: 7, spin: 85, op: 0.62, y: 24 },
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
                <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round">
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
              <stop offset="100%" stopColor="var(--xmas-snowcap-bottom)" />
            </linearGradient>
          </defs>
          <path
            d="M0 9.5
               C 26 9.5, 48 6.2, 82 5.4
               C 118 4.6, 152 6.8, 198 5.2
               C 242 3.7, 274 6.1, 314 5.7
               C 356 5.2, 392 3.8, 434 5.5
               C 476 7.1, 514 4.8, 558 5.4
               C 608 6.1, 658 4.9, 692 6.8
               C 706 7.6, 714 8.7, 720 9.5
               L 720 10.6
               C 696 10.4, 672 11.2, 650 10.5
               C 626 9.8, 608 11.8, 594 12.1
               C 582 12.3, 574 10.3, 552 10.2
               C 514 10.0, 478 10.6, 444 10.4
               C 424 10.3, 415 12.8, 405 12.8
               C 394 12.8, 386 10.3, 366 10.3
               C 324 10.3, 282 10.6, 240 10.3
               C 214 10.1, 202 12.5, 192 12.5
               C 182 12.5, 174 10.2, 150 10.2
               C 104 10.2, 54 10.6, 0 10.5
               Z"
            fill={`url(#${snowCapGradientID})`}
          />
          <path
            d="M4 9.3
               C 28 9.0, 50 6.1, 82 5.4
               C 118 4.6, 152 6.8, 198 5.2
               C 242 3.7, 274 6.1, 314 5.7
               C 356 5.2, 392 3.8, 434 5.5
               C 476 7.1, 514 4.8, 558 5.4
               C 608 6.1, 658 4.9, 692 6.8
               C 704 7.5, 712 8.5, 717 9.2"
            stroke="var(--xmas-snowcap-stroke)"
            strokeWidth="0.9"
            strokeLinecap="round"
          />
        </svg>
      </div>

      <div
        className="pudding-composer-christmas-layer pudding-composer-christmas-sprig"
        data-composer-christmas="sprig"
        aria-hidden="true"
      >
        <svg viewBox="0 0 68 36" fill="none">
          <path d="M5 24C12 15 24 10 49 8.5" stroke="var(--xmas-pine-dark)" strokeWidth="2.1" strokeLinecap="round" />
          <path d="M12 18C16 12 22 7 32 4.5" stroke="var(--xmas-pine-dark)" strokeWidth="1.6" strokeLinecap="round" />
          <g stroke="var(--xmas-pine-dark)" strokeWidth="1.5" strokeLinecap="round">
            <path d="M8 22l-5-6M11 19l-4-8M15 16l-2-9M20 13l1-9M26 11l3-8M32 10l5-7M39 9.5l6-6M46 9l7-4.5" />
            <path d="M9 23l-6 2M13 20l-4 6M19 16l-1 6M25 13l2 6M32 11l4 5M39 10l5 4.5M47 9.5l6 3" />
          </g>
          <g stroke="var(--xmas-pine-mid)" strokeWidth="1.25" strokeLinecap="round">
            <path d="M13 17l-2-8M18 14l2-8M24 11l4-7M30 9l5-5M17 15l4 5M23 12l5 5M29 10l6 4M36 9l6 3.5" />
            <path d="M21 9l1-6M27 6.5l3-4.5M23 9l5 1.5M28 6.5l5 1.5" />
          </g>
          <g stroke="var(--xmas-pine-light)" strokeWidth="1" strokeLinecap="round">
            <path d="M27 8l4-4.5M34 8l5-4M42 8.2l5-3.2M26 6l4-2.8" />
          </g>
          <g stroke="var(--xmas-pine-frost)" strokeWidth="0.9" strokeLinecap="round">
            <path d="M19 6.5l1.2-1.8M32.5 5.2l2-1.4M46 6.2l2.2-1.2" />
          </g>
          <g>
            <circle cx="16.5" cy="18.2" r="4" fill="var(--xmas-berry-shadow)" opacity="0.45" />
            <circle cx="15.8" cy="17.2" r="3.6" fill="var(--xmas-berry-base)" />
            <circle cx="15.4" cy="16.8" r="2.7" fill="var(--xmas-berry-mid)" />
            <circle cx="14.5" cy="15.8" r="0.9" fill="var(--xmas-berry-shine)" />

            <circle cx="22.8" cy="15.6" r="3.6" fill="var(--xmas-berry-shadow)" opacity="0.45" />
            <circle cx="22.2" cy="14.6" r="3.2" fill="var(--xmas-berry-base)" />
            <circle cx="21.9" cy="14.3" r="2.4" fill="var(--xmas-berry-mid)" />
            <circle cx="21.1" cy="13.4" r="0.8" fill="var(--xmas-berry-shine)" />

            <circle cx="19.6" cy="21.8" r="3.3" fill="var(--xmas-berry-shadow)" opacity="0.45" />
            <circle cx="19.0" cy="20.9" r="3.0" fill="var(--xmas-berry-base)" />
            <circle cx="18.7" cy="20.6" r="2.2" fill="var(--xmas-berry-mid)" />
            <circle cx="17.9" cy="19.8" r="0.75" fill="var(--xmas-berry-shine)" />
          </g>
        </svg>
      </div>
    </>
  );
}
