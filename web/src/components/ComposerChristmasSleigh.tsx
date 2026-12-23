import { useId } from "react";

import "./ComposerChristmasSleigh.css";

// Each joint pivots at its own origin. The SVG angles set the pose for reduced motion.
function Foreleg({ restAngle }: { restAngle: number }) {
  return (
    <g className="xmas-foreleg" transform={`rotate(${restAngle})`}>
      <path d="M-2.45 0 C-2.5 -4.47 2.82 -4.6 2.67 -.55 C2.68 2.75 .82 4.7 1.04 7.7 Q.2 9 -1 8.1 C-1.03 5.64 -2.51 3.5 -2.45 0Z" />
      <g transform="translate(0 7.7)">
        <g className="xmas-fore-shin" transform="rotate(22)">
          <path d="M-1 .2 Q-.75 -1.35 .93 -.5 L.67 4.8 .91 6.9 -.48 7.2 Q-.9 5.6 -.63 4.7Z" />
          <path fill="var(--hoof-fill)" d="M-.6 6.45 L.82 6.1 Q1.06 7.15 1.7 7.78 Q.8 8.18 -.78 7.98Z" />
        </g>
      </g>
    </g>
  );
}

function HindLeg({ restAngle }: { restAngle: number }) {
  return (
    <g className="xmas-hindleg" transform={`rotate(${restAngle})`}>
      <path d="M-3.22 -.1 C-3.47 -4.7 2.66 -5.1 3.48 -1.3 Q4.1 1.4 1.65 5.46 Q.2 7.2 -1.5 5.65 C-1.9 3.7 -3.23 2.8 -3.22 -.1Z" />
      <g transform="translate(0 5.1)">
        <g className="xmas-hind-knee" transform="rotate(54)">
          <path d="M-1.61 .1 Q-.5 -1.9 1.7 -.45 C1.6 2.2 .65 3.6 1 5.45 Q.4 6.65 -1 5.8Z" />
          <g transform="translate(0 5.5)">
            <g className="xmas-hock" transform="rotate(-38)">
              <path d="M-1.06 -.2 Q.1 -1.3 1.04 -.1 C.5 2.4 .57 4.4 .8 6.1 L-.82 6.4Z" />
              <path fill="var(--hoof-fill)" d="M-.82 5.52 L.76 5.34 Q1.1 6.5 1.88 6.96 Q.45 7.6 -.95 7.25Z" />
            </g>
          </g>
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
        <stop stopColor="var(--xmas-sleigh-red)" stopOpacity=".7" />
        <stop offset="1" stopColor="var(--xmas-sleigh-red)" stopOpacity="0" />
      </radialGradient>
      <g stroke="var(--xmas-reindeer-antler)" strokeWidth="1.65" strokeLinecap="round">
        <path d="M.5 -4 C1 -9 6.8 -7.5 6.4 -12 M2.7 -7.7 Q6.5 -7.1 8 -9.3" opacity=".86" />
        <path d="M-.9 -4 C-1.7 -8.1 -9.9 -6.1 -10.1 -12.2 M-7.4 -8.7 Q-6.2 -10.2 -6.8 -11.9 M-3.3 -7 Q-2.3 -8.3 -3.1 -10.3" />
      </g>
      <path fill="var(--xmas-reindeer-body)"
        d="M-2.5 .4 Q-7.3 .5 -8.8 -5.5 Q-4.9 -6.2 -2.1 -3.4 C.4 -6.4 4.1 -5.5 5.9 -2.4
           C7.2 -.6 8.5 -1.5 10.3 -.4 Q11.7 4.7 4.1 4.7 C.3 5 -4.2 4 -2.5 .4Z" />
      <path fill="var(--xmas-reindeer-cream)"
        d="M-7.2 -4.4 Q-4.5 -4.4 -3.6 -1.2 Q-6.1 -1.5 -7.2 -4.4 M-.6 3.7 Q2.2 4.3 4.7 1.6 Q6.1 -.6 10.45 .1 Q10.6 5.2 3.3 4.8 Q.7 4.8 -.6 3.7Z" />
      <g transform="translate(2.7 -.85)">
        <g className="xmas-reindeer-eye">
          <ellipse fill="var(--xmas-reindeer-hoof)" rx="1.32" ry="1.56" />
          <circle fill="var(--xmas-sleigh-snow)" cx=".41" cy="-.54" r=".48" />
        </g>
      </g>
      <path d="M6.8 2.2 Q8.1 3.2 9.4 1.7" stroke="var(--xmas-reindeer-deep)" strokeWidth=".56" strokeLinecap="round" />
      <g transform="translate(10.1 -.34)">
        <circle className="xmas-sleigh-nose-glow" r="4.5" fill={`url(#${glow})`} />
        <ellipse rx="2.12" ry="1.96" fill="var(--xmas-sleigh-red)" />
        <ellipse cx="-.49" cy="-.69" rx=".8" ry=".49" fill="var(--xmas-sleigh-snow)" opacity=".8" />
      </g>
    </g>
  );
}

