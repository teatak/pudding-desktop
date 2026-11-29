import { useId, type CSSProperties } from "react";

import {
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
  LEFT_ARM_PATH,
  LEFT_ARM_VIEW_BOX,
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
  RIGHT_ARM_PATH,
  RIGHT_ARM_VIEW_BOX,
  type SceneAssetID,
} from "./geometry";
import { SCENE_ORIGIN, type SceneLayerSize } from "./scene";

type SceneAssetProps = {
  assetID: SceneAssetID;
  size: SceneLayerSize;
};

const SHELL_OUTLINE_WIDTH = 1.6;
const ANTENNA_STEM_INNER_WIDTH = 2.6;
const ANTENNA_TIP_INNER_RADIUS = 4.2;
const BODY_METAL_GRADIENT_Y1 = 34;
const BODY_METAL_GRADIENT_Y2 = 110;

function antennaOuterStrokeWidth(innerWidth: number) {
  return innerWidth + SHELL_OUTLINE_WIDTH * 2;
}

function antennaOuterRadius(innerRadius: number) {
  return innerRadius + SHELL_OUTLINE_WIDTH;
}

export function SceneAsset({ assetID, size }: SceneAssetProps) {
  switch (assetID) {
    case HEAD_TANG_ASSET_ID: return <SpringFestivalAsset size={size} variant="hat" />;
    case FACE_PAPERCUT_ASSET_ID: return <SpringFestivalAsset size={size} variant="papercut" />;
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
      return <ExtraArmAsset size={size} variant="mitten" right={assetID === RIGHT_MITTEN_ARM_ASSET_ID} />;
    case LEFT_CLAW_ARM_ASSET_ID:
    case RIGHT_CLAW_ARM_ASSET_ID:
      return <ExtraArmAsset size={size} variant="claw" right={assetID === RIGHT_CLAW_ARM_ASSET_ID} />;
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
      return <BodyShellAsset size={size} path={BODY_CAT_PATH} />;
    case BODY_CAT_HIGHLIGHT_ASSET_ID:
      return <BodyHighlightAsset size={size} path={BODY_CAT_HIGHLIGHT_PATH} />;
    case LEFT_ARM_ASSET_ID:
      return <ArmAsset path={LEFT_ARM_PATH} size={size} viewBox={LEFT_ARM_VIEW_BOX} />;
    case RIGHT_ARM_ASSET_ID:
      return <ArmAsset path={RIGHT_ARM_PATH} size={size} viewBox={RIGHT_ARM_VIEW_BOX} />;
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
      return <FaceEyesAsset size={size} />;
    case FACE_THINKING_EYES_ASSET_ID:
      return <FaceThinkingEyesAsset size={size} />;
    case FACE_MOUTH_ASSET_ID:
      return <FaceMouthAsset size={size} />;
    case FACE_BLUSH_ASSET_ID:
      return <FaceBlushAsset size={size} />;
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
      return <RoundedArmAsset size={size} variant="short" right={assetID === RIGHT_SHORT_ARM_ASSET_ID} />;
    case LEFT_ORB_ARM_ASSET_ID:
    case RIGHT_ORB_ARM_ASSET_ID:
      return <RoundedArmAsset size={size} variant="orb" right={assetID === RIGHT_ORB_ARM_ASSET_ID} />;
  }
}

