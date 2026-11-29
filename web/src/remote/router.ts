import { createRootRoute, createRoute, createRouter, redirect, type RouterHistory } from "@tanstack/react-router";
import type { ReactElement } from "react";
import { remotePath } from "./protocol";
import { appSearchSchema } from "@/lib/route";
export function createRemoteRouter(desktopID: string, component: () => ReactElement, history?: RouterHistory) {
  const root = createRootRoute({ component });
  const index = createRoute({ getParentRoute: () => root, path: "/", validateSearch: appSearchSchema });
  const session = createRoute({ getParentRoute: () => root, path: "/s/$sessionID", validateSearch: appSearchSchema,
    beforeLoad: ({ params, search }) => { throw redirect({ to: "/", search: { ...search, session: params.sessionID }, replace: true }); },
  });
  const pair = createRoute({ getParentRoute: () => root, path: "/pair", beforeLoad: () => { throw redirect({ to: "/", replace: true }); } });
  return createRouter({ routeTree: root.addChildren([index, session, pair]), basepath: remotePath(desktopID), history });
}
