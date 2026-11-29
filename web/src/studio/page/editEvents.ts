import type { QueryClient } from "@tanstack/react-query";
import { pageEditOperation, pageEditState, type PageEditState } from "@/contracts/studio";
import { studioKeys } from "../client";

// Publish the begin result immediately. Waiting for the next discovery poll
// loses the caret entirely when a model completes a short edit within a second.
export function receivePageEditOperation(client: QueryClient, result: unknown) {
  const reply = result as { itemID?: string; editState?: unknown } | null;
  const final = pageEditState.safeParse(reply?.editState);
  if (final.success && typeof reply?.itemID === "string") {
    const key = studioKeys.edits(reply.itemID);
    client.setQueryData<PageEditState>(key, current => {
      if (final.data.operations.some(op => current?.operations.some(old => old.operationID === op.operationID && old.sequence > op.sequence))) return current;
      return { ...final.data, operations: final.data.operations.map(({ leaseToken: _token, target: _target, ...op }) => ({
        ...op, ranges: op.ranges?.map(({target: _text, ...range}) => range),
      })) };
    });
    return true;
  }
  const parsed = pageEditOperation.safeParse(result);
  if (!parsed.success) return false;
  const { leaseToken: _token, target: _target, ...operation } = parsed.data;
  operation.ranges = operation.ranges?.map(({ target: _text, ...range }) => range);
  const key = studioKeys.edits(operation.itemID);
  client.setQueryData<PageEditState>(key, current => {
    if (current && current.contentHash !== operation.contentHash) return current;
    const previous = current?.operations.find(op => op.operationID === operation.operationID);
    if (previous && previous.sequence >= operation.sequence) return current;
    return { contentHash: operation.contentHash, operations: [operation, ...(current?.operations ?? []).filter(op => op.operationID !== operation.operationID)] };
  });
  void client.invalidateQueries({ queryKey: key });
  return true;
}
