import { useId, type CSSProperties, type ReactNode } from "react";

import {
  ARM_PARTS,
  HEAD_TANG_ASSET_ID,
  LEFT_GREETING_ARM_ASSET_ID,
  RIGHT_GREETING_ARM_ASSET_ID,
  FACE_PAPERCUT_ASSET_ID,
  BODY_PLUMP_ASSET_ID,
  BODY_PLUMP_HIGHLIGHT_ASSET_ID,
  FACE_JOLLY_EYES_ASSET_ID,
  FACE_LAUGH_MOUTH_ASSET_ID,
  HEAD_SANTA_ASSET_ID,
  LEFT_SANTA_ARM_ASSET_ID,
  RIGHT_SANTA_ARM_ASSET_ID,
  EYEWEAR_HALFMOON_ASSET_ID,
  FACE_BEARD_ASSET_ID,
  BODY_PLUMP_PATH,
  BODY_PLUMP_HIGHLIGHT_PATH,
  FACE_WINK_EYES_ASSET_ID,
  FACE_SLEEPY_EYES_ASSET_ID,
  FACE_GRIN_MOUTH_ASSET_ID,
  FACE_MEW_MOUTH_ASSET_ID,
  HEAD_CROWN_ASSET_ID,
  HEAD_BOW_ASSET_ID,
  LEFT_MITTEN_ARM_ASSET_ID,
  RIGHT_MITTEN_ARM_ASSET_ID,
  LEFT_CLAW_ARM_ASSET_ID,
  RIGHT_CLAW_ARM_ASSET_ID,
  EYEWEAR_GLASSES_ASSET_ID,
  EYEWEAR_SUNGLASSES_ASSET_ID,
  FACE_HEARTS_ASSET_ID,
  FACE_LIGHTNING_ASSET_ID,
  BODY_DEVIL_ASSET_ID,
  BODY_DEVIL_HIGHLIGHT_ASSET_ID,
  LEFT_BACK_WING_ASSET_ID,
  RIGHT_BACK_WING_ASSET_ID,
  FACE_MISCHIEF_EYES_ASSET_ID,
  FACE_FANGS_MOUTH_ASSET_ID,
  HEAD_HORNS_ASSET_ID,
  LEFT_WINGS_ARM_ASSET_ID,
  RIGHT_WINGS_ARM_ASSET_ID,
  EYEWEAR_DOMINO_ASSET_ID,
  FACE_FLAMES_ASSET_ID,
  BODY_DEVIL_PATH,
  BODY_DEVIL_HIGHLIGHT_PATH,
  ANTENNA_ROOT_ASSET_ID,
  ANTENNA_ROOT_PATH,
  ANTENNA_ROOT_VIEW_BOX,
  ANTENNA_STEM_ASSET_ID,
  ANTENNA_STEM_PATH,
  ANTENNA_STEM_VIEW_BOX,
  ANTENNA_TIP_CENTER,
  BODY_HIGHLIGHT_ASSET_ID,
  BODY_METAL_HIGHLIGHT_PATH,
  BODY_SHELL_ASSET_ID,
  BODY_SHELL_PATH,
  BODY_SHELL_VIEW_BOX,
  BODY_ROUND_ASSET_ID,
  BODY_ROUND_HIGHLIGHT_ASSET_ID,
  BODY_ROUND_PATH,
  BODY_ROUND_HIGHLIGHT_PATH,
  BODY_SQUARE_ASSET_ID,
  BODY_SQUARE_HIGHLIGHT_ASSET_ID,
  BODY_SQUARE_PATH,
  BODY_SQUARE_HIGHLIGHT_PATH,
  BODY_PUDDING_ASSET_ID,
  BODY_PUDDING_HIGHLIGHT_ASSET_ID,
  BODY_PUDDING_PATH,
  BODY_PUDDING_HIGHLIGHT_PATH,
  BODY_HEXAGON_ASSET_ID,
  BODY_HEXAGON_HIGHLIGHT_ASSET_ID,
  BODY_HEXAGON_PATH,
  BODY_HEXAGON_HIGHLIGHT_PATH,
  BODY_CAT_ASSET_ID,
  BODY_CAT_HIGHLIGHT_ASSET_ID,
  BODY_CAT_PATH,
  BODY_CAT_HIGHLIGHT_PATH,
  LEFT_ARM_ASSET_ID,
  FACE_FRAME_ASSET_ID,
  FACE_FRAME_VIEW_BOX,
  FACE_EYES_ASSET_ID,
  FACE_THINKING_EYES_ASSET_ID,
  FACE_ERROR_EYES_ASSET_ID,
  FACE_ERROR_MOUTH_ASSET_ID,
  FACE_CURVED_EYES_ASSET_ID,
  FACE_DOT_EYES_ASSET_ID,
  FACE_SMILE_MOUTH_ASSET_ID,
  FACE_SURPRISED_MOUTH_ASSET_ID,
  HEAD_HAT_ASSET_ID,
  HEAD_BEACON_ASSET_ID,
  LEFT_SHORT_ARM_ASSET_ID,
  RIGHT_SHORT_ARM_ASSET_ID,
  LEFT_ORB_ARM_ASSET_ID,
  RIGHT_ORB_ARM_ASSET_ID,
  FACE_FRECKLES_ASSET_ID,
  FACE_STARS_ASSET_ID,
  FACE_GLASS_ASSET_ID,
  EYEWEAR_GOGGLES_ASSET_ID,
  FACE_MOUTH_ASSET_ID,
  FACE_BLUSH_ASSET_ID,
  FACE_REFLECTION_ASSET_ID,
  FACE_SCREEN_GROOVE_TRANSFORM,
  FACE_SCREEN_INSET_TRANSFORM,
  FACE_SCREEN_PATH,
  MOUTH_PATH,
  RIGHT_ARM_ASSET_ID,
  type SceneAssetID,
} from "./geometry";
import { SCENE_ORIGIN, type SceneLayerSize } from "./scene";

type SceneAssetProps = {
  assetID: SceneAssetID;
  size: SceneLayerSize;
};

const SHELL_OUTLINE_WIDTH = 1.6;
const ANTENNA_STEM_INNER_WIDTH = 2.6;
const ANTENNA_TIP_INNER_RADIUS = 4.6;

function antennaOuterStrokeWidth(innerWidth: number) {
  return innerWidth + SHELL_OUTLINE_WIDTH * 2;
}

function antennaOuterRadius(innerRadius: number) {
  return innerRadius + SHELL_OUTLINE_WIDTH;
}