function FaceVariantAsset({ size, variant }: { size: SceneLayerSize; variant: "curved" | "dots" | "smile" | "surprised" | "freckles" | "stars" | "wink" | "sleepy" | "grin" | "mew" | "hearts" | "lightning" | "mischief" | "fangs" | "flames" }) {
  const artwork = {
    mischief: <g stroke="var(--mascot-feature-outline)" strokeWidth="1.2" strokeLinejoin="round">
      <path d="M45 64 Q52 65 59 68 Q58 77 52 77 Q45 77 45 64 Z M83 64 Q76 65 69 68 Q70 77 76 77 Q83 77 83 64 Z" fill="#fff5e9" />
      <g fill="var(--mascot-feature-outline)" stroke="none"><ellipse cx="53" cy="71" rx="3.2" ry="4.6" /><ellipse cx="75" cy="71" rx="3.2" ry="4.6" /></g>
      <g fill="white" stroke="none"><circle cx="52" cy="69" r="1.2" /><circle cx="74" cy="69" r="1.2" /></g>
    </g>,
    fangs: <g stroke="var(--mascot-feature-outline)" strokeLinejoin="round">
      <path d="M54 84 Q64 89 74 84 Q72 94 64 94 Q56 94 54 84 Z" fill="var(--mascot-feature-outline)" strokeWidth="1.3" />
      <path d="M56 85 L61 87 L58.5 91 Z M67 87 L72 85 L69.5 91 Z" fill="#fffaf2" strokeWidth="0.5" />
    </g>,
    flames: <g transform="translate(-1 18) scale(1.015 0.8)" fill="var(--mascot-accessory-red)" stroke="var(--mascot-accessory-red-outline)" strokeWidth="0.7" strokeLinejoin="round">
      <path d="M39 77 Q39 82 42 81 Q41 84 43 85 Q45 90 39 90 Q33 90 35 85 Q37 82 36 81 Q38 82 39 77 Z M89 77 Q89 82 92 81 Q91 84 93 85 Q95 90 89 90 Q83 90 85 85 Q87 82 86 81 Q88 82 89 77 Z" />
      <path d="M39 83 Q42 88 39 88 Q36 88 39 83 M89 83 Q92 88 89 88 Q86 88 89 83" fill="var(--mascot-sticker-star)" stroke="none" />
    </g>,
    wink: <g stroke="var(--mascot-feature-outline)" strokeWidth="2.6" strokeLinecap="round"><ellipse cx="52" cy="70" rx="4.3" ry="6" fill="var(--mascot-feature-outline)" /><circle cx="50.5" cy="67.5" r="1.5" fill="white" stroke="none" /><path d="M71 66 L79 70 L71 74" fill="none" /></g>,
    sleepy: <g fill="var(--mascot-feature-outline)"><path d="M46 69 H58 Q58 77 52 77 Q46 77 46 69 M70 69 H82 Q82 77 76 77 Q70 77 70 69" /><path d="M45 68 H59 M69 68 H83" stroke="var(--mascot-feature-outline)" strokeWidth="2.5" strokeLinecap="round" /><path d="M49 71 H51 M73 71 H75" stroke="white" strokeWidth="1.5" strokeLinecap="round" /></g>,
    grin: <g stroke="var(--mascot-feature-outline)" strokeWidth="1.8" strokeLinejoin="round"><path d="M55 84 Q64 87 73 84 Q72 95 64 95 Q56 95 55 84 Z" fill="white" /><path d="M57 89 H71" fill="none" strokeWidth="1.2" /></g>,
    mew: <path d="M54 87 Q56 94 60 92 Q64 91 64 86 Q64 91 68 92 Q72 94 74 87" fill="none" stroke="var(--mascot-feature-outline)" strokeWidth="2.2" strokeLinecap="round" />,
    hearts: <g fill="var(--mascot-accessory-red-light)" stroke="var(--mascot-accessory-red-outline)" strokeWidth="0.7"><path d="M41 87 C27 79 37 73 41 79 C45 73 55 79 41 87 Z M87 87 C73 79 83 73 87 79 C91 73 101 79 87 87 Z" /></g>,
    lightning: <g fill="var(--mascot-sticker-star)" stroke="var(--mascot-sticker-star-outline)" strokeWidth="0.8" strokeLinejoin="round"><path d="M40 75 H46 L42 81 H46 L38 90 L40 83 H36 Z M86 75 H92 L88 81 H92 L84 90 L86 83 H82 Z" /></g>,
    curved: <path d="M46 71 Q52 61 58 71 M70 71 Q76 61 82 71" fill="none" stroke="var(--mascot-feature-outline)" strokeWidth="3.6" strokeLinecap="round" />,
    dots: <g fill="var(--mascot-feature-outline)"><circle cx="52" cy="70" r="3.8" /><circle cx="76" cy="70" r="3.8" /></g>,
    smile: <path d="M58 87 Q64 95 70 87" fill="none" stroke="var(--mascot-feature-outline)" strokeWidth="2.6" strokeLinecap="round" />,
    surprised: <ellipse cx="64" cy="89" rx="3.6" ry="4.8" fill="white" stroke="var(--mascot-feature-outline)" strokeWidth="2.2" />,
    freckles: <g fill="var(--mascot-freckles)">
      <circle cx="38" cy="80" r="1.3" /><circle cx="43" cy="79" r="1.3" /><circle cx="41" cy="84" r="1.3" />
      <circle cx="85" cy="79" r="1.3" /><circle cx="90" cy="80" r="1.3" /><circle cx="87" cy="84" r="1.3" />
    </g>,
    stars: <g fill="var(--mascot-sticker-star)" stroke="var(--mascot-sticker-star-outline)" strokeWidth="0.8" strokeLinejoin="round">
      <path d="M41 77 L42.5 80 L46 80.5 L43.5 83 L44 86.5 L41 85 L38 86.5 L38.5 83 L36 80.5 L39.5 80 Z" />
      <path d="M87 77 L88.5 80 L92 80.5 L89.5 83 L90 86.5 L87 85 L84 86.5 L84.5 83 L82 80.5 L85.5 80 Z" />
    </g>,
  };
  return <svg className="mascot-scene-asset" focusable="false" preserveAspectRatio="none" style={getAssetStyle(size)} viewBox={FACE_FRAME_VIEW_BOX}>{artwork[variant]}</svg>;
}

