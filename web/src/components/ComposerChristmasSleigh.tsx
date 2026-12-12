import { useId } from "react";

import "./ComposerChristmasSleigh.css";

// Each joint pivots at its own origin. The SVG angles set the pose for reduced motion.
function Foreleg({ restAngle }: { restAngle: number }) {
  return (
    <g className="xmas-foreleg" transform={`rotate(${restAngle})`}>
      <path d="M-1.7 -1 Q0 -2.5 1.8 -.9 C1.9 2.1 .7 4.3 .95 7.5 Q.8 8.8 -.9 8.1 C-1.1 5 -1.9 2.9 -1.7 -1Z" />
      <g transform="translate(0 7.7)">
        <g className="xmas-fore-shin" transform="rotate(22)">
          <path d="M-.89 .2 Q-.75 -1.35 .93 -.5 L.67 4.8 .91 6.9 -.48 7.2 Q-.9 5.6 -.63 4.7Z" />
          <path fill="var(--hoof-fill)" d="M-.6 6.45 L.82 6.1 Q1.06 7.15 1.7 7.78 Q.8 8.18 -.78 7.98Z" />
        </g>
      </g>
    </g>
  );
}

function HindLeg({ restAngle }: { restAngle: number }) {
  return (
    <g className="xmas-hindleg" transform={`rotate(${restAngle})`}>
      <path d="M-3.1 -1 C-2.4 -4.1 1.7 -4.4 3 -1.6 Q3.6 .2 4.1 2.2 C4.8 4.6 1.7 6.2 1 8.9 Q.1 10 -1.1 9
               C-1.1 7.1 .1 5.6 -.6 4.2 C-1.4 2.8 -3.5 1.5 -3.1 -1Z" />
      <g transform="translate(0 8.85)">
        <g className="xmas-hind-shin" transform="rotate(-32)">
          <path d="M-1.1 .1 Q-.5 -1.1 .96 -.56 C1.27 1.9 .38 4.6 .84 6.9 L-.58 7.45 Q-.94 6.85 -.7 5.4Z" />
          <path fill="var(--hoof-fill)" d="M-.66 6.9 L.72 6.55 Q1.23 7.8 1.8 8.15 Q.64 8.65 -.95 8.35Z" />
        </g>
      </g>
    </g>
  );
}

function ReindeerHead() {
  const glow = useId();
  return (
    <g className="xmas-reindeer-head">
      <radialGradient id={glow}>
        <stop stopColor="var(--xmas-sleigh-red)" stopOpacity=".65" />
        <stop offset="1" stopColor="var(--xmas-sleigh-red)" stopOpacity="0" />
      </radialGradient>
      <g stroke="var(--xmas-reindeer-antler)" strokeWidth="1.35" strokeLinecap="round">
        <path d="M.9 -3 Q.1 -6.5 3.7 -8.3 Q6.1 -9.9 6 -12 M2 -7 Q5.2 -6.5 7.1 -8.5" opacity=".84" />
        <path d="M-.8 -3 C-1.5 -7.4 -8.9 -5.3 -10 -11.6 M-6.9 -7.5 Q-5.7 -9.1 -6.6 -11 M-2.6 -5.5 Q-1.4 -7 -2.5 -9.2" />
      </g>
      <path fill="var(--xmas-reindeer-deep)" d="M-1.7 -.6 Q-6 -.7 -7 -5.6 Q-3.2 -5.9 -.7 -3 Q2.1 -5.1 4.2 -2.8
           C6 -.6 8.2 -1.4 10.4 -.1 L10.2 2 Q9 3.9 4.7 3.2 Q1.7 3 -.3 3.5Z" />
      <path fill="var(--xmas-reindeer-cream)" d="M-5.8 -4.6 Q-3.4 -4.4 -2.4 -2.2 Q-4.9 -2.7 -5.8 -4.6 M4.4 2.1 Q7.5 2.7 10 1.3 Q9.5 4 4.4 3.1Z" />
      <circle cx="2.9" cy="-1.1" r=".91" fill="var(--xmas-reindeer-hoof)" />
      <g transform="translate(10.2 .24)">
        <circle className="xmas-sleigh-nose-glow" r="3.4" fill={`url(#${glow})`} />
        <ellipse rx="1.55" ry="1.35" fill="var(--xmas-sleigh-red)" />
      </g>
    </g>
  );
}

