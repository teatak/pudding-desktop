import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { listStudioItems, studioKeys } from "@/studio/client";
import { isInstalledWidget, useRemoveStudioItem } from "@/studio/useRemoveStudioItem";
import type { LibraryEntry } from "@/contracts/api";
import {
  AppDropdownMenuItem,
  AppDropdownMenuSeparator,
} from "@/components/AppMenu";
import { Star, Archive, Trash2 } from "@/components/icons";
import { useI18n } from "@/i18n";
import { LibraryResourceIcon, LibraryResourceRow, type LibraryResourceLayout } from "./LibraryResourceRow";
import { libraryDescription, type LibraryTile } from "./libraryPresentation";
import { useLibraryFavorite } from "./useLibrary";

export function LibraryRows({
  entries,
  token,
  sessionID,
  onOpen,
  layout = "row",
  disabled,
  openedItemIDs,
  outputTime,
}: {
  entries: LibraryTile[];
  layout?: Exclude<LibraryResourceLayout, "visit">;
  disabled?: boolean;
  openedItemIDs?: ReadonlySet<string>;
  outputTime?: ReactNode;
  token: string;
  sessionID: string;
  onOpen: (entry: LibraryEntry) => void;
}) {
  const { t } = useI18n();
  const favorite = useLibraryFavorite(token, sessionID);
  const items = useQuery({ queryKey: studioKeys.all, queryFn: () => listStudioItems(token), enabled: entries.some((entry) => !!entry.savedItemID) });
  const removal = useRemoveStudioItem(token);
  return <>{removal.dialog}{entries.map((entry) => {
    const item = items.data?.items.find((item) => item.id === entry.savedItemID);
    const display = libraryDescription(entry, t);
    const opened = entry.savedItemID && openedItemIDs?.has(entry.savedItemID);
    return (
      <LibraryResourceRow
        layout={layout}
        outputTime={outputTime}
        key={entry.id}
        savedItemID={entry.savedItemID}
        starred={layout === "tile" && Boolean(entry.favoriteID)}
        openedAt={entry.openedAt}
        {...display}
        description={(layout === "card" || layout === "tile") && entry.kind === "studio"
          ? [display.kind, opened && t("studio.opened")].filter(Boolean).join(" · ")
          : display.description}
        icon={
          <LibraryResourceIcon entry={entry} layout={layout} />
        }
        date={entry.updatedAt}
        dateLabel={t("workspace.resourceUpdatedAt")}
        available={entry.available}
        disabled={disabled}
        onOpen={() => onOpen(entry)}
        details={[
          { label: t("workspace.recentType"), value: display.kind },
          { label: t("workspace.resourceSource"), value: display.source },
          { label: t("workspace.resourceLocation"), value: display.location },
          { label: t("workspace.resourceVersion"), value: display.version },
        ]}
        actions={
          <>
            <AppDropdownMenuItem
              disabled={favorite.isPending}
              onSelect={() => {
                if (entry.favoriteID)
                  favorite.mutate({ favoriteID: entry.favoriteID });
                else if (entry.savedItemID)
                  favorite.mutate({
                    target: { kind: "studio", savedItemID: entry.savedItemID },
                  });
              }}
            >
              <Star className={entry.favoriteID ? "fill-current" : ""} />
              {t(
                entry.favoriteID
                  ? "workspace.unfavorite"
                  : "workspace.favorite",
              )}
            </AppDropdownMenuItem>
            {item ? (
              <>
                <AppDropdownMenuSeparator />
                <AppDropdownMenuItem
                  disabled={removal.isPending}
                  onSelect={() => removal.remove(item)}
                >
                  {isInstalledWidget(item) ? <Trash2 /> : <Archive />}
                  {t(isInstalledWidget(item) ? "studio.uninstall" : "studio.archive")}
                </AppDropdownMenuItem>
              </>
            ) : null}
          </>
        }
      />
    );
  })}</>;
}