export function SceneAsset({ assetID, size }: SceneAssetProps) {
  switch (assetID) {
    case HEAD_TANG_ASSET_ID: return <TangHatAsset size={size} />;
    case FACE_PAPERCUT_ASSET_ID: return <FaceVariantAsset size={size} variant="papercut" />;
    case LEFT_GREETING_ARM_ASSET_ID:
    case RIGHT_GREETING_ARM_ASSET_ID: return <GreetingArmAsset size={size} right={assetID === RIGHT_GREETING_ARM_ASSET_ID} />;
    case BODY_PLUMP_ASSET_ID: return <BodyShellAsset size={size} path={BODY_PLUMP_PATH} />;
    case BODY_PLUMP_HIGHLIGHT_ASSET_ID: return <BodyHighlightAsset size={size} path={BODY_PLUMP_HIGHLIGHT_PATH} />;
    case FACE_JOLLY_EYES_ASSET_ID: return <SantaFaceAsset size={size} variant="jolly" />;
    case FACE_LAUGH_MOUTH_ASSET_ID: return <SantaFaceAsset size={size} variant="laugh" />;
    case FACE_BEARD_ASSET_ID: return <SantaFaceAsset size={size} variant="beard" />;
    case HEAD_SANTA_ASSET_ID: return <SantaHatAsset size={size} />;
    case LEFT_SANTA_ARM_ASSET_ID:
    case RIGHT_SANTA_ARM_ASSET_ID: return <SantaMittenAsset size={size} right={assetID === RIGHT_SANTA_ARM_ASSET_ID} />;
    case EYEWEAR_HALFMOON_ASSET_ID: return <SantaFaceAsset size={size} variant="halfmoon" />;
    case BODY_DEVIL_ASSET_ID:
      return <BodyShellAsset size={size} path={BODY_DEVIL_PATH} />;
    case BODY_DEVIL_HIGHLIGHT_ASSET_ID:
      return <BodyHighlightAsset size={size} path={BODY_DEVIL_HIGHLIGHT_PATH} />;
    case FACE_MISCHIEF_EYES_ASSET_ID:
      return <FaceVariantAsset size={size} variant="mischief" />;
    case FACE_FANGS_MOUTH_ASSET_ID:
      return <FaceVariantAsset size={size} variant="fangs" />;
    case FACE_FLAMES_ASSET_ID:
      return <FaceVariantAsset size={size} variant="flames" />;
    case HEAD_HORNS_ASSET_ID:
      return <DevilHornsAsset size={size} />;
    case LEFT_WINGS_ARM_ASSET_ID:
    case RIGHT_WINGS_ARM_ASSET_ID:
    case LEFT_BACK_WING_ASSET_ID:
    case RIGHT_BACK_WING_ASSET_ID:
      return <BatWingAsset size={size} right={assetID === RIGHT_WINGS_ARM_ASSET_ID || assetID === RIGHT_BACK_WING_ASSET_ID} />;
    case EYEWEAR_DOMINO_ASSET_ID:
      return <DevilMaskAsset size={size} />;
    case FACE_WINK_EYES_ASSET_ID:
      return <FaceVariantAsset size={size} variant="wink" />;
    case FACE_SLEEPY_EYES_ASSET_ID:
      return <FaceVariantAsset size={size} variant="sleepy" />;
    case FACE_GRIN_MOUTH_ASSET_ID:
      return <FaceVariantAsset size={size} variant="grin" />;
    case FACE_MEW_MOUTH_ASSET_ID:
      return <FaceVariantAsset size={size} variant="mew" />;
    case HEAD_CROWN_ASSET_ID:
      return <ExtraHeadwearAsset size={size} variant="crown" />;
    case HEAD_BOW_ASSET_ID:
      return <ExtraHeadwearAsset size={size} variant="bow" />;
    case LEFT_MITTEN_ARM_ASSET_ID:
    case RIGHT_MITTEN_ARM_ASSET_ID:
      return <ArmAsset size={size} variant="mitten" right={assetID === RIGHT_MITTEN_ARM_ASSET_ID} />;
    case LEFT_CLAW_ARM_ASSET_ID:
    case RIGHT_CLAW_ARM_ASSET_ID:
      return <ArmAsset size={size} variant="claw" right={assetID === RIGHT_CLAW_ARM_ASSET_ID} />;
    case EYEWEAR_GLASSES_ASSET_ID:
      return <GlassesAsset size={size} dark={false} />;
    case EYEWEAR_SUNGLASSES_ASSET_ID:
      return <GlassesAsset size={size} dark={true} />;
    case FACE_HEARTS_ASSET_ID:
      return <FaceVariantAsset size={size} variant="hearts" />;
    case FACE_LIGHTNING_ASSET_ID:
      return <FaceVariantAsset size={size} variant="lightning" />;

    case BODY_SHELL_ASSET_ID:
      return <BodyShellAsset size={size} />;
    case BODY_HIGHLIGHT_ASSET_ID:
      return <BodyHighlightAsset size={size} />;
    case BODY_ROUND_ASSET_ID:
      return <BodyShellAsset size={size} path={BODY_ROUND_PATH} />;
    case BODY_ROUND_HIGHLIGHT_ASSET_ID:
      return <BodyHighlightAsset size={size} path={BODY_ROUND_HIGHLIGHT_PATH} />;
    case BODY_SQUARE_ASSET_ID:
      return <BodyShellAsset size={size} path={BODY_SQUARE_PATH} />;
    case BODY_SQUARE_HIGHLIGHT_ASSET_ID:
      return <BodyHighlightAsset size={size} path={BODY_SQUARE_HIGHLIGHT_PATH} />;
    case BODY_PUDDING_ASSET_ID:
      return <BodyShellAsset size={size} path={BODY_PUDDING_PATH} />;
    case BODY_PUDDING_HIGHLIGHT_ASSET_ID:
      return <BodyHighlightAsset size={size} path={BODY_PUDDING_HIGHLIGHT_PATH} />;
    case BODY_HEXAGON_ASSET_ID:
      return <BodyShellAsset size={size} path={BODY_HEXAGON_PATH} />;
    case BODY_HEXAGON_HIGHLIGHT_ASSET_ID:
      return <BodyHighlightAsset size={size} path={BODY_HEXAGON_HIGHLIGHT_PATH} />;
    case BODY_CAT_ASSET_ID:
      return <BodyShellAsset size={size} path={BODY_CAT_PATH}>
        <path d="M28 55 Q27 47 28 39 Q29 37 31 39 L41 47 Q33 50 28 55 M100 55 Q101 47 100 39 Q99 37 97 39 L87 47 Q95 50 100 55" fill="var(--mascot-blush)" opacity="0.75" />
      </BodyShellAsset>;
    case BODY_CAT_HIGHLIGHT_ASSET_ID:
      return <BodyHighlightAsset size={size} path={BODY_CAT_HIGHLIGHT_PATH} />;
    case LEFT_ARM_ASSET_ID:
    case RIGHT_ARM_ASSET_ID:
      return <ArmAsset size={size} variant="classic" right={assetID === RIGHT_ARM_ASSET_ID} />;
    case ANTENNA_STEM_ASSET_ID:
      return <AntennaStemAsset size={size} />;
    case ANTENNA_ROOT_ASSET_ID:
      return <AntennaRootAsset size={size} />;
    case FACE_FRAME_ASSET_ID:
      return <FaceFrameAsset size={size} />;
    case FACE_GLASS_ASSET_ID:
      return <FaceGlassAsset size={size} />;
    case EYEWEAR_GOGGLES_ASSET_ID:
      return <EyewearGogglesAsset size={size} />;
    case FACE_EYES_ASSET_ID:
      return <FaceVariantAsset size={size} variant="eyes" />;
    case FACE_THINKING_EYES_ASSET_ID:
      return <FaceThinkingEyesAsset size={size} />;
    case FACE_MOUTH_ASSET_ID:
      return <FaceVariantAsset size={size} variant="mouth" />;
    case FACE_BLUSH_ASSET_ID:
      return <FaceVariantAsset size={size} variant="blush" />;
    case FACE_REFLECTION_ASSET_ID:
      return <FaceReflectionAsset size={size} />;
    case FACE_ERROR_EYES_ASSET_ID:
      return <FaceErrorEyesAsset size={size} />;
    case FACE_ERROR_MOUTH_ASSET_ID:
      return <FaceErrorMouthAsset size={size} />;
    case FACE_CURVED_EYES_ASSET_ID:
      return <FaceVariantAsset size={size} variant="curved" />;
    case FACE_DOT_EYES_ASSET_ID:
      return <FaceVariantAsset size={size} variant="dots" />;
    case FACE_SMILE_MOUTH_ASSET_ID:
      return <FaceVariantAsset size={size} variant="smile" />;
    case FACE_SURPRISED_MOUTH_ASSET_ID:
      return <FaceVariantAsset size={size} variant="surprised" />;
    case FACE_FRECKLES_ASSET_ID:
      return <FaceVariantAsset size={size} variant="freckles" />;
    case FACE_STARS_ASSET_ID:
      return <FaceVariantAsset size={size} variant="stars" />;
    case HEAD_HAT_ASSET_ID:
      return <HeadwearAsset size={size} variant="hat" />;
    case HEAD_BEACON_ASSET_ID:
      return <HeadwearAsset size={size} variant="beacon" />;
    case LEFT_SHORT_ARM_ASSET_ID:
    case RIGHT_SHORT_ARM_ASSET_ID:
      return <ArmAsset size={size} variant="short" right={assetID === RIGHT_SHORT_ARM_ASSET_ID} />;
    case LEFT_ORB_ARM_ASSET_ID:
    case RIGHT_ORB_ARM_ASSET_ID:
      return <ArmAsset size={size} variant="orb" right={assetID === RIGHT_ORB_ARM_ASSET_ID} />;
  }
}

