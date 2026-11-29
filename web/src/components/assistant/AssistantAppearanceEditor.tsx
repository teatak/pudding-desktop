import { CircleSlash, Pipette } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { assistantAppearance, assistantPaletteStyle, type AssistantAppearance } from "@/lib/assistantAppearance";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { AppTooltip } from "@/components/AppTooltip";
import { useI18n } from "@/i18n";
import { cn } from "@/lib/utils";
import { AssistantPartPreview } from "./AssistantPartPreview";
import { appearanceCardClassName } from "./appearanceCardStyles";

const groups = [
  { id: "body", field: "body", options: assistantAppearance.shape.body.options },
  { id: "eyes", field: "eyes", options: assistantAppearance.shape.eyes.options },
  { id: "mouth", field: "mouth", options: assistantAppearance.shape.mouth.options },
  { id: "headwear", field: "headwear", options: assistantAppearance.shape.headwear.options },
  { id: "arms", field: "arms", options: assistantAppearance.shape.arms.options.filter(option => option !== "wings") },
  { id: "backwear", field: "backwear", options: assistantAppearance.shape.backwear.unwrap().options },
  { id: "eyewear", field: "eyewear", options: assistantAppearance.shape.eyewear.options },
  { id: "faceSticker", field: "faceSticker", options: assistantAppearance.shape.faceSticker.options },
] as const;
const palettes = assistantAppearance.shape.palette.options;

export function AssistantAppearanceEditor({ value, onChange, disabled }: {
  value: AssistantAppearance;
  onChange: (value: AssistantAppearance) => void;
  disabled: boolean;
}) {
  const { t } = useI18n();
  const id = useId();
  const colorPicker = useRef<HTMLInputElement>(null);
  const [customColor, setCustomColor] = useState(value.customColor ?? "#d97fa8");
  useEffect(() => {
    if (value.customColor) setCustomColor(value.customColor);
  }, [value.customColor]);
  function selectPalette(palette: AssistantAppearance["palette"]) {
    const { customColor: _, ...appearance } = value;
    onChange(palette === "custom" ? { ...appearance, palette, customColor } : { ...appearance, palette });
  }
  return <fieldset aria-label={t("assistant.appearance")} disabled={disabled}>
    <Tabs data-assistant-parts defaultValue="body" className="gap-3">
      <TabsList aria-label={t("assistant.appearance")} className="grid w-full grid-cols-5 gap-1 bg-transparent p-0 group-data-horizontal/tabs:h-auto">
        {["body", "palette", ...groups.slice(1).map(group => group.id)].map(part => {
          const label = t(part === "body" ? "assistant.shape" : part === "palette" ? "assistant.color" : `assistant.part.${part}`);
          return <AppTooltip key={part} content={label}><span className="flex min-w-0"><TabsTrigger value={part} disabled={disabled} data-assistant-part={part} className="min-h-7 min-w-0 px-1 text-xs data-active:bg-muted"><span className="truncate">{label}</span></TabsTrigger></span></AppTooltip>;
        })}
      </TabsList>
      {groups.map(group => <TabsContent key={group.id} value={group.id} className="min-w-0 py-1">
        <div className="grid grid-cols-3 gap-1.5">{group.options.map(option => {
          const appearance = { ...value, [group.field]: option };
          const label = t(group.id === "arms" && option === "santa" ? "assistant.asset.santaMittens" : group.id === "eyewear" && option === "classic" ? "assistant.asset.classicMask" : `assistant.asset.${option}`);
          return <label key={option} className={appearanceCardClassName}>
            <input type="radio" className="sr-only" name={`${id}-${group.id}`} value={option} aria-label={label} data-assistant-option={`${group.id}:${option}`} checked={value[group.field] === option} onChange={() => onChange(appearance)} />
            {option === "none" ? <span className="flex size-11 shrink-0 items-center justify-center text-muted-foreground"><CircleSlash className="size-5" /></span> : <AssistantPartPreview part={group.id} appearance={appearance} />}
            <span className="text-xs">{label}</span>
          </label>;
        })}</div>
      </TabsContent>)}
      <TabsContent value="palette" className="min-w-0 py-1">
        <div data-assistant-palettes className="grid grid-cols-4 gap-1.5" role="radiogroup" aria-label={t("assistant.color")}>
          {palettes.map(palette => <label key={palette} data-palette={palette} style={palette === "custom" ? assistantPaletteStyle({ ...value, palette, customColor }) : undefined} className={cn("assistant-appearance", appearanceCardClassName, "h-16")}>
            <input type="radio" className="sr-only" name={`${id}-palette`} value={palette} aria-label={t(`assistant.palette.${palette}`)} data-assistant-option={`palette:${palette}`} checked={value.palette === palette} onChange={() => selectPalette(palette)} onClick={palette === "custom" ? () => colorPicker.current?.click() : undefined} />
            <span className="flex size-9 shrink-0 items-center justify-center"><span className="flex size-7 items-center justify-center rounded-full bg-(--mascot-body)">{palette === "custom" && <Pipette className="size-3.5 text-white drop-shadow-sm" />}</span></span>
            <span className="max-w-full truncate text-xs">{t(`assistant.palette.${palette}`)}</span>
          </label>)}
        </div>
        <input ref={colorPicker} type="color" name="assistantCustomColor" className="sr-only" tabIndex={-1} aria-label={t("assistant.palette.custom")} data-assistant-custom-color value={customColor} onChange={event => {
          setCustomColor(event.target.value);
          onChange({ ...value, palette: "custom", customColor: event.target.value });
        }} />
      </TabsContent>
    </Tabs>
  </fieldset>;
}
