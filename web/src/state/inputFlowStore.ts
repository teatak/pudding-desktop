import { create } from "zustand";

export type InputFlowRequest = {
  args: Record<string, unknown>;
  createdAt: string;
  id: string;
  sessionID: string;
  title: string;
};

type InputFlowState = {
  requests: InputFlowRequest[];
  // Attention subscriptions retain identities, never an independent question status.
  // Collapsing a panel must not forget an unanswered backend request.
  attentionRequests: InputFlowIdentity[];
  drafts: Record<string, Record<string, unknown>>;
  setDraft: (request: InputFlowIdentity, key: string, value: unknown) => void;
  clearDraft: (request: InputFlowIdentity) => void;
  addRequest: (request: InputFlowRequest) => void;
  removeRequest: (request: InputFlowIdentity) => void;
  acknowledgeAttention: (request: InputFlowIdentity) => void;
};

export type InputFlowIdentity = Pick<InputFlowRequest, "sessionID" | "id">;
export function selectConversationInputFlow(requests: InputFlowRequest[], sessionID: string, childSessionIDs: string[] = []) {
  return requests.find((request) => request.sessionID === sessionID || childSessionIDs.includes(request.sessionID));
}

export function inputFlowRequestKey(request: InputFlowIdentity) {
  return JSON.stringify([request.sessionID, request.id]);
}

export const useInputFlowStore = create<InputFlowState>((set) => ({
  requests: [],
  attentionRequests: [],
  drafts: {},
  setDraft: (request, key, value) => set((state) => {
    const id = inputFlowRequestKey(request);
    return {drafts: {...state.drafts, [id]: {...state.drafts[id], [key]: value}}};
  }),
  clearDraft: (request) => set((state) => { const drafts = {...state.drafts}; delete drafts[inputFlowRequestKey(request)]; return {drafts}; }),
  addRequest: (request) =>
    set((state) => ({
      requests: [...state.requests.filter((item) => item.sessionID !== request.sessionID), request],
      attentionRequests: state.attentionRequests.some(item => inputFlowRequestKey(item) === inputFlowRequestKey(request))
        ? state.attentionRequests : [...state.attentionRequests, { sessionID: request.sessionID, id: request.id }],
    })),
  removeRequest: (request) => set((state) => ({ requests: state.requests.filter((item) => item.sessionID !== request.sessionID || item.id !== request.id) })),
  acknowledgeAttention: (request) => set((state) => ({ attentionRequests: state.attentionRequests.filter(item => inputFlowRequestKey(item) !== inputFlowRequestKey(request)) })),
}));

export function showInputFlow(input: {
  id?: string;
  args: Record<string, unknown>;
  sessionID: string;
  title: string;
}): InputFlowRequest {
  const request: InputFlowRequest = {
    args: input.args,
    createdAt: new Date().toISOString(),
    id: input.id ?? newRequestID(),
    sessionID: input.sessionID,
    title: input.title,
  };
  useInputFlowStore.getState().addRequest(request);
  return request;
}

export function dismissInputFlow(request: InputFlowRequest) {
  useInputFlowStore.getState().removeRequest(request);
}

function newRequestID() {
  if (typeof crypto?.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `input-flow-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}
