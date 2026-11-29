import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRootRoute, createRoute, createRouter, RouterProvider } from "@tanstack/react-router";
import React from "react";
import ReactDOM from "react-dom/client";

import { App } from "@/App";
import { initComposerTestState } from "@/dev/composerTestState";
import "@/dev/reactPerformance";
import "@/styles.css";
import { startLocaleSync } from "@/i18n";
import { restoreInitialAppRoute, appSearchSchema } from "@/lib/route";
import { initAPIBase } from "@/state/apiBase";
import { startProjectFileDraftPersistence } from "@/state/projectFileDrafts";
import { startDraftPersistence } from "@/state/draftPersistence";
import { initShellMode } from "@/state/shell";
import {
  applyTheme,
  initThemeFromLaunch,
  readStoredTheme,
  startThemeSync,
} from "@/theme/theme";

initAPIBase();
startDraftPersistence();
startProjectFileDraftPersistence();
initShellMode();
initThemeFromLaunch();
if (import.meta.env.DEV) {
  initComposerTestState();
}

applyTheme(readStoredTheme());
startThemeSync();
startLocaleSync();
restoreInitialAppRoute();

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 5_000,
      retry: 1,
    },
  },
});

const rootRoute = createRootRoute({
  component: () => <App />,
});

const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/",
  validateSearch: appSearchSchema,
});

export { indexRoute };

const routeTree = rootRoute.addChildren([indexRoute]);

export const router = createRouter({
  routeTree,
  context: { queryClient },
});

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  </React.StrictMode>,
);