function OpenEye({ x }: { x: number }) {
  return <g transform={`translate(${x} 69.5)`}>
    <ellipse rx="5.5" ry="6.9" fill="var(--mascot-feature-outline)" />
    <circle cx="-1.7" cy="-2.5" r="1.9" fill="white" />
    <circle cx="1.9" cy="2.9" r="0.95" fill="white" opacity="0.45" />
  </g>;
}

function Cheeks({ children, y = 85.5 }: { children: ReactNode; y?: number }) {
  return <>
    <g transform={`translate(41 ${y})`}>{children}</g>
    <g transform={`translate(87 ${y})`}>{children}</g>
  </>;
}

const faceArtwork = {
  eyes: <><OpenEye x={51} /><OpenEye x={77} /></>,
  curved: <path d="M45 71 C48 64 54 64 57 71 M71 71 C74 64 80 64 83 71" fill="none" stroke="var(--mascot-feature-outline)" strokeWidth="3.4" strokeLinecap="round" />,
  dots: <g fill="var(--mascot-feature-outline)">
    <circle cx="51" cy="70" r="4.1" /><circle cx="77" cy="70" r="4.1" />
    <g fill="white"><circle cx="49.8" cy="68.5" r="1.1" /><circle cx="75.8" cy="68.5" r="1.1" /></g>
  </g>,
  wink: <>
    <OpenEye x={51} />
    <path d="M81 65 Q75 67 72 70 Q77 70 82 73.5" fill="none" stroke="var(--mascot-feature-outline)" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
  </>,
  sleepy: <g fill="var(--mascot-feature-outline)">
    <path d="M45 68 H57 Q57 76 51 76 Q45 76 45 68 M71 68 H83 Q83 76 77 76 Q71 76 71 68" />
    <path d="M44 68 Q51 67 58 68 M70 68 Q77 67 84 68" fill="none" stroke="var(--mascot-feature-outline)" strokeWidth="2.6" strokeLinecap="round" />
    <g fill="white"><circle cx="49" cy="70.5" r="1.2" /><circle cx="75" cy="70.5" r="1.2" /></g>
  </g>,
  mischief: <>
    <path d="M44 64 Q51 64 58.5 68 C59 80 43 79 44 64 Z M84 64 Q77 64 69.5 68 C69 80 85 79 84 64 Z" fill="#fffaf2" stroke="var(--mascot-feature-outline)" strokeWidth="1.4" strokeLinejoin="round" />
    <g fill="var(--mascot-feature-outline)"><ellipse cx="52" cy="70.5" rx="3.6" ry="4.7" /><ellipse cx="76" cy="70.5" rx="3.6" ry="4.7" /></g>
    <g fill="white"><circle cx="51" cy="69" r="1.3" /><circle cx="75" cy="69" r="1.3" /></g>
  </>,

  mouth: <g fill="none" strokeLinecap="round">
    <path d={MOUTH_PATH} stroke="var(--mascot-feature-outline)" strokeWidth="5.6" />
    <path d={MOUTH_PATH} stroke="#fffaf2" strokeWidth="2.6" />
  </g>,
  smile: <path d="M57.5 86.5 C60 93 68 93 70.5 86.5" fill="none" stroke="var(--mascot-feature-outline)" strokeWidth="2.8" strokeLinecap="round" />,
  surprised: <g>
    <ellipse cx="64" cy="89" rx="4.8" ry="6" fill="var(--mascot-feature-outline)" />
    <path d="M61 91.5 Q64 89 67 91.5 Q64 95.5 61 91.5" fill="var(--mascot-accessory-red-light)" />
  </g>,
  grin: <g>
    <path d="M54 84 Q64 87 74 84 C73 98 55 98 54 84 Z" fill="white" stroke="var(--mascot-feature-outline)" strokeWidth="2" strokeLinejoin="round" />
    <path d="M56 88 Q64 91 72 88" fill="none" stroke="var(--mascot-feature-outline)" strokeOpacity="0.45" strokeWidth="1.2" />
  </g>,
  mew: <path d="M54.5 87 C55 94 63 94 64 86.5 C65 94 73 94 73.5 87" fill="none" stroke="var(--mascot-feature-outline)" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />,
  fangs: <g strokeLinejoin="round">
    <path d="M53.5 84 Q64 88 74.5 84 C73 98 55 98 53.5 84 Z" fill="var(--mascot-feature-outline)" stroke="var(--mascot-feature-outline)" strokeWidth="1.5" />
    <path d="M56 85.7 L61.5 87 L59 91.5 Z M72 85.7 L66.5 87 L69 91.5 Z" fill="#fffaf2" />
    <path d="M60 92.5 Q64 89 68 92.5 Q64 95.5 60 92.5" fill="var(--mascot-accessory-red-light)" />
  </g>,

  blush: <Cheeks y={84}>
    <ellipse rx="4.8" ry="3.4" fill="var(--mascot-blush)" />
    <ellipse cx="-1.6" cy="-1" rx="1.35" ry="0.85" fill="white" opacity="0.6" />
  </Cheeks>,
  freckles: <Cheeks y={84}>
    <g fill="var(--mascot-freckles)">
      <circle cx="-3" cy="-1.8" r="1.45" /><circle cx="3" cy="-1.8" r="1.45" /><circle cy="2.3" r="1.45" />
    </g>
  </Cheeks>,
  stars: <Cheeks>
    <path d="M0 -4.8 L1.7 -1.9 L5.5 -1.3 L2.7 1.3 L3.4 5 L0 3.2 L-3.4 5 L-2.7 1.3 L-5.5 -1.3 L-1.7 -1.9 Z" fill="var(--mascot-sticker-star)" stroke="var(--mascot-sticker-star-outline)" strokeWidth="1" strokeLinejoin="round" />
    <path d="M-2 0 L0 -1" stroke="#fff7dc" strokeWidth="1.3" strokeLinecap="round" />
  </Cheeks>,
  hearts: <Cheeks>
    <path d="M0 5 C-10 -1 -4 -8 0 -3 C4 -8 10 -1 0 5 Z" fill="var(--mascot-accessory-red-light)" stroke="var(--mascot-accessory-red-outline)" strokeWidth="0.85" strokeLinejoin="round" />
    <path d="M-3.7 -1 Q-3.7 -2.5 -2.3 -2.5" fill="none" stroke="white" strokeLinecap="round" />
  </Cheeks>,
  lightning: <Cheeks>
    <path d="M-1.5 -5.5 H4 L0.5 -0.7 H4 L-3 6 L-1.2 1.4 H-4.4 Z" fill="var(--mascot-sticker-star)" stroke="var(--mascot-sticker-star-outline)" strokeWidth="1" strokeLinejoin="round" />
    <path d="M-1 -3.6 L-2 -1.5" stroke="#fff7dc" strokeLinecap="round" />
  </Cheeks>,
  flames: <Cheeks>
    <path d="M0 -5 Q4 -2 3 0 Q4 0 4 -2 C10 7 -7 8 -4 -2 Q-3 0 -2 0 Q-3 -3 0 -5 Z" fill="var(--mascot-accessory-red)" stroke="var(--mascot-accessory-red-outline)" strokeWidth="0.9" strokeLinejoin="round" />
    <path d="M0 -1 C6 5 -5 5 0 -1" fill="var(--mascot-sticker-star)" />
  </Cheeks>,
  papercut: <Cheeks>
    <path d="M0 -5.4 L5.4 0 L0 5.4 L-5.4 0 Z" fill="var(--mascot-accessory-red)" stroke="var(--mascot-accessory-red-outline)" strokeWidth="0.85" strokeLinejoin="round" />
    <path d="M0 -3.5 Q0.8 -0.8 3.5 0 Q0.8 0.8 0 3.5 Q-0.8 0.8 -3.5 0 Q-0.8 -0.8 0 -3.5 Z" fill="#ffe29a" />
  </Cheeks>,
};

