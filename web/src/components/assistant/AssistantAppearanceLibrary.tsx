import { X } from "lucide-react";
import { useRef, type ReactNode } from "react";
import type { AssistantAppearanceFavorite } from "@/api/assistant";
import { AppTooltip } from "@/components/AppTooltip";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/i18n";
import { useHorizontalScrollMask } from "@/hooks/useHorizontalScrollMask";
import { DEFAULT_ASSISTANT_APPEARANCE, sameAssistantAppearance, type AssistantAppearance } from "@/lib/assistantAppearance";
import { CHRISTMAS_APPEARANCE, HALLOWEEN_APPEARANCE, SPRING_FESTIVAL_APPEARANCE } from "@/lib/assistantSeasonal";
import { AssistantAvatar } from "./AssistantAvatar";
import { appearanceCardClassName } from "./appearanceCardStyles";

const recommendations = [
  { id: "default", appearance: DEFAULT_ASSISTANT_APPEARANCE },
  { id: "kitten", appearance: { version: 1, palette: "apricot", body: "cat", eyes: "curved", mouth: "mew", headwear: "bow", arms: "short", backwear: "none", eyewear: "none", faceSticker: "blush" } },
  { id: "bookworm", appearance: { version: 1, palette: "mint", body: "round", eyes: "classic", mouth: "smile", headwear: "none", arms: "short", backwear: "none", eyewear: "glasses", faceSticker: "freckles" } },
  { id: "explorer", appearance: { version: 1, palette: "blue", body: "hexagon", eyes: "classic", mouth: "grin", headwear: "beacon", arms: "orb", backwear: "none", eyewear: "goggles", faceSticker: "stars" } },
  { id: "springFestival", appearance: SPRING_FESTIVAL_APPEARANCE },
  { id: "christmas", appearance: CHRISTMAS_APPEARANCE },
  { id: "halloween", appearance: HALLOWEEN_APPEARANCE },
] as const satisfies readonly { id: string; appearance: AssistantAppearance }[];

function AppearanceStrip({ id, contentKey, children }: { id: string; contentKey: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const maskStyle = useHorizontalScrollMask(ref, contentKey);
  return <div ref={ref} data-assistant-look-strip={id} style={maskStyle} className="-m-1 flex h-28 items-start gap-1.5 overflow-x-auto overscroll-x-contain p-1">{children}</div>;
}

export function AssistantAppearanceLibrary({ value, history, favorites, favoritesBusy, onRestore, onUnfavorite }: {
  value: AssistantAppearance;
  history: AssistantAppearance[];
  favorites: AssistantAppearanceFavorite[];
  favoritesBusy: boolean;
  onRestore: (appearance: AssistantAppearance) => void;
  onUnfavorite: (id: string) => void;
}) {
  const { t } = useI18n();
  const collections = [
    { id: "recommended", label: t("assistant.recommendedLooks"), empty: "", looks: recommendations.map(item => ({ ...item, label: t(`assistant.outfit.${item.id}`), favoriteID: undefined as string | undefined })) },
    { id: "favorites", label: t("assistant.favoriteLooksTab"), empty: t("assistant.favoriteAppearanceHint"), looks: favorites.map((item, index) => ({ ...item, label: t("assistant.favoriteLookNumber", { number: index + 1 }), favoriteID: item.id })) },
    { id: "history", label: t("assistant.historyLooks"), empty: t("assistant.noRecentLooks"), looks: history.map((appearance, index) => ({ id: JSON.stringify(appearance), appearance, label: t(index === 0 ? "assistant.previousLook" : "assistant.historyLookNumber", { number: index + 1 }), favoriteID: undefined as string | undefined })) },
  ];
  return <div data-assistant-library className="grid gap-2">
    {collections.map(collection => <section key={collection.id} data-assistant-collection={collection.id} aria-label={collection.label} className="min-w-0">
      <h3 className="mb-1 text-sm font-medium">{collection.label}</h3>
      <AppearanceStrip id={collection.id} contentKey={JSON.stringify(collection.looks.map(look => look.id))}>
        {!collection.looks.length && <p className="flex h-22 items-center text-xs text-muted-foreground">{collection.empty}</p>}
        {collection.looks.map((look, index) => <div key={look.id} className="group/look relative min-w-0 shrink-0 basis-[calc((100%-1.125rem)/3.5)]">
          <Button type="button" variant="ghost" className={`${appearanceCardClassName} h-22 w-full`}
            data-assistant-recommendation={collection.id === "recommended" ? look.id : undefined}
            data-assistant-restore={collection.id === "history" ? index : undefined}
            data-assistant-use-favorite={look.favoriteID}
            aria-label={collection.id === "history" ? t("assistant.restoreAppearance", { number: index + 1 }) : collection.id === "favorites" ? t("assistant.useFavoriteAppearance", { number: index + 1 }) : look.label}
            aria-pressed={sameAssistantAppearance(look.appearance, value)} onClick={() => onRestore(look.appearance)}>
            <AssistantAvatar appearance={look.appearance} className="pointer-events-none size-14" />
            <span className="max-w-full truncate">{look.label}</span>
          </Button>
          {look.favoriteID && <AppTooltip content={t("assistant.removeFavoriteLook")}>
            <Button type="button" variant="secondary" size="icon" className="absolute right-1 top-1 size-5 rounded-md opacity-0 group-hover/look:opacity-100 group-focus-within/look:opacity-100"
              data-assistant-remove-favorite={look.favoriteID} aria-label={t("assistant.removeFavoriteLook")} aria-disabled={favoritesBusy}
              onClick={() => { if (!favoritesBusy) onUnfavorite(look.favoriteID!); }}><X className="size-3" /></Button>
          </AppTooltip>}
        </div>)}
      </AppearanceStrip>
    </section>)}
  </div>;
}
