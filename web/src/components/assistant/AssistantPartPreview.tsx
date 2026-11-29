import type { AssistantAppearance } from "@/api/assistant";
import { assistantPaletteStyle } from "@/lib/assistantAppearance";
import { SceneAsset } from "@/components/mascot-scene/SceneAsset";
import { ARM_PARTS, BACK_PARTS, BODY_PARTS, EYE_ASSETS, EYEWEAR_ASSETS, HEAD_PARTS, MOUTH_ASSETS, STICKER_ASSETS, type SceneAssetID } from "@/components/mascot-scene/geometry";
import "./assistant.css";

export type AssistantPart = "body" | "eyes" | "mouth" | "headwear" | "arms" | "backwear" | "eyewear" | "faceSticker";
type PartLayer = { assetID: SceneAssetID; width: number; height: number; x?: number; y?: number };
const face = (assetID: SceneAssetID): PartLayer => ({ assetID, width: 72, height: 49 });
const parts: Record<AssistantPart, { bounds: [number, number, number, number]; layers: PartLayer[] }> = {
  body: { bounds: [14, 28, 100, 88], layers: [
    { assetID: "body-shell", width: 92, height: 80, y: -5 },
    { assetID: "body-highlight", width: 90, height: 78, y: -5 },
  ] },
  eyes: { bounds: [40, 57, 48, 27], layers: [face("face-eyes")] },
  mouth: { bounds: [52, 79, 24, 20], layers: [face("face-mouth")] },
  headwear: { bounds: [48, 6, 32, 38], layers: [
    { assetID: "antenna-stem", width: 24, height: 26, y: -52.5 },
    { assetID: "antenna-root", width: 18, height: 9.5, y: -42.2 },
  ] },
  arms: { bounds: [36, 58, 56, 38], layers: [
    { assetID: "left-arm", width: 20, height: 29, x: -14 },
    { assetID: "right-arm", width: 20, height: 29, x: 14 },
  ] },
  backwear: { bounds: [20, 36, 88, 48], layers: [] },
  eyewear: { bounds: [30, 54, 68, 32], layers: [face("eyewear-goggles")] },
  faceSticker: { bounds: [33, 70, 62, 24], layers: [face("face-blush")] },
};
const classicMask: typeof parts.eyewear = {
  bounds: [26, 50, 76, 53],
  layers: [face("face-frame"), face("face-glass"), face("face-reflection")],
};

export function AssistantPartPreview({ part, appearance }: { part: AssistantPart; appearance: AssistantAppearance }) {
  let preview = parts[part];
  if (part === "body") preview = { ...preview, layers: [
    { ...preview.layers[0], assetID: BODY_PARTS[appearance.body].shell },
    { ...preview.layers[1], assetID: BODY_PARTS[appearance.body].highlight },
  ] };
  if (part === "backwear" && appearance.backwear !== "none") preview = {
    ...preview, layers: BACK_PARTS[appearance.backwear].map(wing => ({ ...wing, x: wing.x < 0 ? -18 : 18 })),
  };
  if (part === "eyes") preview = { ...preview, layers: [face(EYE_ASSETS[appearance.eyes])] };
  if (part === "mouth") preview = { ...preview, layers: [face(MOUTH_ASSETS[appearance.mouth])] };
  if (part === "faceSticker" && appearance.faceSticker !== "none") preview = { ...preview, layers: [face(STICKER_ASSETS[appearance.faceSticker])] };
  if (part === "faceSticker" && appearance.faceSticker === "beard") preview = { ...preview, bounds: [39, 74, 50, 18] };
  if (part === "arms" && appearance.arms !== "none") {
    const arm = ARM_PARTS[appearance.arms];
    const armOffset = appearance.arms === "greeting" ? 18 : 14;
    preview = { ...preview, bounds: appearance.arms === "greeting" ? [22, 60, 84, 34] : appearance.arms === "wings" ? [30, 58, 68, 38] : preview.bounds, layers: [
      { assetID: arm.left, width: arm.width, height: arm.height, x: -armOffset },
      { assetID: arm.right, width: arm.width, height: arm.height, x: armOffset },
    ] };
  }
  if (part === "headwear" && appearance.headwear !== "none" && appearance.headwear !== "antenna") {
    const head = HEAD_PARTS[appearance.headwear];
    preview = { bounds: [64 - head.width / 2 - 2, 77 + head.y - head.height / 2 - 2, head.width + 4, head.height + 4], layers: [head] };
  }
  if (part === "eyewear" && appearance.eyewear === "classic") preview = classicMask;
  if (part === "eyewear" && appearance.eyewear !== "none" && appearance.eyewear !== "classic") preview = { ...preview, layers: [face(EYEWEAR_ASSETS[appearance.eyewear])] };
  const { layers, bounds: [x, y, width, height] } = preview;
  const size = 44;
  const scale = size / Math.max(width, height);
  return <span aria-hidden="true" data-assistant-part-preview={part} data-palette={appearance.palette} style={assistantPaletteStyle(appearance)}
    className="assistant-appearance assistant-part-preview mascot-scene-prototype relative inline-block size-11 shrink-0 overflow-hidden">
    <span className="absolute size-32 origin-top-left" style={{ left: (size - width * scale) / 2 - x * scale, top: (size - height * scale) / 2 - y * scale, transform: `scale(${scale})` }}>
      {layers.map(layer => <span key={layer.assetID} data-part-asset={layer.assetID} className="absolute inset-0" style={{ transform: `translate(${layer.x ?? 0}px, ${layer.y ?? 0}px)` }}>
        <SceneAsset assetID={layer.assetID} size={{ width: layer.width, height: layer.height, depth: 0 }} />
      </span>)}
    </span>
  </span>;
}
