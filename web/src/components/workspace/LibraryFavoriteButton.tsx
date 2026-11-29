import { AppTooltip } from "@/components/AppTooltip";
import { Star } from "@/components/icons";
import { ShellActionButton } from "@/components/ShellActionButton";
import { Spinner } from "@/components/Spinner";
import type { LibraryFavoriteInput } from "@/contracts/api";
import { useI18n } from "@/i18n";
import { useLibrary, useLibraryFavorite } from "./useLibrary";
export function LibraryFavoriteButton({ token, sessionID, target }: {
    token: string;
    sessionID: string;
    target: LibraryFavoriteInput;
}) {
    const { t } = useI18n();
    const library = useLibrary(token, sessionID);
    const mutation = useLibraryFavorite(token, sessionID);
    const entry = library.data?.entries.find((e) => e.kind === target.kind && (target.kind === "studio" ? e.savedItemID === target.savedItemID : e.url === target.url));
    const label = t(entry?.favoriteID ? "workspace.unfavorite" : "workspace.favorite");
    // 与工具栏里其他图标按钮共用外框按钮的悬停/按下底色；已收藏靠实心星表达，不画选中底色。
    return <AppTooltip content={label}><ShellActionButton aria-label={label} aria-pressed={Boolean(entry?.favoriteID)} data-selected-background="none" size="icon-sm" disabled={!library.isSuccess || mutation.isPending} onClick={() => mutation.mutate(entry?.favoriteID ? { favoriteID: entry.favoriteID } : { target })}>
  {mutation.isPending ? <Spinner className="size-3.5"/> : <Star className={entry?.favoriteID ? "size-3.5 fill-current text-amber-500" : "size-3.5"}/>}
 </ShellActionButton></AppTooltip>;
}
