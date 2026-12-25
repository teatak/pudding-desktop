import { useQueryClient } from "@tanstack/react-query";
import { createContext, useMemo, type ReactNode } from "react";

import type { ProjectBrowserRoot } from "@/api/client";
import { useI18n } from "@/i18n";
import { toast } from "@/lib/notifications";
import { requestProjectFileReveal, type ProjectFileRevealInput } from "@/state/projectRevealStore";
import { projectBrowserError } from "./projectErrors";
import { resolveProjectFileReveal } from "./projectReveal";
import { projectRootsQuery } from "./projectTreeRows";

type ProjectFileNavigation = {
  parentSessionID?: string;
  revealFile: (input: ProjectFileRevealInput, root?: ProjectBrowserRoot) => void;
};

const localNavigation: ProjectFileNavigation = { revealFile: requestProjectFileReveal };
export const ProjectFileNavigationContext = createContext(localNavigation);

// Only the shared project belongs in the parent's tab. Child-only directories
// and scratch files must still open under the session that owns them.
export function ChildProjectNavigation({ token, parentSessionID, children }: {
  token: string;
  parentSessionID?: string;
  children: ReactNode;
}) {
  const client = useQueryClient();
  const { t } = useI18n();
  const navigation = useMemo((): ProjectFileNavigation => {
    if (!parentSessionID) return localNavigation;
    return {
      parentSessionID,
      revealFile(input, resolvedRoot) {
        const open = (root?: ProjectBrowserRoot) => {
          if (!root?.sources?.includes("project")) return requestProjectFileReveal(input);
          requestProjectFileReveal({
            ...input, sessionID: parentSessionID,
            fallback: input.fallback && { ...input.fallback, sessionID: parentSessionID },
          });
        };
        // Markdown links already resolved their root. Tool results can supply
        // just a path, so look it up in the source session on demand.
        if (resolvedRoot) return open(resolvedRoot);
        void client.fetchQuery(projectRootsQuery(token, input.sessionID)).then(({ roots }) => {
          const selection = resolveProjectFileReveal(roots, input);
          open(roots.find(item => item.id === selection?.rootID));
        }).catch(error => toast.warning(projectBrowserError(error, t)));
      },
    };
  }, [client, parentSessionID, t, token]);
  return <ProjectFileNavigationContext.Provider value={navigation}>{children}</ProjectFileNavigationContext.Provider>;
}