function FaceVariantAsset({ size, variant }: { size: SceneLayerSize; variant: keyof typeof faceArtwork }) {
  return <svg className="mascot-scene-asset" focusable="false" preserveAspectRatio="none" style={getAssetStyle(size)} viewBox={FACE_FRAME_VIEW_BOX}>
    {faceArtwork[variant]}
  </svg>;
}

function HeadwearAsset({ size, variant }: { size: SceneLayerSize; variant: "hat" | "beacon" }) {
  return <svg className="mascot-scene-asset" focusable="false" preserveAspectRatio="none" style={getAssetStyle(size)} viewBox={variant === "hat" ? "0 0 48 26" : "0 0 24 28"}>
    {variant === "hat" ? <g stroke="var(--mascot-accessory-red-outline)" strokeWidth="1.5" strokeLinejoin="round">
      <path d="M8 19 L10 6 Q10 3 14 3 Q24 1 34 3 Q38 3 38 6 L40 19 Z" fill="var(--mascot-accessory-red)" />
      <path d="M9 12 Q24 10 39 12 L40 19 H8 Z" fill="var(--mascot-hat-band)" />
      <rect x="28" y="11" width="7" height="6" rx="1.8" fill="var(--mascot-sticker-star)" strokeWidth="1" />
      <path d="M5 17 Q24 14 43 17 C48 18 47 23 42 23 Q24 25 6 23 C1 23 0 18 5 17 Z" fill="var(--mascot-accessory-red-light)" />
      <path d="M14 7 Q18 5.5 23 5.5 M6 20 L14 19" fill="none" stroke="white" strokeOpacity="0.56" strokeWidth="1.8" strokeLinecap="round" />
    </g> : <g strokeWidth="1.5">
      <path d="M3.5 23 V11 A8.5 8.5 0 0 1 20.5 11 V23 Z" fill="var(--mascot-beacon)" stroke="var(--mascot-beacon-outline)" />
      <path d="M5 20 Q12 8 19 20 Z" fill="#fff4b1" />
      <path d="M7 12 Q7 7 12 6" fill="none" stroke="white" strokeOpacity="0.8" strokeWidth="2.3" strokeLinecap="round" />
      <rect x="1.5" y="20" width="21" height="6.5" rx="3" fill="var(--mascot-body-metal-top)" stroke="var(--mascot-shell-outline)" />
      <path d="M7 23 H17" stroke="var(--mascot-shell-outline)" strokeLinecap="round" />
    </g>}
  </svg>;
}

