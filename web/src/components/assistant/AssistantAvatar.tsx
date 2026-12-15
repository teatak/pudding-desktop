import type { AssistantAppearance } from "@/api/assistant";
import { MascotSceneV1Adapter, type MascotSceneV1AdapterProps } from "@/components/mascot-scene/MascotSceneV1Adapter";
import { cn } from "@/lib/utils";
import "./assistant.css";

import { assistantPaletteStyle, DEFAULT_ASSISTANT_APPEARANCE } from "@/lib/assistantAppearance";
export { DEFAULT_ASSISTANT_APPEARANCE } from "@/lib/assistantAppearance";

export function AssistantAvatar({ appearance = DEFAULT_ASSISTANT_APPEARANCE, className, animated = false, ...pose }: {
  appearance?: AssistantAppearance;
  className?: string;
  animated?: boolean;
} & Pick<MascotSceneV1AdapterProps, "gaze" | "mood" | "headShakeSignal">) {
  return <span aria-hidden="true" data-palette={appearance.palette} style={assistantPaletteStyle(appearance)} className={cn("assistant-appearance inline-flex size-6 shrink-0", className)}>
    <MascotSceneV1Adapter className="size-full" decorations={appearance} ambientMotion={animated} pointerTracking={animated} {...pose} />
  </span>;
}

export function AssistantComposerAvatar({ appearance, mood = "idle" }: {
  appearance: AssistantAppearance;
  mood?: MascotSceneV1AdapterProps["mood"];
}) {
  return <span className="pudding-composer-mascot-anchor">
    <AssistantAvatar appearance={appearance} className="size-full" animated mood={mood}
      gaze={mood === "error" ? { type: "center" } : undefined}
      headShakeSignal={mood === "error" ? 1 : 0} />
  </span>;
}

export function AssistantIcon({ appearance }: { appearance?: AssistantAppearance }) {
  return <span aria-hidden="true" className="relative flex size-4 shrink-0 items-center justify-center">
    <AssistantAvatar appearance={appearance} className="pointer-events-none absolute size-[22px] -translate-y-0.5" />
  </span>;
}