// The collar is the pivot. The shoulder and hip stay inside the silhouette as the legs reach.
function Reindeer() {
  const coat = useId();
  return (
    <g className="xmas-sleigh-reindeer">
      <linearGradient id={coat} x1=".3" y1=".75" x2=".88" y2=".3">
        <stop stopColor="var(--xmas-reindeer-body)" />
        <stop offset="1" stopColor="var(--xmas-reindeer-deep)" />
      </linearGradient>
      <g className="xmas-far-legs" fill="var(--xmas-reindeer-deep)">
        <g transform="translate(-14 -.55)"><HindLeg restAngle={7} /></g>
        <g transform="translate(5 1.15)"><Foreleg restAngle={2} /></g>
      </g>
      <g transform="translate(4.4 1.45)" fill="var(--xmas-reindeer-body)"><Foreleg restAngle={-27} /></g>
      <g transform="translate(-16.8 -1.4)">
        <g className="xmas-reindeer-tail">
          <path fill="var(--xmas-reindeer-deep)" d="M.4 -.2 Q-3.8 -.55 -5.1 -3.8 Q-6.2 .9 -1.1 2.2Z" />
          <path fill="var(--xmas-reindeer-cream)" d="M-5.1 -3.8 Q-4 -1.9 -2 -1.1 L-3.9 .3 Q-5.8 -1.6 -5.1 -3.8Z" />
        </g>
      </g>
      <path fill={`url(#${coat})`}
        d="M-18.2 -.1 C-18.2 -3.5 -15.4 -5.9 -11.2 -5.7 C-7 -5.6 -5.1 -4.2 -1 -5.1
           C4.3 -6.3 6.9 -11.6 10.9 -11.8 Q14.6 -11.3 14.3 -6.1 C10.8 -3 10.1 3.4 5 4.8
           C.8 6.4 -2.2 2.6 -8.4 3 Q-12.9 3.1 -14.9 4.3 Q-18.4 3.1 -18.2 -.1Z" />
      <g transform="translate(-15 -.3)" fill="var(--xmas-reindeer-body)"><HindLeg restAngle={25} /></g>
      <path fill="var(--xmas-reindeer-cream)" d="M14.8 -6.5 Q12.5 -4.2 11.5 -.7 L10.9 -2 Q10 2 5.4 4.5 C8.1 1.8 8.1 -4.8 12.5 -6.8Z" />
      <g transform="translate(11 -9)"><ReindeerHead /></g>
      <path stroke="var(--xmas-sleigh-red-deep)" strokeWidth="2.1" d="M-1.6 -4.95 Q.5 -.8 -.12 4.2" />
    </g>
  );
}

// Draw the driver relative to the mitten, so he can lean into the pull without moving the runners.
function Santa() {
  return (
    <g className="xmas-sleigh-driver">
      <path fill="var(--xmas-sleigh-red)" d="M-16.8 7 C-16.7 1.2 -13 -2.5 -9.5 -.9 Q-5.3 -.7 -4.3 7Z" />
      <path d="M-10 1.2 Q-6.3 4.6 -1.3 .4" stroke="var(--xmas-sleigh-red-deep)" strokeWidth="3.4" />
      <path d="M-2.8 .1 L-1.9 1.8" stroke="var(--xmas-sleigh-snow)" strokeWidth="1.5" />
      <path fill="var(--xmas-sleigh-green-deep)" d="M-1.6 -.5 Q-1.8 -2.4 -.5 -1.3 Q1.6 -2 1.8 .1 Q1.2 1.7 -1.1 1.5Z" />
      <path fill="var(--xmas-sleigh-face)" d="M-13 -5.3 Q-8.4 -9 -5.8 -4.8 L-5.1 -3.3 Q-2.3 -3.2 -4.4 -1.4 Q-10 2.5 -13 -1Z" />
      <circle cx="-7" cy="-4.1" r=".64" fill="var(--xmas-reindeer-hoof)" />
      <path fill="var(--xmas-sleigh-snow)" stroke="var(--xmas-sleigh-sack)" strokeWidth=".45" strokeOpacity=".48"
        d="M-13.1 -5.4 Q-11.8 -1.1 -8.3 -2.1 Q-6 -2.6 -4 -1.7 Q-4.2 .7 -5.9 1.6 Q-5.7 3.5 -8.4 4.6 Q-13.6 3.1 -13.1 -5.4Z" />
      <g transform="translate(-10 -9.1)">
        <g className="xmas-sleigh-hat">
          <path fill="var(--xmas-sleigh-red-deep)" d="M.5 -1.5 Q-7.2 -3.2 -10 2.8 Q-5.7 1 .5 1.7Z" />
          <circle cx="-9.65" cy="2.7" r="1.45" fill="var(--xmas-sleigh-snow)" stroke="var(--xmas-sleigh-sack)" strokeOpacity=".48" strokeWidth=".5" />
        </g>
      </g>
      <path fill="var(--xmas-sleigh-red)" d="M-14.5 -5.1 Q-14.4 -10.6 -11.5 -10.9 Q-8 -11.5 -5.8 -6.6Z" />
      <path d="M-14.4 -5.2 Q-10.5 -6.4 -5.8 -6.5" stroke="var(--xmas-sleigh-snow)" strokeWidth="2.1" />
    </g>
  );
}