function ExtraHeadwearAsset({ size, variant }: { size: SceneLayerSize; variant: "crown" | "bow" }) {
  return <svg className="mascot-scene-asset" focusable="false" preserveAspectRatio="none" style={getAssetStyle(size)} viewBox={variant === "crown" ? "0 0 44 26" : "0 0 44 24"}>
    {variant === "crown" ? <g fill="var(--mascot-sticker-star)" stroke="var(--mascot-sticker-star-outline)" strokeWidth="1.4" strokeLinejoin="round">
      <path d="M6 21 L3 7 Q3 5 5 6 L13 11 L20 3 Q22 1 24 3 L31 11 L39 6 Q41 5 41 7 L38 21 Z" />
      <path d="M7 9 L9 16 M19 10 L22 6" stroke="#fff6c6" strokeWidth="2" strokeLinecap="round" />
      <path d="M22 10 L26 14 L22 18 L18 14 Z" fill="var(--mascot-accessory-red-light)" stroke="var(--mascot-accessory-red-outline)" strokeWidth="1" />
      <path d="M7 19 Q22 17 37 19 C41 19 41 25 37 24 Q22 23 7 24 C3 25 3 19 7 19 Z" />
      <path d="M9 21 L17 20.5" stroke="#fff6c6" strokeLinecap="round" />
    </g> : <g fill="var(--mascot-accessory-red-light)" stroke="var(--mascot-accessory-red-outline)" strokeWidth="1.5" strokeLinejoin="round">
      <path d="M21 9 C15 5 7 -1 4 4 C1 9 1 19 5 21 Q9 24 21 15 Z M23 9 C29 5 37 -1 40 4 C43 9 43 19 39 21 Q35 24 23 15 Z" />
      <path d="M8 9 L20 11 V14 L8 16 L14 12 Z M36 9 L24 11 V14 L36 16 L30 12 Z" fill="var(--mascot-accessory-red-outline)" fillOpacity="0.56" stroke="none" />
      <rect x="17" y="6.5" width="10" height="12" rx="4.5" fill="var(--mascot-accessory-red)" />
      <path d="M6 8 Q6 4 10 6 M20 11 Q20 9 22 9 M33 6 Q38 4 38 8" fill="none" stroke="white" strokeOpacity="0.56" strokeWidth="1.8" strokeLinecap="round" />
    </g>}
  </svg>;
}

function DevilHornsAsset({ size }: { size: SceneLayerSize }) {
  return <svg className="mascot-scene-asset" focusable="false" preserveAspectRatio="none" style={getAssetStyle(size)} viewBox="0 0 72 30">
    {[false, true].map(right => <g key={String(right)} transform={right ? "translate(72 0) scale(-1 1)" : undefined} strokeLinecap="round">
      <path d="M8 27 C3 20 3 12 6 5 Q7 3 8 6 Q12 16 23 21 C28 26 12 31 8 27 Z" fill="var(--mascot-accessory-black)" stroke="var(--mascot-accessory-black-edge)" strokeWidth="1.4" />
      <path d="M8 12 Q8 16 11 19" stroke="var(--mascot-accessory-black-edge)" strokeWidth="2" fill="none" />
      <path d="M9 24 Q15 25 21 22" stroke="var(--mascot-accessory-red-light)" strokeWidth="2" fill="none" />
    </g>)}
  </svg>;
}

function BatWingAsset({ size, right }: { size: SceneLayerSize; right: boolean }) {
  return <svg className="mascot-scene-asset" focusable="false" preserveAspectRatio="none" style={getAssetStyle(size)} viewBox="0 0 42 38">
    <g transform={right ? "translate(42 0) scale(-1 1)" : undefined} stroke="var(--mascot-accessory-black-edge)" strokeWidth="1.5" strokeLinejoin="round">
      <path d="M39 23 C30 9 19 3 2 2 Q8 11 2 21 Q12 17 14 28 Q22 22 27 33 Q33 28 40 35 Z" fill="var(--mascot-accessory-black)" />
      <path d="M6 6 Q20 8 28 20 M7 6 Q14 13 14 24" fill="none" strokeLinecap="round" strokeOpacity="0.85" />
    </g>
  </svg>;
}

function DevilMaskAsset({ size }: { size: SceneLayerSize }) {
  return <svg className="mascot-scene-asset" focusable="false" preserveAspectRatio="none" style={getAssetStyle(size)} viewBox={FACE_FRAME_VIEW_BOX}>
    <path d="M34 58 Q41 61 50 61 Q57 61 64 65 Q71 61 78 61 Q87 61 94 58 L91 70 Q88 82 75 79 Q64 75 53 79 Q40 82 37 70 Z M40 63 Q50 62 61 66 C61 80 41 81 40 63 Z M88 63 Q78 62 67 66 C67 80 87 81 88 63 Z"
      fill="var(--mascot-accessory-black)" fillRule="evenodd" stroke="var(--mascot-accessory-black-edge)" strokeWidth="0.8" strokeLinejoin="round" />
    <path d="M37 61 L42 62 M91 61 L86 62" stroke="white" strokeOpacity="0.4" strokeLinecap="round" />
  </svg>;
}

function GlassesAsset({ size, dark }: { size: SceneLayerSize; dark: boolean }) {
  return <svg className="mascot-scene-asset" focusable="false" preserveAspectRatio="none" style={getAssetStyle(size)} viewBox={FACE_FRAME_VIEW_BOX}>
    <g stroke="var(--mascot-accessory-black)" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round">
      <path d={dark ? "M60 68 Q64 65 68 68" : "M61.5 68 Q64 65.5 66.5 68"} fill="none" />
      {dark ? <>
        <path d="M37 62 Q49 60 61 63 L59 73 Q58 79 50 79 Q41 79 40 73 Z M91 62 Q79 60 67 63 L69 73 Q70 79 78 79 Q87 79 88 73 Z" fill="var(--mascot-accessory-black)" />
        <path d="M40 64 Q49 62 59 65 L48 77 Q43 76 42 72 Z M69 65 Q79 62 86 64 L74 76 Q71 75 70 71 Z" fill="var(--mascot-accessory-black-edge)" fillOpacity="0.45" stroke="none" />
        <path d="M43 66 L49 65.5 M73 66 L79 65.5" stroke="white" strokeOpacity="0.8" strokeWidth="1.5" />
      </> : <>
        <g fill="white" fillOpacity="0.09">
          <circle cx="51.25" cy="69.5" r="10.5" />
          <circle cx="76.75" cy="69.5" r="10.5" />
        </g>
        <path d="M43.5 68 Q44 65 47 63 M84.5 68 Q84 65 81 63" fill="none" stroke="white" strokeOpacity="0.8" strokeWidth="1.45" />
      </>}
    </g>
  </svg>;
}

