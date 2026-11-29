import type { StudioReference } from "@/lib/studioReferences";
import { newClientID } from "@/lib/id";
import { pageSelectionReference, type SelectionComment } from "@/lib/selectionComment";

export type PageQuote = { id: string; selection: SelectionComment };

// The draft owns the selection snapshot even after another target consumes or
// removes the editor's pending quote. Weak keys keep its lifetime with the card.
const snapshots = new WeakMap<StudioReference, SelectionComment>();
export function pageQuoteReference(quote: PageQuote, source: Parameters<typeof pageSelectionReference>[1]) {
  const reference = { ...pageSelectionReference(quote.selection, source), id: quote.id };
  snapshots.set(reference, quote.selection);
  return reference;
}
export const pageQuoteSelection = (reference: StudioReference) => snapshots.get(reference);

export function addPageQuote(quotes: PageQuote[], selection: SelectionComment): PageQuote[] {
  const index = quotes.findIndex((quote) => JSON.stringify(quote.selection.range) === JSON.stringify(selection.range)
    && quote.selection.text === selection.text);
  if (index >= 0 && quotes[index].selection.body === selection.body) return quotes;
  const quote = { id: newClientID(), selection };
  // Reselecting the same range refreshes a stale snapshot instead of duplicating its card.
  return index < 0 ? [...quotes, quote] : quotes.map((entry, i) => i === index ? quote : entry);
}