function Scarf() {
  return (
    <g fill="var(--xmas-sleigh-red)">
      <g transform="translate(-3.4 -5.4)">
        <g className="xmas-scarf-tails">
          <path fill="var(--xmas-sleigh-red-deep)" d="M.6 .1 Q-6.1 -4.1 -12.6 -.55 L-10.9 -3.8 Q-5.9 -6.1 .5 -2Z" />
          <path d="M.9 .8 C-5.1 -5.4 -11.3 .2 -17.2 -3.6 L-15.4 -4.7 -16.2 -6.9 C-10.5 -3.3 -5.8 -8.6 1.1 -1.5Z" />
          <path d="M-13.65 -5.5 L-14.62 -2.46" stroke="var(--xmas-sleigh-gold-light)" strokeWidth="1.18" />
        </g>
      </g>
      <path d="M-4.8 -5 Q-3.9 -7.4 -2.2 -6.7 Q.5 -.9 6.9 1 Q8.3 2.4 6.1 4.1 Q-1.2 2.9 -4.8 -5Z" />
      <path fill="var(--xmas-sleigh-gold)" d="M1.1 .6 Q4 -.1 4.3 2.6 L5.4 3.6 Q3.5 5.2 .1 4.5 L.7 3.1 Q.1 1.8 1.1 .6Z" />
      <circle cx="2.7" cy="4.4" r=".93" fill="var(--xmas-sleigh-gold-deep)" />
      <path d="M1.3 2.7 Q1.2 1 2.5 1.5" stroke="var(--xmas-sleigh-gold-light)" strokeLinecap="round" strokeWidth=".86" />
    </g>
  );
}

// The collar is the pivot. The shoulder and hip stay inside the silhouette as the legs reach.
function Reindeer() {
  return (
    <g className="xmas-sleigh-reindeer">
      {/* Left legs are behind the body. */}
      <g className="xmas-far-legs" fill="var(--xmas-reindeer-deep)">
        <g transform="translate(-13 -.84)"><HindLeg restAngle={-29} /></g>
        <g transform="translate(4.15 .27) rotate(7)"><Foreleg restAngle={2} /></g>
      </g>
      <g transform="translate(-16.8 -1.4)">
        <g className="xmas-reindeer-tail">
          <path fill="var(--xmas-reindeer-deep)" d="M.4 -.2 Q-3.8 -.55 -5.1 -3.8 Q-6.2 .9 -1.1 2.2Z" />
          <path fill="var(--xmas-reindeer-cream)" d="M-5.1 -3.8 Q-4 -1.9 -2 -1.1 L-3.9 .3 Q-5.8 -1.6 -5.1 -3.8Z" />
        </g>
      </g>
      <g fill="var(--xmas-reindeer-body)">
        <path d="M-18.2 -.1 C-18.4 -4.2 -15.4 -6.5 -11.2 -6.3 C-7 -6.2 -4.2 -4.7 -1 -5.9
                 C4.3 -6.3 6.9 -11.6 10.9 -11.8 Q14.6 -11.3 14.3 -6.1 C10.8 -3 10.1 3.4 5 4.8
                 C.8 6.4 -3.6 3.6 -8.4 3.8 Q-12.9 4.8 -14.9 4.3 Q-18.4 3.1 -18.2 -.1Z" />
        <g fill="var(--xmas-reindeer-cream)">
          <circle cx="-11.25" cy="-4.48" r=".93" />
          <circle cx="-8.65" cy="-2.5" r=".78" />
          <circle cx="-6.25" cy="-4" r=".8" />
        </g>
        {/* The right legs overlap the flank, with the chest fur covering the shoulder joint. */}
        <g transform="translate(-14.2 -.7)"><HindLeg restAngle={-7} /></g>
        <g transform="translate(5.2 -1.5) scale(1.12)"><Foreleg restAngle={-27} /></g>
      </g>
      <path fill="var(--xmas-reindeer-cream)"
        d="M13 -5.1 Q12.05 -2.38 11.35 .68 L10.72 -.36 Q9.95 1.45 8.8 2.95 L8.88 2.39
           Q7.6 4.32 5.3 4.88 C6.8 1.34 6.8 -3.8 8.4 -6.4Z" />
      <Scarf />
      <g transform="translate(10.1 -9.35)"><ReindeerHead /></g>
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
      <ellipse cx="-5.25" cy="-2.83" rx="1.67" ry="1.08" fill="var(--xmas-sleigh-red)" />
      <circle cx="-7" cy="-4.1" r=".82" fill="var(--xmas-reindeer-hoof)" />
      <path fill="var(--xmas-sleigh-snow)" stroke="var(--xmas-sleigh-sack)" strokeWidth=".45" strokeOpacity=".48"
        d="M-13.1 -5.4 Q-11.8 -1.1 -8.3 -2.1 Q-6.1 -3.5 -3.4 -1.5 Q-3.8 .5 -5.3 .8 Q-4.8 2.7 -7 3 Q-7.3 5.1 -9.2 4.2 Q-11 4.9 -12.2 2.3 Q-15 1.2 -13.1 -5.4Z" />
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
      <path d="M-24 8 Q-20.9 10 -17 9.7 M-10 9.8 Q-3.6 9.8 .2 8.5" stroke="var(--xmas-sleigh-gold)" strokeWidth=".9" />
      <path transform="translate(-13.6 9.2) scale(1.72)" d={STAR} fill="var(--xmas-sleigh-gold-light)" />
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
      <g transform="translate(116 4.5)" fill="var(--xmas-sleigh-gold)">
        <path className="xmas-sleigh-guide" d="M0 -3.7 C.5 -1 .7 -.8 3.1 0 Q.6 .5 0 3.7 Q-.6 .5 -3.1 0 Q-.5 -.6 0 -3.7Z" />
      </g>
    </svg>
  );
}