function AntennaStemAsset({ size }: { size: SceneLayerSize }) {
  return (
    <svg
      className="mascot-scene-asset"
      focusable="false"
      preserveAspectRatio="none"
      style={getAssetStyle(size)}
      viewBox={ANTENNA_STEM_VIEW_BOX}
    >
      <path
        d={ANTENNA_STEM_PATH}
        fill="none"
        stroke="var(--mascot-shell-outline)"
        strokeLinecap="round"
        strokeWidth={antennaOuterStrokeWidth(ANTENNA_STEM_INNER_WIDTH)}
      />
      <circle
        cx={ANTENNA_TIP_CENTER.x}
        cy={ANTENNA_TIP_CENTER.y}
        fill="var(--mascot-shell-outline)"
        r={antennaOuterRadius(ANTENNA_TIP_INNER_RADIUS)}
      />
      <path
        d={ANTENNA_STEM_PATH}
        fill="none"
        stroke="var(--mascot-body-metal-top)"
        strokeLinecap="round"
        strokeWidth={ANTENNA_STEM_INNER_WIDTH}
      />
      <circle
        cx={ANTENNA_TIP_CENTER.x}
        cy={ANTENNA_TIP_CENTER.y}
        fill="var(--mascot-body-metal-top)"
        r={ANTENNA_TIP_INNER_RADIUS}
      />
      <circle cx={ANTENNA_TIP_CENTER.x - 1.6} cy={ANTENNA_TIP_CENTER.y - 1.5} r="1.5" fill="var(--mascot-metal-highlight)" />
    </svg>
  );
}

function AntennaRootAsset({ size }: { size: SceneLayerSize }) {
  return (
    <svg
      className="mascot-scene-asset"
      focusable="false"
      preserveAspectRatio="none"
      style={getAssetStyle(size)}
      viewBox={ANTENNA_ROOT_VIEW_BOX}
    >
      <path
        d={ANTENNA_ROOT_PATH}
        fill="var(--mascot-body-metal-top)"
        stroke="var(--mascot-shell-outline)"
        strokeLinejoin="round"
        strokeWidth={SHELL_OUTLINE_WIDTH}
      />
    </svg>
  );
}

function ShellGradient({ id }: { id: string }) {
  return <defs>
    <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stopColor="var(--mascot-body-metal-top)" />
      <stop offset="0.65" stopColor="var(--mascot-body)" />
      <stop offset="1" stopColor="var(--mascot-body-shade, color-mix(in oklch, var(--mascot-body), var(--mascot-shell-outline) 22%))" />
    </linearGradient>
  </defs>;
}

function BodyShellAsset({ size, path = BODY_SHELL_PATH, children }: { size: SceneLayerSize; path?: string; children?: ReactNode }) {
  const gradientID = `mascot-scene-body-metal-${useId().replaceAll(":", "")}`;
  return <svg className="mascot-scene-asset" focusable="false" preserveAspectRatio="none" style={getAssetStyle(size)} viewBox={BODY_SHELL_VIEW_BOX}>
    <ShellGradient id={gradientID} />
    <path d={path} fill={`url(#${gradientID})`} stroke="var(--mascot-shell-outline)" strokeLinejoin="round" strokeWidth={SHELL_OUTLINE_WIDTH} />
    {children}
  </svg>;
}

function BodyHighlightAsset({ size, path = BODY_METAL_HIGHLIGHT_PATH }: { size: SceneLayerSize; path?: string }) {
  return (
    <svg
      className="mascot-scene-asset"
      focusable="false"
      preserveAspectRatio="none"
      style={getAssetStyle(size)}
      viewBox={BODY_SHELL_VIEW_BOX}
    >
      <path
        d={path}
        fill="none"
        stroke="var(--mascot-metal-highlight)"
        strokeLinecap="round"
        strokeOpacity="0.82"
        strokeWidth="2.8"
      />
    </svg>
  );
}

type ShellArm = "classic" | "short" | "orb" | "mitten" | "claw";

function ArmAsset({ size, variant, right }: { size: SceneLayerSize; variant: ShellArm; right: boolean }) {
  const gradientID = `mascot-scene-arm-metal-${useId().replaceAll(":", "")}`;
  const { width, height } = ARM_PARTS[variant];
  return <svg className="mascot-scene-asset" focusable="false" preserveAspectRatio="none" style={getAssetStyle(size)} viewBox={`0 0 ${width} ${height}`}>
    <ShellGradient id={gradientID} />
    <g transform={right ? `translate(${width} 0) scale(-1 1)` : undefined} fill={`url(#${gradientID})`}
      stroke="var(--mascot-shell-outline)" strokeWidth={SHELL_OUTLINE_WIDTH} strokeLinejoin="round" strokeLinecap="round">
      <ArmArtwork variant={variant} />
    </g>
  </svg>;
}

function ArmArtwork({ variant }: { variant: ShellArm }) {
  const shine = { fill: "none", stroke: "var(--mascot-metal-highlight)", strokeWidth: 2, strokeOpacity: 0.85 };
  switch (variant) {
    case "classic": return <>
      <path d="M13 3 C17 0 21 6 17 11 Q13 15 12 22 C11 30 0 28 1.5 19 Q3 10 13 3 Z" />
      <path d="M5 17 Q6 13 10 10" {...shine} />
    </>;
    case "short": return <>
      <path d="M15 2 C9 3 2 7 2 13 C2 20 10 22 15 18 L21 11 C25 6 21 1 15 2 Z" />
      <path d="M6 12 Q8 8 13 6" {...shine} />
    </>;
    case "orb": return <>
      <path d="M11 7 L16 2 Q19 0 21 4 Q22 6 17 11 Z" />
      <circle cx="10.5" cy="11.5" r="9" />
      <path d="M5 10 Q6 6 10 6" {...shine} />
    </>;
    case "mitten": return <>
      <path d="M11 9 Q5 4 3 11 L1.8 17 C0 25 12 30 17 23 L21 16 Q23 12 19 9 L14 6 Z" />
      <rect x="10" y="3" width="13" height="6" rx="3" transform="rotate(30 16.5 6)" />
      <path d="M5.5 18 Q6 15 8 13" {...shine} />
    </>;
    case "claw": return <>
      <path d="M10 12 L15 4 C18 -1 25 3 21 9 L16 16 Z" />
      <path d="M10 12 Q3 12 2 19 Q1 24 6 26 L9 22 Q4 18 11 17 Q18 17 14 22 L17 26 Q23 23 21 17 Q19 12 14 12 Z" />
      <circle cx="12" cy="13.5" r="3.6" />
      <path d="M5 17 L7 15.5 M12 13.5 h0.2" {...shine} />
    </>;
  }
}

function FaceFrameAsset({ size }: { size: SceneLayerSize }) {
  return (
    <svg
      className="mascot-scene-asset"
      focusable="false"
      preserveAspectRatio="none"
      style={getAssetStyle(size)}
      viewBox={FACE_FRAME_VIEW_BOX}
    >
      <path
        d={FACE_SCREEN_PATH}
        fill="none"
        stroke="var(--mascot-screen-groove)"
        strokeLinejoin="round"
        strokeWidth="3.5"
        transform={FACE_SCREEN_GROOVE_TRANSFORM}
      />
    </svg>
  );
}

