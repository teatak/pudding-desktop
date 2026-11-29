import type { CSSProperties } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createMascotSceneV1 } from "@/components/mascot-scene/mascotSceneV1";
import { MascotScenePrototype } from "@/components/mascot-scene/MascotScenePrototype";
import { assistantPaletteStyle, type AssistantAppearance } from "@/lib/assistantAppearance";
import sceneCSS from "@/components/mascot-scene/scene.css?raw";
import appearanceCSS from "./assistant.css?raw";

type IconTheme = { dark: boolean; variables: Record<string, string> };
let cached: { key: string; url: string } | undefined;

function currentTheme(): IconTheme {
  const root = document.documentElement;
  const style = getComputedStyle(root);
  const properties = Array.from(style).filter(name => name.startsWith("--mascot-") || name === "--foreground" || name === "--destructive");
  return { dark: root.classList.contains("dark"), variables: Object.fromEntries(properties.map(name => [name, style.getPropertyValue(name)])) };
}

// Widgets accept images, so package the existing static scene and its styles
// into a self-contained image rather than substituting the model's logo.
export function assistantIconDataURL(appearance: AssistantAppearance, theme = currentTheme()) {
  const key = JSON.stringify([appearance, theme]);
  if (cached?.key === key) return cached.url;
  const scene = createMascotSceneV1(appearance);
  const markup = renderToStaticMarkup(
    <div className={theme.dark ? "dark" : undefined} style={{ ...theme.variables, width: 128, height: 128 } as CSSProperties}>
      <div className="assistant-appearance" data-palette={appearance.palette} style={assistantPaletteStyle(appearance)}>
        <MascotScenePrototype ambientMotion={false} layers={scene.layers} scenePivot={scene.scenePivot}
          pose={{ yaw: 0, pitch: 0, roll: 0 }} mood="idle" size={128} />
      </div>
    </div>,
  ).replace("<div", '<div xmlns="http://www.w3.org/1999/xhtml"').replaceAll("<svg ", '<svg xmlns="http://www.w3.org/2000/svg" ');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="0 0 128 128"><style><![CDATA[${sceneCSS}\n${appearanceCSS}\n*{animation:none!important;transition:none!important}]]></style><foreignObject width="128" height="128">${markup}</foreignObject></svg>`;
  const url = "data:image/svg+xml," + encodeURIComponent(svg);
  cached = { key, url };
  return url;
}