function HeadwearAsset({ size, variant }: { size: SceneLayerSize; variant: "hat" | "beacon" }) {
  return <svg className="mascot-scene-asset" focusable="false" preserveAspectRatio="none" style={getAssetStyle(size)} viewBox={variant === "hat" ? "40 14 48 26" : "52 10 24 28"}>
    {variant === "hat" ? <g stroke="var(--mascot-accessory-red-outline)" strokeWidth="1.6" strokeLinejoin="round">
      <path d="M48 32 L50 19 Q64 14 78 19 L80 32 Z" fill="var(--mascot-accessory-red-light)" />
      <path d="M49 27 Q64 30 79 27 L80 32 H48 Z" fill="var(--mascot-hat-band)" />
      <path d="M43 32 Q64 29 85 32 Q89 36 81 37 H47 Q39 36 43 32 Z" fill="var(--mascot-accessory-red)" />
      <path d="M54 20 Q60 18 66 19" fill="none" stroke="var(--mascot-metal-highlight)" strokeWidth="2" strokeLinecap="round" />
    </g> : <>
      <path d="M56 32 V22 A8 8 0 0 1 72 22 V32 Z" fill="var(--mascot-beacon)" stroke="var(--mascot-beacon-outline)" strokeWidth="1.6" />
      <path d="M59 24 V22 Q59 18 63 18" fill="none" stroke="white" strokeOpacity="0.75" strokeWidth="2" strokeLinecap="round" />
      <rect x="54" y="31" width="20" height="5" rx="2.5" fill="var(--mascot-body)" stroke="var(--mascot-shell-outline)" strokeWidth="1.6" />
    </>}
  </svg>;
}

function RoundedArmAsset({ size, variant, right }: { size: SceneLayerSize; variant: "short" | "orb"; right: boolean }) {
  const gradientID = `mascot-rounded-arm-${useId().replaceAll(":", "")}`;
  const width = variant === "short" ? 24 : 22;
  return <svg className="mascot-scene-asset" focusable="false" preserveAspectRatio="none" style={getAssetStyle(size)} viewBox={`0 0 ${width} 22`}>
    <defs><linearGradient id={gradientID} x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stopColor="var(--mascot-body-metal-top)" /><stop offset="1" stopColor="var(--mascot-body)" />
    </linearGradient></defs>
    <g transform={right ? `translate(${width} 0) scale(-1 1)` : undefined} fill={`url(#${gradientID})`} stroke="var(--mascot-shell-outline)" strokeWidth="1.6" strokeLinejoin="round">
      {variant === "short" ? <>
        <path d="M16 2 C11 2 2 7 2 13 C2 20 10 22 15 18 L21 11 C24 6 21 2 16 2 Z" />
        <path d="M6 12 Q8 7 14 6" fill="none" stroke="var(--mascot-metal-highlight)" strokeWidth="2" strokeLinecap="round" />
      </> : <>
        <circle cx="11" cy="11" r="9" />
        <path d="M5 10 Q6 5 11 5" fill="none" stroke="var(--mascot-metal-highlight)" strokeWidth="2" strokeLinecap="round" />
      </>}
    </g>
  </svg>;
}

