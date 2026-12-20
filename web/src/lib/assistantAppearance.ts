import { z } from "zod";
import type { CSSProperties } from "react";

// Desktop owns the available parts and their format. Core persists this JSON unchanged.
export const assistantAppearance = z.object({
  version: z.literal(1),
  voice: z.string().optional(),
  openaiVoice: z.string().optional(),
  palette: z.enum(["original", "apricot", "coffee", "gold", "crimson", "coral", "orange", "yellow", "emerald", "mint", "teal", "blue", "rose", "lavender", "violet", "custom"]),
  customColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  body: z.enum(["classic", "round", "square", "pudding", "hexagon", "cat", "devil", "plump"]),
  eyes: z.enum(["classic", "curved", "dots", "wink", "sleepy", "mischief", "jolly"]),
  mouth: z.enum(["classic", "smile", "surprised", "grin", "mew", "fangs", "laugh"]),
  headwear: z.enum(["none", "antenna", "hat", "beacon", "crown", "bow", "horns", "santa", "tang"]),
  arms: z.enum(["none", "classic", "short", "orb", "mitten", "claw", "wings", "santa", "greeting"]),
  backwear: z.enum(["none", "wings"]).default("none"),
  eyewear: z.enum(["none", "classic", "goggles", "glasses", "sunglasses", "domino", "halfmoon"]),
  faceSticker: z.enum(["none", "blush", "freckles", "stars", "hearts", "lightning", "flames", "beard", "papercut"]),
}).passthrough().overwrite(appearance => appearance.arms === "wings"
  ? { ...appearance, arms: "claw", backwear: "wings" }
  : appearance).refine(appearance => appearance.palette !== "custom" || appearance.customColor !== undefined, {
  path: ["customColor"], message: "A custom palette requires a color",
});
export type AssistantAppearance = z.infer<typeof assistantAppearance>;

export function assistantPaletteStyle(appearance: AssistantAppearance): CSSProperties | undefined {
  return appearance.palette === "custom" ? { "--mascot-body": appearance.customColor } as CSSProperties : undefined;
}

export const DEFAULT_ASSISTANT_APPEARANCE: AssistantAppearance = {
  version: 1, palette: "gold", body: "pudding", eyes: "classic", mouth: "smile",
  headwear: "antenna", arms: "short", backwear: "none", eyewear: "classic", faceSticker: "blush",
};

// JSON object key order does not change an outfit, including client extension fields.
export function sameAssistantAppearance(left: AssistantAppearance, right: AssistantAppearance) {
  const canonical = (appearance: AssistantAppearance) => JSON.stringify(appearance, (_key, value) =>
    value && typeof value === "object" && !Array.isArray(value)
      ? Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]])) : value);
  return canonical(left) === canonical(right);
}
