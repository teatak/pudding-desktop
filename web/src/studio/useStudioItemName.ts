import { useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { StudioItem } from "@/contracts/studio";
import { invalidateStudioItems, renameStudioItem, studioKeys } from "./client";

export function useStudioItemName(token: string, item: StudioItem) {
  const client = useQueryClient();
  const [draft, setDraft] = useState({ id: item.id, base: item.name, value: item.name });
  const pending = useRef<Promise<void>>(undefined);
  // External metadata follows canonical state only while the input is clean.
  // Changing items resets the input before rendering the new target.
  if (draft.id !== item.id || draft.base !== item.name) {
    setDraft({ id: item.id, base: item.name,
      value: draft.id === item.id && draft.value !== draft.base ? draft.value : item.name });
  }
  const setName = (value: string) => setDraft({ id: item.id, base: item.name, value });
  const save = async () => {
    const name = draft.value.trim();
    if (!name) return;
    // Blur events can overlap. Serialize writes and use the revision confirmed
    // by the preceding save, without dropping the later input.
    while (pending.current) await pending.current;
    const current = client.getQueryData<StudioItem>(studioKeys.detail(item.id)) ?? item;
    if (name === current.name) return;
    const writing = (async () => {
      const updated = await renameStudioItem(token, current, name);
      const confirmed = client.setQueryData<StudioItem>(studioKeys.detail(item.id), latest =>
        latest && latest.revision > updated.revision ? latest : updated)!;
      setDraft(latest => latest.id !== item.id ? latest : {
        ...latest, base: confirmed.name, value: latest.value === draft.value ? confirmed.name : latest.value,
      });
      await invalidateStudioItems(client);
    })();
    pending.current = writing;
    try { await writing; }
    finally { if (pending.current === writing) pending.current = undefined; }
  };
  return { name: draft.value, setName, save };
}