function ExtraHeadwearAsset({ size, variant }: { size: SceneLayerSize; variant: "crown" | "bow" }) {
  return <svg className="mascot-scene-asset" focusable="false" preserveAspectRatio="none" style={getAssetStyle(size)} viewBox={variant === "crown" ? "0 0 44 26" : "0 0 44 24"}>
    {variant === "crown" ? <g stroke="var(--mascot-sticker-star-outline)" strokeWidth="1.6" strokeLinejoin="round">
      <path d="M5 22 L2 5 L13 12 L22 2 L31 12 L42 5 L39 22 Z" fill="var(--mascot-sticker-star)" />
      <rect x="5" y="20" width="34" height="4" rx="2" fill="var(--mascot-sticker-star)" />
      <path d="M22 12 L25 16 L22 20 L19 16 Z" fill="var(--mascot-accessory-red)" stroke="none" />
      <path d="M7 9 L9 17" stroke="white" strokeWidth="2" strokeLinecap="round" />
    </g> : <g fill="var(--mascot-accessory-red-light)" stroke="var(--mascot-accessory-red-outline)" strokeWidth="1.6" strokeLinejoin="round">
      <path d="M20 10 Q5 -2 3 4 Q0 12 3 20 Q5 26 20 14 M24 10 Q39 -2 41 4 Q44 12 41 20 Q39 26 24 14" />
      <path d="M8 8 L18 12 L8 16 M36 8 L26 12 L36 16" fill="none" />
      <rect x="18" y="7" width="8" height="10" rx="3" fill="var(--mascot-accessory-red)" />
    </g>}
  </svg>;
}

function ExtraArmAsset({ size, variant, right }: { size: SceneLayerSize; variant: "mitten" | "claw"; right: boolean }) {
  return <svg className="mascot-scene-asset" focusable="false" preserveAspectRatio="none" style={getAssetStyle(size)} viewBox="0 0 24 28">
    <g transform={right ? "translate(24 0) scale(-1 1)" : undefined} fill="var(--mascot-body)" stroke="var(--mascot-shell-outline)" strokeWidth="1.6" strokeLinejoin="round" strokeLinecap="round">
      {variant === "mitten" ? <><path d="M16 2 L22 5 L18 13 Q22 14 20 18 L17 23 Q14 28 8 26 Q1 24 2 18 L5 10 Q7 6 10 9 L12 11 Z" /><path d="M5 18 Q5 13 7 12" stroke="var(--mascot-metal-highlight)" strokeWidth="2" fill="none" /></> : <><path d="M16 2 L22 5 L16 16 L10 13 Z" /><path d="M10 12 L3 16 L2 23 L7 26 L10 22 L6 21 L7 18 L12 17 L17 20 L16 23 L12 22 L11 26 L18 27 L22 20 L16 13 Z" /><circle cx="13" cy="14" r="2" fill="var(--mascot-body-metal-top)" /></>}
    </g>
  </svg>;
}

function DevilHornsAsset({ size }: { size: SceneLayerSize }) {
  return <svg className="mascot-scene-asset" focusable="false" preserveAspectRatio="none" style={getAssetStyle(size)} viewBox="0 0 72 30">
    <g fill="var(--mascot-accessory-black)" stroke="var(--mascot-accessory-black-edge)" strokeWidth="1.2" strokeLinejoin="round">
      <path d="M8 27 Q3 18 6 7 Q6.5 5 8 8 Q13 17 24 22 Q24 28 8 27 Z M64 27 Q69 18 66 7 Q65.5 5 64 8 Q59 17 48 22 Q48 28 64 27 Z" />
      <path d="M11 24 Q16 25 20 23 M61 24 Q56 25 52 23" stroke="var(--mascot-accessory-red-light)" strokeWidth="2" strokeLinecap="round" />
    </g>
  </svg>;
}

