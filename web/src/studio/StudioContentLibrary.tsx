import type { StudioIcon as StudioIconValue } from "@/contracts/studio";
import { useMemo, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { useI18n } from "@/i18n";
import { SectionSearchInput } from "@/components/SectionSearchInput";
import { Button } from "@/components/ui/button";
import { AppTooltip } from "@/components/AppTooltip";
import { Archive, Palette, Trash2 } from "@/components/icons";
import { StudioItemIcon } from "@/components/studio/StudioItemIcon";
import { SectionLanding } from "@/components/SectionLanding";
import type { StudioItem } from "@/contracts/studio";
import { studioItemDisplayName } from "./itemDisplayName";
import { isInstalledWidget, useRemoveStudioItem } from "./useRemoveStudioItem";
import { ItemAppearanceDialog } from "./ItemAppearanceDialog";
import { invalidateStudioItems, studioKeys, updateItemAppearance } from "./client";
import { useLibrary } from "@/components/workspace/useLibrary";
import { LibraryFavoriteButton } from "@/components/workspace/LibraryFavoriteButton";
import { cn } from "@/lib/utils";

export function StudioContentLibrary({ token, sessionID, items, onOpen, focusSearch }: {
  token: string; sessionID?: string; items: StudioItem[]; onOpen: (id: string) => void; focusSearch: boolean;
}) {
  const { locale, t } = useI18n();
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<"all" | "favorites" | "page" | "sheet" | "widget">("all");
  const removal = useRemoveStudioItem(token);
  const client = useQueryClient();
  const [appearance, setAppearance] = useState<StudioItem>();
  const library = useLibrary(token, sessionID || "");

  const favoriteItems = useMemo(() => {
    if (!library.data?.entries || !items) return [];
    const itemMap = new Map(items.map(item => [item.id, item]));
    const favoriteEntries = library.data.entries
      .filter(entry => entry.kind === "studio" && Boolean(entry.favoriteID) && Boolean(entry.savedItemID));

    favoriteEntries.sort((a, b) => {
      const timeA = a.createdAt ? Date.parse(a.createdAt) : 0;
      const timeB = b.createdAt ? Date.parse(b.createdAt) : 0;
      return timeB - timeA;
    });

    return favoriteEntries
      .map(entry => itemMap.get(entry.savedItemID!))
      .filter((item): item is StudioItem => Boolean(item));
  }, [library.data?.entries, items]);

  const updateAppearance = useMutation({
    mutationFn: ({ item, icon, iconColor }: { item: StudioItem; icon: StudioIconValue; iconColor: string }) => updateItemAppearance(token, item.id, item.revision, icon, iconColor),
    onSuccess: item => {
      client.setQueryData(studioKeys.detail(item.id), item);
      void invalidateStudioItems(client);
      setAppearance(undefined);
    },
    onError: error => toast.error(error.message),
  });

  const matching = useMemo(() => {
    const q = query.trim().toLocaleLowerCase(locale);
    if (kind === "favorites") {
      return favoriteItems.filter(item => studioItemDisplayName(item, locale).toLocaleLowerCase(locale).includes(q));
    }
    return items.filter(item => (kind === "all" || item.kind === kind)
      && studioItemDisplayName(item, locale).toLocaleLowerCase(locale).includes(q));
  }, [items, favoriteItems, kind, query, locale]);

  const favoriteIDSet = useMemo(() => new Set(favoriteItems.map(f => f.id)), [favoriteItems]);
  const showGrouped = kind === "all" && !query.trim() && favoriteItems.length > 0;
  const unstarredMatching = useMemo(() => {
    return matching.filter(item => !favoriteIDSet.has(item.id));
  }, [matching, favoriteIDSet]);

  const renderItem = (item: StudioItem) => {
    const isFavorited = favoriteIDSet.has(item.id);
    return (
      <div key={item.id} className="group flex items-center justify-between gap-2 rounded-lg px-2.5 py-1 transition-colors hover:bg-accent">
        <div className="flex min-w-0 flex-1 items-center gap-1.5">
          <button
            type="button"
            data-studio-library-item={item.id}
            className="flex min-w-0 items-center gap-3 py-2 text-left"
            onClick={() => onOpen(item.id)}
          >
            <StudioItemIcon kind={item.kind} icon={item.icon} iconColor={item.iconColor} size="xs" />
            <span className="truncate text-sm font-medium">{studioItemDisplayName(item, locale)}</span>
          </button>
          {sessionID && (
            <span className={cn("shrink-0", !isFavorited && "opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity")}>
              <LibraryFavoriteButton
                token={token}
                sessionID={sessionID}
                target={{ kind: "studio", savedItemID: item.id }}
              />
            </span>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {!isInstalledWidget(item) && (
            <AppTooltip content={t("studio.appearance")}>
              <Button
                variant="ghost"
                size="icon"
                className="size-8 text-muted-foreground hover:text-foreground"
                aria-label={t("studio.appearance")}
                onClick={() => setAppearance(item)}
              >
                <Palette className="size-4" />
              </Button>
            </AppTooltip>
          )}
          <AppTooltip content={t(isInstalledWidget(item) ? "studio.uninstall" : "studio.archive")}>
            <Button
              variant="ghost"
              size="icon"
              className="size-8 text-muted-foreground hover:text-foreground"
              disabled={removal.isPending}
              aria-label={t(isInstalledWidget(item) ? "studio.uninstall" : "studio.archive")}
              onClick={() => removal.remove(item)}
            >
              {isInstalledWidget(item) ? <Trash2 className="size-4" /> : <Archive className="size-4" />}
            </Button>
          </AppTooltip>
        </div>
      </div>
    );
  };

  return <SectionLanding description={null} title={t("studio.library")} data-studio-library
    badges={<div className="flex flex-wrap gap-1">
      {(["all", "favorites", "page", "sheet", "widget"] as const).map(value => <Button key={value} size="sm" className="h-9" variant={kind === value ? "secondary" : "ghost"}
        data-studio-library-filter={value} aria-pressed={kind === value} onClick={() => setKind(value)}>{t(value === "all" ? "studio.allContent" : value === "favorites" ? "rail.favorites" : value === "page" ? "rail.documents" : value === "sheet" ? "sheet.name" : "rail.widgets")}</Button>)}
    </div>}
    actions={<SectionSearchInput key={String(focusSearch)} autoFocus={focusSearch} data-studio-library-search
      aria-label={t("studio.search")} placeholder={t("rail.search")} value={query} onValueChange={setQuery} />}
  >
    {showGrouped ? (
      <div className="space-y-6">
        <div data-studio-library-favorites>
          <h3 className="mb-2 text-sm font-medium text-muted-foreground">{t("rail.favorites")}</h3>
          <div className="divide-y">
            {favoriteItems.map(renderItem)}
          </div>
        </div>
        <div>
          <h3 className="mb-2 text-sm font-medium text-muted-foreground">{t("studio.allContent")}</h3>
          <div className="divide-y" data-studio-library-results>
            {unstarredMatching.map(renderItem)}
          </div>
          {!unstarredMatching.length && <p className="py-6 text-sm text-muted-foreground">{t("studio.noMatch")}</p>}
        </div>
      </div>
    ) : (
      <div className="divide-y" data-studio-library-results>
        {matching.map(renderItem)}
        {!matching.length && <p className="py-6 text-sm text-muted-foreground">{t("studio.noMatch")}</p>}
      </div>
    )}
    {removal.dialog}
    {appearance && <ItemAppearanceDialog name={appearance.name} icon={appearance.icon} iconColor={appearance.iconColor}
      pending={updateAppearance.isPending} onClose={() => setAppearance(undefined)}
      onSave={(icon, iconColor) => updateAppearance.mutate({ item: appearance, icon, iconColor })} />}
  </SectionLanding>;
}
