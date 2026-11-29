import type { QueryClient } from "@tanstack/react-query";
import { request } from "@/api/client";
import { studioItem, type SheetBody, type StudioItem } from "@/contracts/studio";
import { newClientID } from "@/lib/id";
import { itemIconColors } from "./appearance";

type Input = { kind: "page"; name: string; body: string; nameFallback: string }
  | { kind: "sheet"; name: string; body: SheetBody };
type Attempt = { body: string; pending?: Promise<StudioItem> };
// Only unacknowledged creation intents survive here, across surface unmounts.
// Successful creation consumes its intent; the next click creates another item.
const clients = new WeakMap<QueryClient, Map<string, Attempt>>();

export function createNativeItem(client: QueryClient, token: string, intent: string, prepare: () => Input): Promise<StudioItem> {
  let attempts = clients.get(client);
  if (!attempts) { attempts = new Map(); clients.set(client, attempts); }
  const key = JSON.stringify([token, intent]);
  let attempt = attempts.get(key);
  if (!attempt) {
    const input = prepare();
    attempt = { body: JSON.stringify({ ...input, clientRequestID: newClientID(),
      icon: input.kind === "page" ? "file-text" : "sheet",
      iconColor: itemIconColors[Math.floor(Math.random() * itemIconColors.length)],
    }) };
    attempts.set(key, attempt);
  }
  if (!attempt.pending) {
    const current = attempt;
    current.pending = request(token, "/studio/items", studioItem, { method: "POST", body: current.body })
      .then(item => { if (attempts.get(key) === current) attempts.delete(key); return item; })
      .finally(() => { current.pending = undefined; });
  }
  return attempt.pending!;
}

// Compare source bytes before parsing CSV: parsing generates fresh row/column
// IDs. Equal files only reuse *unconfirmed* intents, never confirmed content.
export const nativeImportIntent = (scope: string, filename: string, source: string) => JSON.stringify([scope, filename, source]);
