export function ProjectStartIllustration() {
  return (
    <svg
      aria-hidden="true"
      className="h-20 w-28 text-foreground"
      fill="none"
      viewBox="0 0 112 80"
    >
      {/* Subtle back sheet outline for light depth */}
      <rect
        height="50"
        rx="9"
        stroke="currentColor"
        strokeDasharray="3 3"
        strokeOpacity="0.14"
        strokeWidth="1.2"
        width="68"
        x="28"
        y="9"
      />
      {/* Main code document frame */}
      <rect
        fill="var(--workspace-panel-background, var(--background))"
        height="54"
        rx="10"
        stroke="currentColor"
        strokeOpacity="0.22"
        strokeWidth="1.25"
        width="74"
        x="16"
        y="17"
      />
      {/* Window header divider */}
      <line
        stroke="currentColor"
        strokeOpacity="0.12"
        strokeWidth="1"
        x1="16.5"
        x2="89.5"
        y1="30"
        y2="30"
      />
      {/* Header dots & filename hint */}
      <circle cx="24" cy="23.5" fill="currentColor" fillOpacity="0.24" r="1.25" />
      <circle cx="29" cy="23.5" fill="currentColor" fillOpacity="0.16" r="1.25" />
      <circle cx="34" cy="23.5" fill="currentColor" fillOpacity="0.12" r="1.25" />
      <line
        stroke="currentColor"
        strokeLinecap="round"
        strokeOpacity="0.14"
        strokeWidth="1.75"
        x1="44"
        x2="62"
        y1="23.5"
        y2="23.5"
      />
      {/* Line-number gutter divider */}
      <line
        stroke="currentColor"
        strokeOpacity="0.1"
        strokeWidth="1"
        x1="32"
        x2="32"
        y1="30"
        y2="70.5"
      />
      {/* Gutter ticks */}
      <line stroke="currentColor" strokeLinecap="round" strokeOpacity="0.15" strokeWidth="1.5" x1="22.5" x2="26.5" y1="39" y2="39" />
      <line stroke="currentColor" strokeLinecap="round" strokeOpacity="0.15" strokeWidth="1.5" x1="22.5" x2="26.5" y1="47" y2="47" />
      <line stroke="currentColor" strokeLinecap="round" strokeOpacity="0.15" strokeWidth="1.5" x1="22.5" x2="26.5" y1="55" y2="55" />
      <line stroke="currentColor" strokeLinecap="round" strokeOpacity="0.15" strokeWidth="1.5" x1="22.5" x2="26.5" y1="63" y2="63" />
      {/* Code contour lines */}
      <line stroke="currentColor" strokeLinecap="round" strokeOpacity="0.28" strokeWidth="1.75" x1="39" x2="60" y1="39" y2="39" />
      <line stroke="currentColor" strokeLinecap="round" strokeOpacity="0.18" strokeWidth="1.75" x1="45" x2="77" y1="47" y2="47" />
      <line stroke="currentColor" strokeLinecap="round" strokeOpacity="0.22" strokeWidth="1.75" x1="45" x2="67" y1="55" y2="55" />
      <line stroke="currentColor" strokeLinecap="round" strokeOpacity="0.14" strokeWidth="1.75" x1="39" x2="53" y1="63" y2="63" />
    </svg>
  );
}
