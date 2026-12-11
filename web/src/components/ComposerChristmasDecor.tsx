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

function SleighReindeer() {
  return (
    <g className="xmas-sleigh-reindeer">
      {/* Far legs sit behind the body; the near foreleg tucks under the chest. */}
      <g fill="var(--xmas-reindeer-deep)">
        <g className="xmas-sleigh-leg xmas-sleigh-leg-back-far">
          <path d="M74.4 18.6 Q76.6 17.4 78.4 19.8 C79 20.8 79.9 22.5 78.5 23.6 Q74.4 25.2 72.8 26.8 Q71.8 27.4 71.2 26.3 Q71.4 25.5 72.4 25 L74.7 22.6 Q75.5 21 74.4 18.6Z" />
          <g className="xmas-sleigh-shin xmas-sleigh-shin-back-far">
            <path d="M71.2 26 Q72.1 25.2 72.8 26.2 Q72.5 28.6 72.3 31.5 L71.3 31.7 Q71.6 28.2 71.2 26Z" />
            <path d="M71.3 31 L72.5 31.1 Q72.7 32.1 73.1 32.6 L71.1 32.5Z" fill="var(--xmas-reindeer-hoof)" />
          </g>
        </g>
        <g className="xmas-sleigh-leg xmas-sleigh-leg-front-far">
          <path d="M90.1 20.4 Q91.7 19.1 93.1 20.8 Q94.1 22.9 96.7 24.6 Q97.1 25.7 95.7 25.9 Q92.2 23.6 90.1 22.3Z" />
          <g className="xmas-sleigh-shin xmas-sleigh-shin-front-far">
            <path d="M95.3 25.3 Q95.2 24.2 96.6 24.6 Q97.6 27.3 99.8 30.3 L98.9 31.1Z" />
            <path d="M98.4 30.2 L99.6 29.9 Q100.1 30.7 101 31 L99.2 31.5Z" fill="var(--xmas-reindeer-hoof)" />
          </g>
        </g>
      </g>
      <g fill="var(--xmas-reindeer-body)">
        <g className="xmas-sleigh-leg xmas-sleigh-leg-front-near">
          <path d="M89.2 20.5 Q90.5 19.3 92.1 20.9 Q93.9 24 96 25.2 Q96.5 26.4 95 26.8 Q91.5 24.2 89 22.6Z" />
          <g className="xmas-sleigh-shin xmas-sleigh-shin-front-near">
            <path d="M94.5 26 Q94.4 25 95.9 25.1 Q97 28 98.8 30.8 L97.8 31.5Z" />
            <path d="M97.6 30.8 L98.8 30.3 Q99.1 31 99.6 31.4 L98.1 31.9Z" fill="var(--xmas-reindeer-hoof)" />
          </g>
        </g>
      </g>

      {/* Swept antlers leave open space above the ear at composer size. */}
      <g fill="none" stroke="var(--xmas-reindeer-antler)" strokeLinecap="round" strokeLinejoin="round">
        <path d="M99 10 C98.1 7.6 99.1 5.7 100.9 4.3 Q102.8 2.7 102.6 1 M99.6 5.7 Q102.3 6 104 4.2" strokeWidth="1.05" opacity="0.8" />
        <path d="M97.6 10 C97 7.1 94.7 7 92.4 5.5 Q89.8 3.9 89.7 1.5 M92.7 5.7 Q93.5 4.2 92.7 2.4 M96.3 7.7 Q97 5.7 96.1 4.4" strokeWidth="1.25" />
      </g>
      <g className="xmas-sleigh-tail">
        <path d="M75.2 18.5 Q73 18.1 71.6 16.7 Q70.7 19.5 73.6 20.9 L75.4 20Z" fill="var(--xmas-reindeer-deep)" />
        <path d="M71.6 16.7 Q72.3 18 73.5 18.4 L72.2 19.1 Q71.3 18.3 71.6 16.7Z" fill="var(--xmas-reindeer-cream)" />
      </g>

      {/* One silhouette ties the rounded haunch, deep chest and rising neck together. */}
      <path
        d="M74.1 19.8 C74.1 17.2 76 15.3 79 15.2 C82.3 15 84.6 16.4 87.7 15.6
           C90.4 14.9 92.5 12.5 94.7 9.5 C93.2 9.4 91.7 8.6 91.4 6.8
           Q94.2 6.3 96.1 8.4 C97.4 7.4 99.3 7.5 100.5 8.6 Q101.4 9.9 103.6 10.5
           L106 11.2 Q107 12.6 105.6 13.7 Q103.8 14.6 100.9 14 L99.3 14.4
           C97.6 17.3 96.5 20.4 93.2 22.7 C91.2 24.2 89.1 24.5 86.3 23.7
           Q83.2 21.7 80.1 22.5 C77.7 23.1 74.1 22.6 74.1 19.8Z"
        fill="url(#xmas-reindeer-coat)"
      />
      {/* The near thigh forms the lower curve of the rump throughout the stride. */}
      <g className="xmas-sleigh-leg xmas-sleigh-leg-back-near" fill="var(--xmas-reindeer-body)">
        <path d="M74.3 18.8 C74.6 17.3 76.4 16.8 77.8 17.5 C79.2 18.2 79.1 20.3 80 21.6 Q80.9 23.4 78.9 24.2 C77 25 75 25.4 73.9 26.6 Q72.9 27.3 72.2 26.3 Q72 25.8 72.8 25.1 L75.1 22.8 C75.9 21.4 74 20.5 74.3 18.8Z" />
        <g className="xmas-sleigh-shin xmas-sleigh-shin-back-near">
          <path d="M72.2 26 Q72.9 24.9 73.9 25.7 Q74.1 26.9 73.6 28.6 L73.9 31.7 L72.7 31.9 Q72.8 28.5 72.2 26Z" />
          <path d="M72.7 31.2 L74 31.2 Q74.4 32.1 74.8 32.6 Q73.8 32.9 72.5 32.7Z" fill="var(--xmas-reindeer-near-hoof)" />
        </g>
      </g>
      <path d="M92.4 7.4 Q94.4 7.5 95.4 8.9 Q93.4 8.9 92.4 7.4Z" fill="var(--xmas-reindeer-cream)" />
      <path d="M100.9 14 C98.8 15.8 98.8 18.4 96 20.7 L96.3 19.2 Q95.1 21.4 92.8 22.5 C94.6 20.1 94.5 17.1 96.9 14.6 Q98.7 13.4 100.9 14Z" fill="var(--xmas-reindeer-cream)" />
      <circle cx="99.7" cy="10.25" r="0.72" fill="var(--xmas-reindeer-hoof)" />
      <circle className="xmas-sleigh-nose-glow" cx="106" cy="11.8" r="2.55" fill="url(#xmas-nose-glow)" />
      <ellipse cx="105.8" cy="11.8" rx="1.3" ry="1.08" fill="var(--xmas-sprig-berry)" />

      <path d="M87.1 15.8 Q89 19.4 88.4 23.8" stroke="var(--xmas-sprig-berry-deep)" strokeWidth="1.45" />
    </g>
  );
}

