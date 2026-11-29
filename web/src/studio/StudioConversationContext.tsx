import { createContext, useContext, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createStore } from "zustand/vanilla";
import { useStore } from "zustand";
import type { StudioConversationProps } from "./StudioConversation";
import { captureConversationReference, createConversationSource } from "./conversationReferences";

function createSources() {
  return createStore(() => ({ sources: {} as Record<string, StudioConversationProps> }));
}
const Sources = createContext<ReturnType<typeof createSources> | null>(null);

export function StudioConversationProvider({ children }: { children: ReactNode }) {
  const [sources] = useState(createSources);
  return <Sources.Provider value={sources}>{children}</Sources.Provider>;
}

// A source keeps its own preparation identity even after another tab is selected.
export function StudioConversationSource(props: StudioConversationProps) {
  const store = useContext(Sources)!;
  const latest = useRef(props); latest.current = props;
  const prepare = useRef(props.prepare); prepare.current = props.prepare;
  const [source] = useState(() => createConversationSource(prepare));
  const signature = JSON.stringify([props.item, props.contextKey, props.open, props.visible, props.references]);
  useLayoutEffect(() => {
    props.references.forEach(reference => captureConversationReference(reference, source));
    const entry = {
      ...props, prepare: source,
      setOpen: (open: boolean) => latest.current.setOpen(open),
      onRemove: (id: string) => latest.current.onRemove(id),
      onSent: (ids: string[]) => latest.current.onSent(ids),
      registerSession: props.registerSession ? (id: string) => latest.current.registerSession!(id) : undefined,
    };
    store.setState(state => ({ sources: { ...state.sources, [props.item.id]: entry } }));
  }, [store, signature, source]);
  useLayoutEffect(() => () => {
    store.setState(state => { const sources = { ...state.sources }; delete sources[props.item.id]; return { sources }; });
  }, [store, props.item.id]);
  return null;
}

export function useStudioConversationSource(itemID?: string) {
  const store = useContext(Sources)!;
  const sources = useStore(store, state => state.sources);
  const source = itemID ? sources[itemID] : undefined;
  const references = useMemo(() => Object.values(sources).flatMap(entry => entry.references), [sources]);
  return {
    source, references,
    remove: (id: string) => Object.values(store.getState().sources).forEach(entry => entry.onRemove(id)),
    sent: (ids: string[]) => Object.values(store.getState().sources).forEach(entry => entry.onSent(ids)),
  };
}