function FaceGlassAsset({ size }: { size: SceneLayerSize }) {
  return (
    <svg
      className="mascot-scene-asset"
      focusable="false"
      preserveAspectRatio="none"
      style={getAssetStyle(size)}
      viewBox={FACE_FRAME_VIEW_BOX}
    >
      <path
        d={FACE_SCREEN_PATH}
        fill="var(--mascot-screen)"
        fillOpacity="0.9"
        stroke="var(--mascot-screen-edge)"
        strokeOpacity="0.92"
        strokeWidth="3.5"
        transform={FACE_SCREEN_INSET_TRANSFORM}
      />
    </svg>
  );
}

function EyewearGogglesAsset({ size }: { size: SceneLayerSize }) {
  const rim = "M46 59 H82 Q91 59 89 67 L87 74 Q86 78 81 78 H72 Q68 78 66 74 Q64 71 62 74 Q60 78 56 78 H47 Q42 78 41 74 L39 67 Q37 59 46 59 Z";
  return <svg className="mascot-scene-asset" focusable="false" preserveAspectRatio="none" style={getAssetStyle(size)} viewBox={FACE_FRAME_VIEW_BOX}>
    <path d="M39 65 H36 V71 H40 M89 65 H92 V71 H88" fill="var(--mascot-goggles-frame)" stroke="var(--mascot-goggles-outline)" strokeWidth="1.3" strokeLinejoin="round" />
    <path d={rim} fill="oklch(0.88 0.08 220 / 14%)" stroke="var(--mascot-goggles-outline)" strokeWidth="3.8" />
    <path d={rim} fill="none" stroke="var(--mascot-goggles-frame)" strokeWidth="2.3" />
    <path d="M42 67 Q41 62 46 62 H51 M82 62 Q87 62 86 67" fill="none" stroke="white" strokeOpacity="0.85" strokeWidth="1.6" strokeLinecap="round" />
  </svg>;
}

function FaceThinkingEyesAsset({ size }: { size: SceneLayerSize }) {
  return (
    <svg
      className="mascot-scene-asset"
      focusable="false"
      preserveAspectRatio="none"
      style={getAssetStyle(size)}
      viewBox={FACE_FRAME_VIEW_BOX}
    >
      <g fill="var(--mascot-feature-outline)">
        <rect className="mascot-scene-thinking-dot mascot-scene-thinking-dot-left" height="8" rx="2" width="8" x="48.5" y="66" />
        <rect className="mascot-scene-thinking-dot mascot-scene-thinking-dot-center" height="8" rx="2" width="8" x="60" y="66" />
        <rect className="mascot-scene-thinking-dot mascot-scene-thinking-dot-right" height="8" rx="2" width="8" x="71.5" y="66" />
      </g>
    </svg>
  );
}

function FaceReflectionAsset({ size }: { size: SceneLayerSize }) {
  return (
    <svg
      className="mascot-scene-asset"
      focusable="false"
      preserveAspectRatio="none"
      style={getAssetStyle(size)}
      viewBox={FACE_FRAME_VIEW_BOX}
    >
      <path
        d="M38 67 Q39 59 48 59 H70 L61 63 H48 Q42 63 41 69 Z"
        fill="color-mix(in oklch, var(--mascot-screen), white 74%)"
        fillOpacity="0.28"
      />
      <path
        d="M39 66 Q40 60 48 60 H56"
        fill="none"
        stroke="color-mix(in oklch, var(--mascot-screen), white 76%)"
        strokeLinecap="round"
        strokeOpacity="0.78"
        strokeWidth="1.8"
      />
    </svg>
  );
}

function FaceErrorEyesAsset({ size }: { size: SceneLayerSize }) {
  return (
    <svg
      className="mascot-scene-asset"
      focusable="false"
      preserveAspectRatio="none"
      style={getAssetStyle(size)}
      viewBox={FACE_FRAME_VIEW_BOX}
    >
      <g fill="none" stroke="var(--mascot-feature-outline)" strokeLinecap="round" strokeWidth="3.8">
        <path d="M48 70 Q52 73.5 56 70" />
        <path d="M72 70 Q76 73.5 80 70" />
      </g>
    </svg>
  );
}

function FaceErrorMouthAsset({ size }: { size: SceneLayerSize }) {
  return (
    <svg
      className="mascot-scene-asset"
      focusable="false"
      preserveAspectRatio="none"
      style={getAssetStyle(size)}
      viewBox={FACE_FRAME_VIEW_BOX}
    >
      <path
        d="M59 89.4 Q64 87.6 69 89.4"
        fill="none"
        stroke="var(--mascot-feature-outline)"
        strokeLinecap="round"
        strokeWidth="3.6"
      />
    </svg>
  );
}

function getAssetStyle(size: SceneLayerSize): CSSProperties {
  return {
    height: size.height,
    left: SCENE_ORIGIN.x - size.width / 2,
    top: SCENE_ORIGIN.y - size.height / 2,
    width: size.width,
  };
}

const SANTA_TRIM = { fill: "#fffaf2", stroke: "#b6907d" };

function SantaHatAsset({ size }: { size: SceneLayerSize }) {
  return <svg className="mascot-scene-asset" focusable="false" preserveAspectRatio="none" style={getAssetStyle(size)} viewBox="0 0 76 40">
    <path d="M10 29 C14 11 26 2 42 2 C57 2 68 11 69 26 L58 29 Z" fill="var(--mascot-accessory-red)" stroke="var(--mascot-accessory-red-outline)" strokeWidth="1.6" strokeLinejoin="round" />
    <path d="M46 15 Q49 20 46 25 L60 27 Q55 18 46 15" fill="var(--mascot-accessory-red-outline)" opacity="0.48" />
    <path d="M46 15 Q55 18 60 27" fill="none" stroke="var(--mascot-accessory-red-outline)" strokeWidth="1.5" strokeLinecap="round" />
    <path d="M19 19 Q25 10 36 8" fill="none" stroke="var(--mascot-accessory-red-light)" strokeWidth="3" strokeLinecap="round" />
    <g {...SANTA_TRIM} strokeWidth="1.25">
      <path d="M12 26 Q35 21 58 26 C66 28 66 40 58 39 Q35 36 12 39 C4 40 4 28 12 26 Z" />
      <circle cx="67" cy="27" r="7.8" />
    </g>
    <path d="M7 33 Q8 37 13 36 Q35 32 57 36 Q60 36 60 38 Q35 35 12 38 Q8 38 7 33 M61 27 Q64 33 73 30 Q66 39 61 27" fill="#f0dfd3" />
  </svg>;
}