function SantaSleigh() {
  return (
    <g className="xmas-sleigh-carriage" strokeLinecap="round" strokeLinejoin="round">
      {/* Curved runners, with clear space between the runners and the coach. */}
      <g fill="none" stroke="var(--xmas-sleigh-gold-deep)">
        <path d="M14 30.8 H41.2 Q47.5 30.8 49.7 26.1" strokeWidth="1.1" />
        <path d="M18.6 26.3 Q18.1 30.7 15.7 32.6 M33.1 26.8 Q34.1 30.4 37.2 32.8" strokeWidth="1.7" />
      </g>
      <path d="M7.2 31.9 Q9 33 12.2 33 H40.8 C47.8 33 52.6 29.9 53.1 25.5 C53.5 22.7 50.1 22.2 49.9 24.6 Q49.9 25.6 51 25.7" stroke="url(#xmas-sleigh-gold-grad)" strokeWidth="1.8" />

      {/* A tied parcel behind the driver, framed by the high back of the seat. */}
      <path d="M8.9 13.1 Q12.3 11.5 15.6 17.4 Q18.9 21.5 27 21.2 L37.6 20.5 L35.9 25.9 H15.5Z" fill="var(--xmas-sprig-berry-deep)" />
      <path d="M11.8 21.9 Q11.1 16.9 17.3 14.4 L15.8 11.4 Q17.7 10.8 19.2 12.2 L21.4 11.3 L20.4 14.1 Q25 15.5 25.8 21.7Z" fill="var(--xmas-sprig-pine)" />
      <path d="M17.7 14.2 L20.6 13.6" stroke="var(--xmas-sleigh-gold-light)" strokeWidth="1.2" />

      {/* Seated, right-facing Santa: a floppy cap, profile nose, and a swept beard. */}
      <path d="M21 22.5 C21.3 17.3 23.8 13.8 28 13.6 Q33.4 13.3 35.1 19.2 L36.7 22.7Z" fill="var(--xmas-sprig-berry)" />
      <path d="M30.2 17.3 Q34.3 20 38.5 16.9" fill="none" stroke="var(--xmas-sprig-berry-deep)" strokeWidth="3" />
      <path d="M37.6 16.7 L38.6 18.1" stroke="var(--xmas-sprig-snow)" strokeWidth="1.45" />
      <path d="M38.3 16.3 Q38.7 14.9 39.5 15.7 Q41.6 15 41.5 16.6 Q41 18 38.7 17.6Z" fill="var(--xmas-sprig-pine-deep)" />
      <path d="M24.9 10.4 Q26.4 7.3 30.9 8.5 Q33 9.2 33.1 11 L34.7 11.8 Q35.3 13 33.6 13.6 Q33.7 16.2 29.3 16.2 Q24.4 15.9 24.9 10.4Z" fill="var(--xmas-sleigh-face)" />
      <circle cx="31.7" cy="10.9" r="0.59" fill="var(--xmas-reindeer-hoof)" />
      <path d="M25.1 11.3 Q26.7 13.8 29.4 12.9 Q31 12.1 32.2 13.2 Q33.9 13.8 34.6 12.7 C35.2 15 34 16.9 32.4 17.4 Q32.7 18.4 32 19.4 Q29.2 18.9 27.8 17.4 Q24.9 16.5 24.8 13.5Z" fill="var(--xmas-sprig-snow)" stroke="var(--xmas-sleigh-sack)" strokeOpacity="0.42" strokeWidth="0.5" />
      <g className="xmas-sleigh-hat-tail">
        <path d="M28.5 5 Q24.8 3.1 22.9 4.5 Q20.9 6.2 20.2 9.2 Q22.6 7.4 25.5 7.6 L28.5 7.1Z" fill="var(--xmas-sprig-berry-deep)" />
        <circle cx="20.1" cy="9.1" r="1.65" fill="var(--xmas-sprig-snow)" stroke="var(--xmas-sleigh-sack)" strokeWidth="0.45" strokeOpacity="0.45" />
      </g>
      <path d="M23.8 10.1 Q23.7 6.2 25.6 4.8 Q27.5 3.4 29.9 5.3 Q31.8 6.9 32.9 8.9Z" fill="var(--xmas-sprig-berry)" />
      <path d="M24.1 10.3 Q27.8 8.8 32.7 9.1" stroke="var(--xmas-sprig-snow)" strokeWidth="1.95" />

      {/* One broad lacquered panel and a brass lip stay readable at actual size. */}
      <path d="M7.7 12.7 C12.6 12.7 12.6 18.3 18.4 20.1 Q24.3 22.6 34.5 21.5 C39.5 21.1 43.5 20.1 46.4 17.5 Q48.4 15.9 48.7 18.4 C47.7 23.4 42.7 28 36.2 28.5 H17.5 Q11.4 28.4 10.1 23.3 L8.2 16 Q6.4 15.7 6.4 14.2 Q6.4 12.9 7.7 12.7Z" fill="url(#xmas-sleigh-hull)" />
      <path d="M7.9 13.5 C12.1 13.5 12.8 18.9 18.4 20.7 Q25.4 23.2 34.6 22.1 Q42.7 21.5 47.1 17.9" stroke="var(--xmas-sleigh-gold-light)" strokeWidth="1.1" />
      <path d="M15.2 24.4 Q20 26.8 27.2 25.7 Q32.8 24.8 35.3 25.6" stroke="var(--xmas-sleigh-gold-light)" strokeWidth="0.8" opacity="0.8" />
    </g>
  );
}