function BatWingAsset({ size, right }: { size: SceneLayerSize; right: boolean }) {
  return <svg className="mascot-scene-asset" focusable="false" preserveAspectRatio="none" style={getAssetStyle(size)} viewBox="0 0 28 30">
    <g transform={right ? "translate(28 0) scale(-1 1)" : undefined} stroke="var(--mascot-accessory-black-edge)" strokeWidth="1.6" strokeLinejoin="round">
      <path d="M26 21 C23 12 13 5 2 3 Q5 10 1.5 16 Q10 13 11 22 Q19 18 23 28 Z" fill="var(--mascot-accessory-black)" />
      <path d="M24 23 Q17 12 5 6" fill="none" strokeLinecap="round" />
    </g>
  </svg>;
}

function DevilMaskAsset({ size }: { size: SceneLayerSize }) {
  return <svg className="mascot-scene-asset" focusable="false" preserveAspectRatio="none" style={getAssetStyle(size)} viewBox={FACE_FRAME_VIEW_BOX}>
    <path d="M34 59 L49 63 Q57 62 64 66 Q71 62 79 63 L94 59 L90 75 Q84 81 77 79 L64 76 L51 79 Q44 81 38 75 Z M37 62 L49 65 Q56 64 61 68 L59 74 Q55 78 49 77 Q43 77 40 73 Z M91 62 L79 65 Q72 64 67 68 L69 74 Q73 78 79 77 Q85 77 88 73 Z" fill="var(--mascot-accessory-black)" fillRule="evenodd" stroke="var(--mascot-accessory-black-edge)" strokeWidth="0.45" strokeLinejoin="round" />
  </svg>;
}

function GlassesAsset({ size, dark }: { size: SceneLayerSize; dark: boolean }) {
  return <svg className="mascot-scene-asset" focusable="false" preserveAspectRatio="none" style={getAssetStyle(size)} viewBox={FACE_FRAME_VIEW_BOX}>
    {dark ? <g fill="var(--mascot-feature-outline)" stroke="var(--mascot-feature-outline)" strokeWidth="2.4" strokeLinejoin="round">
      <path d="M36 61 H59 L57 74 Q56 79 47 79 Q39 79 38 74 Z M69 61 H92 L90 74 Q89 79 81 79 Q72 79 71 74 Z" />
      <path d="M59 65 Q64 62 69 65" fill="none" /><path d="M41 65 H50 M74 65 H83" fill="none" stroke="white" strokeOpacity="0.6" strokeWidth="1.5" strokeLinecap="round" />
    </g> : <g fill="none" stroke="var(--mascot-accessory-black)" strokeWidth="2.4">
      <path d="M60 70 A11 11 0 1 1 38 70 A11 11 0 1 1 60 70 M90 70 A11 11 0 1 1 68 70 A11 11 0 1 1 90 70 M60 68 Q64 65 68 68" stroke="var(--mascot-accessory-black-edge)" strokeWidth="3.2" />
      <circle cx="49" cy="70" r="11" /><circle cx="79" cy="70" r="11" /><path d="M60 68 Q64 65 68 68" />
      <path d="M42 67 Q43 63 47 63 M72 67 Q73 63 77 63" stroke="white" strokeOpacity="0.8" strokeWidth="1.5" strokeLinecap="round" />
    </g>}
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

function BodyShellAsset({ size, path = BODY_SHELL_PATH }: { size: SceneLayerSize; path?: string }) {
  const gradientID = `mascot-scene-body-metal-${useId().replaceAll(":", "")}`;

  return (
    <svg
      className="mascot-scene-asset"
      focusable="false"
      preserveAspectRatio="none"
      style={getAssetStyle(size)}
      viewBox={BODY_SHELL_VIEW_BOX}
    >
      <defs>
        <linearGradient
          id={gradientID}
          gradientUnits="userSpaceOnUse"
          x1="64"
          x2="64"
          y1={BODY_METAL_GRADIENT_Y1}
          y2={BODY_METAL_GRADIENT_Y2}
        >
          <stop offset="0" stopColor="var(--mascot-body-metal-top)" />
          <stop offset="1" stopColor="var(--mascot-body-shade, var(--mascot-body))" />
        </linearGradient>
      </defs>
      <path
        d={path}
        fill={`url(#${gradientID})`}
        stroke="var(--mascot-shell-outline)"
        strokeLinejoin="round"
        strokeWidth={SHELL_OUTLINE_WIDTH}
      />
    </svg>
  );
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
        strokeWidth="2.75"
      />
    </svg>
  );
}