function Sleigh() {
  const gold = useId();
  const lacquer = useId();
  return (
    <g strokeLinecap="round" strokeLinejoin="round">
      <linearGradient id={gold} x2=".9" y2=".8">
        <stop stopColor="var(--xmas-sleigh-gold-light)" />
        <stop offset=".55" stopColor="var(--xmas-sleigh-gold)" />
        <stop offset="1" stopColor="var(--xmas-sleigh-gold-deep)" />
      </linearGradient>
      <linearGradient id={lacquer} x2="0" y2="1">
        <stop stopColor="var(--xmas-sleigh-red)" />
        <stop offset="1" stopColor="var(--xmas-sleigh-red-deep)" />
      </linearGradient>
      <path d="M-20.5 11.4 Q-21.8 15 -23.6 16.6 M-6 11 Q-5.1 14.7 -2.8 16.6" stroke="var(--xmas-sleigh-gold-deep)" strokeWidth="1.9" />
      <path d="M-30.1 15.7 Q-27.5 16.7 -24.5 16.7 H.5 C7.8 16.7 12.4 12.8 11.5 9 Q10 6.4 8.6 8.8 Q8.4 10.1 9.7 10.4"
        stroke={`url(#${gold})`} strokeWidth="1.85" />
      <path fill="var(--xmas-sleigh-green)" d="M-27 5.8 Q-26.2 .8 -22.2 -1.7 L-23.8 -4.1 Q-21.7 -5.4 -20 -4 L-17 -4.8 L-18.2 -1.8 Q-13.7 -.2 -13.9 7Z" />
      <path d="M-22.1 -1.9 L-18.1 -2.2" stroke="var(--xmas-sleigh-gold-light)" strokeWidth="1.25" />
      <Santa />
      <path fill={`url(#${lacquer})`} d="M-30.6 -1.7 C-25.9 -1.6 -24.4 4 -18.8 5.4 C-11.3 7.3 1 7 6.7 2.7
           Q9.2 .5 9.4 3 C8.3 9.2 3.3 12.3 -3.6 12.3 H-20.8 Q-27.2 12.3 -28.8 5.5 L-30.1 1.3 Q-33 .4 -30.6 -1.7Z" />
      <path d="M-30.4 -.9 C-26.2 -.9 -24.7 4.8 -18.9 6.1 C-11.2 8 1.1 7.7 7.8 2.8" stroke="var(--xmas-sleigh-gold-light)" strokeWidth="1.2" />
      <path d="M-22 9 Q-17.5 11.2 -7.9 9.8" stroke="var(--xmas-sleigh-gold)" strokeWidth=".95" />
    </g>
  );
}

const REIN_LENGTH = 49.5;
const STAR = "M0 -1.3 .4 -.4 1.3 0 .4 .4 0 1.3 -.4 .4 -1.3 0 -.4 -.4Z";

export function ComposerChristmasSleigh() {
  return (
    <svg className="xmas-sleigh-svg" viewBox="0 0 120 36" fill="none" aria-hidden="true" focusable="false">
      <g transform="translate(39 16)">
        <Sleigh />
        {/* The rein and the collar rotate together about the mitten. Only the slack changes. */}
        <g className="xmas-sleigh-pull">
          <g transform={`translate(${REIN_LENGTH} 0)`}>
            <Reindeer />
          </g>
          <path className="xmas-sleigh-rein" d={`M0 0 Q${REIN_LENGTH / 2} 4 ${REIN_LENGTH} 0`}
            stroke="var(--xmas-sleigh-gold)" strokeWidth=".75" vectorEffect="non-scaling-stroke" />
          <circle cx={REIN_LENGTH} r="1.22" fill="var(--xmas-sleigh-gold-light)" />
        </g>
      </g>
      <g transform="translate(4 23) scale(1.25)" fill="var(--xmas-sleigh-gold-light)">
        <path className="xmas-sleigh-trail" d={STAR} />
      </g>
      <g transform="translate(60 11)" fill="var(--xmas-sleigh-snow)">
        <path className="xmas-sleigh-sparkle" d={STAR} />
      </g>
      <g transform="translate(116 8)" fill="var(--xmas-sleigh-gold-light)">
        <path className="xmas-sleigh-guide" d={STAR} />
      </g>
    </svg>
  );
}