function SantaMittenAsset({ size, right }: { size: SceneLayerSize; right: boolean }) {
  return <svg className="mascot-scene-asset" focusable="false" preserveAspectRatio="none" style={getAssetStyle(size)} viewBox="0 0 24 28">
    <g transform={right ? "translate(24 0) scale(-1 1)" : undefined} strokeWidth="1.4" strokeLinejoin="round">
      <path d="M10 6 C5 8 1 14 1.5 19 C2 24 6 27 11 26 C15 25 17 22 18 18 C23 18 25 12 19 9 Z" fill="var(--mascot-accessory-red)" stroke="var(--mascot-accessory-red-outline)" />
      <path d="M3 21 Q12 27 18 15 C16 26 7 29 3 21" fill="var(--mascot-accessory-red-outline)" opacity="0.35" />
      <path d="M5 17 Q5.5 14 8 12" fill="none" stroke="var(--mascot-accessory-red-light)" strokeWidth="2.2" strokeLinecap="round" />
      <rect x="7" y="2.5" width="16" height="7" rx="3.5" transform="rotate(24 15 6)" {...SANTA_TRIM} strokeWidth="1.2" />
    </g>
  </svg>;
}

function SantaFaceAsset({ size, variant }: { size: SceneLayerSize; variant: "jolly" | "laugh" | "beard" | "halfmoon" }) {
  const brows = "M44 62 Q49 58 56 61 M72 61 Q79 58 84 62";
  const artwork = {
    jolly: <g fill="none" strokeLinecap="round">
      <path d="M44 70 Q50 62 56 70 M72 70 Q78 62 84 70" stroke="var(--mascot-feature-outline)" strokeWidth="3.2" />
      <path d={brows} stroke={SANTA_TRIM.stroke} strokeWidth="4.6" />
      <path d={brows} stroke={SANTA_TRIM.fill} strokeWidth="3" />
    </g>,
    laugh: <g>
      <path d="M55 85 Q64 88 73 85 Q72 95 64 95 Q56 95 55 85 Z" fill="var(--mascot-feature-outline)" stroke="var(--mascot-feature-outline)" strokeWidth="1.4" strokeLinejoin="round" />
      <path d="M58.5 91.5 Q64 87.5 69.5 91.5 Q64 97 58.5 91.5" fill="var(--mascot-accessory-red-light)" />
    </g>,
    beard: <g>
      <g fill="var(--mascot-blush)">
        <ellipse cx="39.5" cy="82" rx="4.5" ry="3.4" />
        <ellipse cx="88.5" cy="82" rx="4.5" ry="3.4" />
      </g>
      <path d="M64 79 C55 76 53 87 43 82 C41 81 41 83 43 86 C48 93 58 88 64 83 C70 88 80 93 85 86 C87 83 87 81 85 82 C75 87 73 76 64 79 Z" {...SANTA_TRIM} strokeLinejoin="round" />
      <ellipse cx="64" cy="78.5" rx="5" ry="3.8" fill="#f88d79" stroke="#cc6655" strokeWidth="0.9" />
      <ellipse cx="62.5" cy="77.5" rx="1.6" ry="0.9" fill="#ffddd1" />
    </g>,
    halfmoon: <g fill="none" stroke="var(--mascot-sticker-star-outline)" strokeWidth="1.4" strokeLinejoin="round">
      <path d="M40 74 H60 Q59 81 50 81 Q41 81 40 74 Z M68 74 H88 Q87 81 78 81 Q69 81 68 74 Z M60 75 Q64 72 68 75" fill="white" fillOpacity="0.22" />
      <path d="M44 76 L46 78 M84 76 L82 78" stroke="white" strokeLinecap="round" />
    </g>,
  };
  return <svg className="mascot-scene-asset" focusable="false" preserveAspectRatio="none" style={getAssetStyle(size)} viewBox={FACE_FRAME_VIEW_BOX}>{artwork[variant]}</svg>;
}

function TangHatAsset({ size }: { size: SceneLayerSize }) {
  return <svg className="mascot-scene-asset" focusable="false" preserveAspectRatio="none" style={getAssetStyle(size)} viewBox="0 0 64 30">
    <g stroke="var(--mascot-accessory-red-outline)" fill="var(--mascot-accessory-red)" strokeWidth="1.4" strokeLinecap="round">
      <circle cx="32" cy="4" r="3" />
      <path d="M4 24 C5 11 16 5.5 32 5.5 C48 5.5 59 11 60 24 Z" />
      <path d="M19 21 Q20 10 30 6 M45 21 Q44 10 34 6" fill="none" strokeOpacity="0.45" />
      <path d="M11 17 Q14 12 20 11 M25 14 Q26 12 28 11" fill="none" stroke="#ffb5a1" strokeWidth="2" />
    </g>
    <g fill="#ffd469" stroke="#b77b2d" strokeWidth="1.35">
      <path d="M6 21 Q32 18 58 21 C63 21 63 29 58 28.5 Q32 26 6 28.5 C1 29 1 21 6 21 Z" />
      <circle cx="32" cy="18.5" r="5.5" />
      <rect x="30" y="16.5" width="4" height="4" rx="0.8" fill="var(--mascot-accessory-red)" strokeWidth="0.9" />
      <path d="M7 23.5 L16 22.8 M28.7 17 Q29.5 15.4 31 15" stroke="#fff5be" strokeLinecap="round" />
    </g>
  </svg>;
}

function GreetingArmAsset({ size, right }: { size: SceneLayerSize; right: boolean }) {
  return <svg className="mascot-scene-asset" focusable="false" preserveAspectRatio="none" style={getAssetStyle(size)} viewBox="0 0 42 24">
    <g transform={right ? "translate(42 0) scale(-1 1)" : undefined} strokeWidth="1.3" strokeLinejoin="round" strokeLinecap="round">
      <path d="M2 10 Q3 3 10 6 Q17 9 28 10 L27 22 Q18 23 8 21 Q1 20 2 10 Z" fill="var(--mascot-accessory-red)" stroke="var(--mascot-accessory-red-outline)" />
      <path d="M4 16 Q10 20 26 18 L26 21 Q6 22 4 16" fill="var(--mascot-accessory-red-outline)" opacity="0.35" />
      <path d="M6 10 Q7 8 10 9 L16 11" fill="none" stroke="#ffb5a1" strokeWidth="1.8" />
      <g stroke="#b77b2d">
        <path d="M29 11 Q34 5 38 7 C42 8 42 16 40 19 Q38 22 29 20 Z" fill="#ffe3ad" />
        {right
          ? <path d="M32 14 Q34 10 38 13" fill="none" />
          : <path d="M34 11 L34 15 M37 10 L37 15" fill="none" strokeWidth="1" />}
        <rect x="24.5" y="8.5" width="6" height="14" rx="2" transform="rotate(6 27.5 15.5)" fill="#ffd469" />
        <path d="M27 11 L26.5 15" stroke="#fff5be" />
      </g>
    </g>
  </svg>;
}