function ArmAsset({ path, size, viewBox }: { path: string; size: SceneLayerSize; viewBox: string }) {
  const gradientID = `mascot-scene-arm-metal-${useId().replaceAll(":", "")}`;

  return (
    <svg
      className="mascot-scene-asset"
      focusable="false"
      preserveAspectRatio="none"
      style={getAssetStyle(size)}
      viewBox={viewBox}
    >
      <defs>
        <linearGradient
          id={gradientID}
          gradientUnits="userSpaceOnUse"
          x1="64"
          x2="64"
          y1={BODY_METAL_GRADIENT_Y1}
          y2={BODY_METAL_GRADIENT_Y2}
        >
          <stop offset="0" stopColor="var(--mascot-body-metal-top)" />
          <stop offset="1" stopColor="var(--mascot-body)" />
        </linearGradient>
      </defs>
      <path
        d={path}
        fill={`url(#${gradientID})`}
        stroke="var(--mascot-shell-outline)"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth={SHELL_OUTLINE_WIDTH}
      />
    </svg>
  );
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
        strokeWidth="4.5"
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
        fillOpacity="0.82"
        stroke="var(--mascot-screen-edge)"
        strokeOpacity="0.92"
        strokeWidth="4.5"
        transform={FACE_SCREEN_INSET_TRANSFORM}
      />
    </svg>
  );
}

function EyewearGogglesAsset({ size }: { size: SceneLayerSize }) {
  const rim = "M44 60 H84 Q90 60 89 66 L87 75 Q86 79 80 79 H72 Q68 79 66 75 Q64 72 62 75 Q60 79 56 79 H48 Q42 79 41 75 L39 66 Q38 60 44 60 Z";
  return <svg className="mascot-scene-asset" focusable="false" preserveAspectRatio="none" style={getAssetStyle(size)} viewBox={FACE_FRAME_VIEW_BOX}>
    <path d={rim} fill="oklch(0.78 0.1 220 / 32%)" stroke="var(--mascot-goggles-outline)" strokeWidth="4" strokeLinejoin="round" />
    <path d={rim} fill="none" stroke="var(--mascot-goggles-frame)" strokeWidth="2.6" strokeLinejoin="round" />
    <path d="M45 64 H57 M71 64 H83" fill="none" stroke="white" strokeOpacity="0.85" strokeWidth="1.5" strokeLinecap="round" />
    <path d="M45 73 L50 66 M72 73 L77 66" fill="none" stroke="white" strokeOpacity="0.35" strokeWidth="2" strokeLinecap="round" />
  </svg>;
}

