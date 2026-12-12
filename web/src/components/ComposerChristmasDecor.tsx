import type { CSSProperties } from "react";

import { ComposerChristmasSleigh } from "./ComposerChristmasSleigh";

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

/** 雪橇下方贴合输入框顶边的积雪弧 */
function ComposerCornerSnowcap() {
  return (
    <svg className="xmas-snowcap-svg" viewBox="0 0 48 6" preserveAspectRatio="none" fill="none" aria-hidden="true">
      <path
        d="M2 5.2 C 9 4.8, 14 1.6, 23 1.9 C 31 2.2, 38 4.4, 46 5.2 Z"
        fill="var(--xmas-snowcap-fill)"
      />
    </svg>
  );
}

export function ComposerChristmasDecor() {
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
        className="pudding-composer-christmas-layer pudding-composer-christmas-snowcap"
        data-composer-christmas="snowcap"
        aria-hidden="true"
      >
        <ComposerCornerSnowcap />
      </div>

      <div
        className="pudding-composer-christmas-layer pudding-composer-christmas-sleigh"
        data-composer-christmas="sleigh"
        aria-hidden="true"
      >
        <ComposerChristmasSleigh />
      </div>
    </>
  );
}
