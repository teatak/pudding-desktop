import { hasAPIAuthentication } from "@/state/apiTransport";
import { useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "@/lib/notifications";
import { deleteLibraryFavorite, listLibrary, putLibraryFavorite } from "@/api/client";
import { queryKeys } from "@/api/queryKeys";
import { hasDirectoryRows, projectDirectoryQuery, projectRootsQuery } from "@/components/project/projectTreeRows";
import type { LibraryFavoriteInput } from "@/contracts/api";
import { useI18n } from "@/i18n";

export function useSessionFiles(token: string, sessionID: string, active: boolean) {
    const enabled = active && Boolean(sessionID) && hasAPIAuthentication(token);
    const rootsQuery = useQuery({ ...projectRootsQuery(token, sessionID), enabled });
    const roots = rootsQuery.data?.roots ?? [];
    // An authorized folder is useful even when empty. A scratch folder alone must have visible content.
    const scratchOnly = roots.length === 1 && roots[0].temporary;
    const scratchQueries = scratchOnly
        ? [{ ...projectDirectoryQuery(token, sessionID, roots[0].id, "."), enabled }]
        : [];
    const [scratch] = useQueries({ queries: scratchQueries });
    if (!enabled) return;
    const query = rootsQuery.isError ? rootsQuery : scratch ?? rootsQuery;
    return {
        available: !query.isError && (scratchOnly ? hasDirectoryRows(scratch) : roots.length > 0),
        query,
    };
}

export function useLibrary(token: string, sessionID: string, enabled = true) {
    return useQuery({ queryKey: queryKeys.library(sessionID), queryFn: () => listLibrary(token, sessionID), enabled: enabled && hasAPIAuthentication(token) && Boolean(sessionID), staleTime: 10000 });
}
export function useLibraryFavorite(token: string, sessionID: string) {
    const queryClient = useQueryClient();
    const { t } = useI18n();
    return useMutation({
        mutationFn: (action: {
            favoriteID: string;
        } | {
            target: LibraryFavoriteInput;
        }) => "favoriteID" in action
            ? deleteLibraryFavorite(token, sessionID, action.favoriteID) : putLibraryFavorite(token, sessionID, action.target),
        onSuccess: () => queryClient.invalidateQueries({ queryKey: ["library"] }),
        onError: () => toast.error(t("workspace.favoriteFailed")),
    });
}