/** 停靠在输入框顶边左肩的精致圣诞老人雪橇与驯鹿 */
function ComposerCornerSleigh() {
  return (
    <svg className="xmas-sprig-svg" viewBox="0 0 120 36" fill="none" aria-hidden="true">
      <defs>
        <linearGradient id="xmas-sleigh-hull" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="var(--xmas-sprig-berry)" />
          <stop offset="100%" stopColor="var(--xmas-sprig-berry-deep)" />
        </linearGradient>
        <linearGradient id="xmas-sleigh-gold-grad" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="var(--xmas-sleigh-gold-light)" />
          <stop offset="55%" stopColor="var(--xmas-sleigh-gold)" />
          <stop offset="100%" stopColor="var(--xmas-sleigh-gold-deep)" />
        </linearGradient>
        <linearGradient id="xmas-reindeer-coat" gradientUnits="userSpaceOnUse" x1="82" y1="20" x2="101" y2="16">
          <stop offset="0%" stopColor="var(--xmas-reindeer-body)" />
          <stop offset="100%" stopColor="var(--xmas-reindeer-deep)" />
        </linearGradient>
        <radialGradient id="xmas-nose-glow" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="var(--xmas-sprig-berry)" stopOpacity="0.6" />
          <stop offset="100%" stopColor="var(--xmas-sprig-berry)" stopOpacity="0" />
        </radialGradient>
      </defs>

      <SantaSleigh />

      {/* 牵引以手套为轴，鹿身再绕胸带俯仰，缰绳两端始终连在这两个点上。 */}
      <g className="xmas-sleigh-pull">
        <SleighReindeer />
        <g transform="translate(39.8 16.5) rotate(3.9)">
          <path
            className="xmas-sleigh-rein"
            d="M0 0 Q24.35 4.5 48.7 0"
            stroke="var(--xmas-sleigh-gold)"
            strokeWidth="0.75"
            strokeLinecap="round"
            strokeOpacity="0.9"
            vectorEffect="non-scaling-stroke"
          />
        </g>

        <circle cx="88.4" cy="19.8" r="1" fill="var(--xmas-sleigh-gold-light)" />
      </g>

      {/* 精致四角星芒点缀（错相微闪） */}
      <path
        className="xmas-sleigh-star xmas-sleigh-star-1"
        d="M3.6 22.0 L 4.1 23.1 L 5.2 23.6 L 4.1 24.1 L 3.6 25.2 L 3.1 24.1 L 2.0 23.6 L 3.1 23.1 Z"
        fill="var(--xmas-sleigh-gold-light)"
      />
      <path
        className="xmas-sleigh-star xmas-sleigh-star-2"
        d="M61.8 11.4 L 62.2 12.3 L 63.1 12.7 L 62.2 13.1 L 61.8 14.0 L 61.4 13.1 L 60.5 12.7 L 61.4 12.3 Z"
        fill="var(--xmas-sprig-snow)"
      />
      <path
        className="xmas-sleigh-star xmas-sleigh-star-3"
        d="M112.4 7.6 L 112.8 8.5 L 113.7 8.9 L 112.8 9.3 L 112.4 10.2 L 112.0 9.3 L 111.1 8.9 L 112.0 8.5 Z"
        fill="var(--xmas-sleigh-gold-light)"
      />
    </svg>
  );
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

/** 冬青枝正下方贴合输入框顶边的细微积雪弧 */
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
  const { t } = useI18n();
  const setEnabled = useSeasonalDecorStore((state) => state.setEnabled);

  // Preview: show the sleigh variant directly during the Christmas window;
  // switch to `isChristmasNightSleighActive()` once the visual is confirmed.
  const showSleigh = true;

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
        data-variant={showSleigh ? "sleigh" : undefined}
        aria-hidden="true"
      >
        <ComposerCornerSnowcap />
      </div>

      <div
        className="pudding-composer-christmas-layer pudding-composer-christmas-sprig"
        data-composer-christmas="sprig"
        data-variant={showSleigh ? "sleigh" : undefined}
        aria-hidden="true"
      >
        {showSleigh ? <ComposerCornerSleigh /> : <ComposerCornerSprig />}
      </div>

      <div className="pudding-composer-christmas-dismiss" data-composer-christmas="dismiss">
        <button
          type="button"
          data-christmas-dismiss=""
          className="inline-flex items-center gap-1 rounded-full border border-border/70 bg-background/92 px-2 py-0.5 text-[11px] leading-4 text-muted-foreground shadow-xs backdrop-blur-xs transition-colors hover:border-border hover:bg-background hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          onClick={() => setEnabled(false)}
        >
          <span>{t("composer.hideSeasonalDecor")}</span>
          <X className="size-3" aria-hidden="true" />
        </button>
      </div>
    </>
  );
}
