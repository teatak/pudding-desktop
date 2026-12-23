import { createElement, useState, type ReactNode } from "react";
import { type QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRootRoute, createRouter, RouterContextProvider } from "@tanstack/react-router";

export function TestProviders({ client, children }: { client: QueryClient; children?: ReactNode }) {
  const [router] = useState(() => createRouter({ routeTree: createRootRoute(), history: createMemoryHistory({ initialEntries: ["/"] }) }));
  return createElement(RouterContextProvider, { router, children: createElement(QueryClientProvider, { client, children }) });
}
