import { DEFAULT_ASSISTANT_APPEARANCE, sameAssistantAppearance, type AssistantAppearance } from "./assistantAppearance";
import type { LiveProvider } from "@/api/assistantLive";
import { voiceGender } from "./liveVoices";
import { CHRISTMAS_APPEARANCE, HALLOWEEN_APPEARANCE, SPRING_FESTIVAL_APPEARANCE } from "./assistantSeasonal";

const defaultVoice = "Achird";

export const assistantLooks = [
  { id: "default", voice: defaultVoice, appearance: DEFAULT_ASSISTANT_APPEARANCE },
  { id: "kitten", voice: "Leda", appearance: { version: 1, palette: "apricot", body: "cat", eyes: "curved", mouth: "mew", headwear: "bow", arms: "short", backwear: "none", eyewear: "none", faceSticker: "blush" } },
  { id: "bookworm", voice: "Vindemiatrix", appearance: { version: 1, palette: "mint", body: "round", eyes: "classic", mouth: "smile", headwear: "none", arms: "short", backwear: "none", eyewear: "glasses", faceSticker: "freckles" } },
  { id: "explorer", voice: "Puck", appearance: { version: 1, palette: "blue", body: "hexagon", eyes: "classic", mouth: "grin", headwear: "beacon", arms: "orb", backwear: "none", eyewear: "goggles", faceSticker: "stars" } },
  { id: "springFestival", voice: "Sadachbia", appearance: SPRING_FESTIVAL_APPEARANCE },
  { id: "christmas", voice: "Sadaltager", appearance: CHRISTMAS_APPEARANCE },
  { id: "halloween", voice: "Algenib", appearance: HALLOWEEN_APPEARANCE },
] as const satisfies readonly { id: string; voice: string; appearance: AssistantAppearance }[];

export function appearanceVoice(appearance: AssistantAppearance, provider: LiveProvider = "google") {
  const { openaiVoice, voice, ...look } = appearance;
  const gemini = voice || assistantLooks.find(preset => sameAssistantAppearance(preset.appearance, look))?.voice || defaultVoice;
  if (provider === "google") return gemini;
  return openaiVoice || (voiceGender[gemini] === "female" ? "bailin" : "tanyang");
}