function FaceEyesAsset({ size }: { size: SceneLayerSize }) {
  return (
    <svg
      className="mascot-scene-asset"
      focusable="false"
      preserveAspectRatio="none"
      style={getAssetStyle(size)}
      viewBox={FACE_FRAME_VIEW_BOX}
    >
      <FaceEyePair />
    </svg>
  );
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

function FaceEyePair({ className }: { className?: string }) {
  return (
    <g className={className} fill="var(--mascot-feature-outline)">
      <ellipse cx="52" cy="70" rx="5.6" ry="7" />
      <ellipse cx="76" cy="70" rx="5.6" ry="7" />
      <g fill="#ffffff">
        <circle cx="50.2" cy="67.2" r="1.7" />
        <circle cx="74.2" cy="67.2" r="1.7" />
      </g>
    </g>
  );
}

function FaceMouthAsset({ size }: { size: SceneLayerSize }) {
  return (
    <svg
      className="mascot-scene-asset"
      focusable="false"
      preserveAspectRatio="none"
      style={getAssetStyle(size)}
      viewBox={FACE_FRAME_VIEW_BOX}
    >
      <path
        d={MOUTH_PATH}
        fill="none"
        stroke="var(--mascot-feature-outline)"
        strokeLinecap="round"
        strokeWidth="5.4"
      />
      <path
        d={MOUTH_PATH}
        fill="none"
        stroke="#ffffff"
        strokeLinecap="round"
        strokeWidth="3"
      />
    </svg>
  );
}

function FaceBlushAsset({ size }: { size: SceneLayerSize }) {
  return (
    <svg
      className="mascot-scene-asset"
      focusable="false"
      preserveAspectRatio="none"
      style={getAssetStyle(size)}
      viewBox={FACE_FRAME_VIEW_BOX}
    >
      <g fill="var(--mascot-blush)">
        <circle cx="41" cy="82" r="3.5" />
        <circle cx="87" cy="82" r="3.5" />
      </g>
      <g fill="#ffffff" fillOpacity="0.42">
        <circle cx="40" cy="81" r="0.9" />
        <circle cx="86" cy="81" r="0.9" />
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
        d="M39 66 C40 61.5 43.5 59 48.5 59 H76 C69 61 63.5 64.5 59 68 H42 C40.5 68 39.5 67.25 39 66 Z"
        fill="color-mix(in oklch, var(--mascot-screen), white 74%)"
        fillOpacity="0.28"
      />
      <path
        d="M39 65 C40 61.5 43 59.5 47 59.5 H72"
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

function SantaHatAsset({ size }: { size: SceneLayerSize }) {
  return <svg className="mascot-scene-asset" focusable="false" preserveAspectRatio="none" style={getAssetStyle(size)} viewBox="0 0 76 36">
    <path d="M18 29 Q20 8 37 3 Q53 -1 62 11 L67 21 L56 23 Q51 13 49 13 Q50 21 58 29 Z" fill="var(--mascot-accessory-red)" stroke="var(--mascot-accessory-red-outline)" strokeWidth="1.6" strokeLinejoin="round" />
    <path d="M26 20 Q29 10 38 7" fill="none" stroke="var(--mascot-accessory-red-light)" strokeWidth="3" strokeLinecap="round" />
    <g fill="#fffaf2" stroke="#b9b5b0" strokeWidth="1.2">
      <path d="M17 26 Q37 23 59 26 Q64 29 61 34 Q38 37 16 34 Q12 30 17 26 Z" />
      <circle cx="65" cy="23" r="7" />
    </g>
  </svg>;
}

function SantaMittenAsset({ size, right }: { size: SceneLayerSize; right: boolean }) {
  return <svg className="mascot-scene-asset" focusable="false" preserveAspectRatio="none" style={getAssetStyle(size)} viewBox="0 0 24 28">
    <g transform={right ? "translate(24 0) scale(-1 1)" : undefined} strokeWidth="1.3" strokeLinejoin="round">
      <path d="M8 8 H16 Q18 8 20 12 L23 18 Q24 21 21 22 Q19 23 18 20 L17 18 V22 Q17 27 11 27 H9 Q3 27 3 21 V14 Q3 10 8 8 Z" fill="var(--mascot-accessory-red)" stroke="var(--mascot-accessory-red-outline)" />
      <rect x="7" y="2" width="13" height="7" rx="2.5" fill="#fffaf2" stroke="#b9b5b0" />
      <path d="M8 21 V24 M12 21 V24" fill="none" stroke="var(--mascot-accessory-red-outline)" strokeWidth="0.8" strokeLinecap="round" />
      <path d="M6 14 V19" fill="none" stroke="var(--mascot-accessory-red-light)" strokeLinecap="round" />
    </g>
  </svg>;
}

function SantaFaceAsset({ size, variant }: { size: SceneLayerSize; variant: "jolly" | "laugh" | "beard" | "halfmoon" }) {
  const artwork = {
    jolly: <g strokeLinecap="round">
      <path d="M46 73 Q52 66 58 73 M70 73 Q76 66 82 73" fill="none" stroke="var(--mascot-feature-outline)" strokeWidth="2.8" />
      <path d="M45 64 Q51 59 58 63 M70 63 Q77 59 83 64" fill="none" stroke="#b9b5b0" strokeWidth="4.5" />
      <path d="M45 64 Q51 59 58 63 M70 63 Q77 59 83 64" fill="none" stroke="#fffaf2" strokeWidth="3" />
    </g>,
    laugh: <g stroke="var(--mascot-feature-outline)" strokeWidth="1.4" strokeLinejoin="round">
      <path d="M55 83 Q64 86 73 83 Q74 97 64 97 Q54 97 55 83 Z" fill="var(--mascot-feature-outline)" />
      <path d="M56 84 Q64 87 72 84 L71 88 H57 Z" fill="#fffaf2" stroke="none" />
      <path d="M60 94 Q64 90 68 94" fill="none" stroke="var(--mascot-accessory-red-light)" strokeWidth="2.5" strokeLinecap="round" />
    </g>,
    beard: <g fill="#fffaf2" stroke="#b9b5b0" strokeWidth="0.8" strokeLinejoin="round">
      <path d="M64 80 Q59 77 55 81 C51 84 47 83 44 80 Q43 79 43 81 C44 88 53 89 58 84 Q61 82 64 82 Z" />
      <path d="M64 80 Q69 77 73 81 C77 84 81 83 84 80 Q85 79 85 81 C84 88 75 89 70 84 Q67 82 64 82 Z" />
    </g>,
    halfmoon: <g fill="none" stroke="var(--mascot-sticker-star-outline)" strokeWidth="1.7" strokeLinejoin="round">
      <path d="M39 70 H60 Q60 80 49 80 Q39 80 39 70 Z M68 70 H89 Q89 80 79 80 Q68 80 68 70 Z M60 72 Q64 69 68 72" />
      <path d="M42 72 H57 M71 72 H86" stroke="var(--mascot-sticker-star)" strokeWidth="1" />
    </g>,
  };
  return <svg className="mascot-scene-asset" focusable="false" preserveAspectRatio="none" style={getAssetStyle(size)} viewBox={FACE_FRAME_VIEW_BOX}>{artwork[variant]}</svg>;
}

function SpringFestivalAsset({ size, variant }: { size: SceneLayerSize; variant: "hat" | "papercut" }) {
  return <svg className="mascot-scene-asset" focusable="false" preserveAspectRatio="none" style={getAssetStyle(size)} viewBox={variant === "hat" ? "0 0 64 30" : FACE_FRAME_VIEW_BOX}>
    {variant === "hat" ? <g stroke="#a82b36" strokeWidth="1.4" strokeLinejoin="round">
      <path d="M4 24 C5 11 15 5 32 5 C49 5 59 11 60 24 Z" fill="#e94249" />
      <path d="M32 6 V23" fill="none" stroke="#bd303d" />
      <path d="M11 18 Q15 10 25 9" fill="none" stroke="#ffb5a1" strokeWidth="2" strokeLinecap="round" />
      <rect x="3" y="22" width="58" height="7" rx="3" fill="#ffd779" stroke="#b77b2d" />
      <circle cx="32" cy="17" r="4.5" fill="#ffd779" stroke="#b77b2d" />
      <circle cx="32" cy="3.5" r="2.5" fill="#e94249" />
    </g> : <g fill="#e94249" stroke="#b52c37" strokeWidth="0.65" strokeLinejoin="round">
      {[39, 89].map(x => <g key={x} transform={`translate(${x} 83)`}>
        <path d="M0 -5.5 L5.5 0 L0 5.5 L-5.5 0 Z" />
        <path d="M0 -2.5 L2.5 0 L0 2.5 L-2.5 0 Z" fill="#ffe29a" stroke="none" />
        <circle r="0.9" stroke="none" />
      </g>)}
    </g>}
  </svg>;
}

function GreetingArmAsset({ size, right }: { size: SceneLayerSize; right: boolean }) {
  return <svg className="mascot-scene-asset" focusable="false" preserveAspectRatio="none" style={getAssetStyle(size)} viewBox="0 0 42 24">
    <g transform={right ? "translate(42 0) scale(-1 1)" : undefined} strokeWidth="1.2" strokeLinejoin="round">
      <path d="M2 8 Q3 4 8 6 L28 12 L27 23 L7 22 Q2 20 2 8 Z" fill="#e94249" stroke="#a82b36" />
      <path d="M7 10 L21 15" fill="none" stroke="#ff9a85" strokeLinecap="round" />
      <path d="M26 10 L31 11 L30 23 L25 23 Z" fill="#ffd779" stroke="#b77b2d" />
      <path d="M31 12 Q32 6 37 6 Q41 6 41 11 V17 Q41 21 36 21 L30 20 Z" fill="#ffe3ad" stroke="#b77b2d" />
      {right ? <path d="M34 12 Q38 10 39 14" fill="none" stroke="#b77b2d" strokeLinecap="round" /> : <path d="M34 11 V16 M37 10 V15" fill="none" stroke="#c99854" strokeWidth="0.8" strokeLinecap="round" />}
    </g>
  </svg>;
}
