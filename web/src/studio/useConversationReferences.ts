import { useState } from "react";
import { newClientID } from "@/lib/id";
import { studioReferenceKey, type StudioReference, type StudioReferenceInput } from "@/lib/studioReferences";

export function useConversationReferences() {
  const [open, setOpen] = useState(false);
  const [references, setReferences] = useState<StudioReference[]>([]);
  return {
    open, setOpen, references,
    add: (input: StudioReferenceInput) => {
      setReferences((current) => {
        const key = studioReferenceKey(input);
        const previous = current.find((reference) => studioReferenceKey(reference) === key);
        // A reselected cell can have the same quote while its surrounding value changed.
        if (previous && (!("cell" in input) || !("cell" in previous) || input.cell?.cellValue === previous.cell?.cellValue)) return current;
        const reference = { ...input, id: newClientID() };
        return previous ? current.map((entry) => entry === previous ? reference : entry) : [...current, reference];
      });
      setOpen(true);
    },
    remove: (id: string) => setReferences((current) => current.filter((reference) => reference.id !== id)),
    sent: (ids: string[]) => setReferences((current) => current.filter((reference) => !ids.includes(reference.id))),
  };
}
