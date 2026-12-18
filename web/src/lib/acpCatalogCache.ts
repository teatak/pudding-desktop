import { z } from "zod";

import { acpCatalog } from "@/api/client";
import { isStandardACP, type AgentCatalog } from "@/lib/modelCatalog";

const snapshot = z.object({
  updatedAt: z.number().nonnegative(),
  catalog: acpCatalog.extend({ checkedModels: z.array(z.string()).optional() }),
});

function cacheKey(provider: string) {
  return `pudding.acpCatalog.v1:${provider}`;
}

export function readACPCatalogCache(provider: string) {
  if (!isStandardACP(provider)) return;
  try {
    const raw = window.localStorage.getItem(cacheKey(provider));
    if (!raw) return;
    const saved = snapshot.parse(JSON.parse(raw));
    if (saved.catalog.status === "ready") return saved;
  } catch {
    // Unavailable storage or a malformed snapshot falls back to live discovery.
  }
}

export function writeACPCatalogCache(provider: string, catalog?: AgentCatalog, updatedAt = Date.now()) {
  if (!isStandardACP(provider)) return;
  try {
    const key = cacheKey(provider);
    if (catalog?.status === "ready") {
      window.localStorage.setItem(key, JSON.stringify({ updatedAt, catalog }));
    } else {
      window.localStorage.removeItem(key);
    }
  } catch {
    // Discovery and the in-memory query cache still work without local storage.
  }
}
