import { create } from "zustand";

import type { ApprovalMode, ApprovalModel, ExecutionModel } from "@/contracts/api";
import type { ContentPart } from "@/api/client";
import type { DraftAttachment } from "@/lib/attachmentUploads";
import { newClientID } from "@/lib/id";
import type { LocalFolderPath } from "@/lib/localFolders";
import type { DraftPartOrderItem } from "@/lib/submitParts";

export type DraftModelValue = { provider?: string; model?: string; codexAccountID?: string };
export type { DraftAttachment } from "@/lib/attachmentUploads";

type DraftListUpdate<T> = T[] | ((current: T[]) => T[]);

export type DraftSubmitInput = {
  text: string;
  parts: ContentPart[];
  provider: string;
  model: string;
  codexAccountID?: string;
  executionModel?: ExecutionModel;
  projectID?: string;
  approvalMode?: ApprovalMode;
  approvalModel?: ApprovalModel;
  widgetDraft?: string;
  reasoningEffort: string;
  title: string;
};
export type DraftSubmission = {
  clientRequestID: string;
  clientMessageID: string;
  input: DraftSubmitInput;
  snapshot: Omit<DraftContent, "submission">;
};

export type DraftContent = {
  codexModel?: DraftModelValue;
  executionModel?: ExecutionModel;
  attachments: DraftAttachment[];
  localFolders: LocalFolderPath[];
  partOrder: DraftPartOrderItem[];
  text: string;
  submission?: DraftSubmission;
};

type DraftState = {
  drafts: Record<string, DraftContent>;
  model: DraftModelValue;
  setAttachments: (key: string, update: DraftListUpdate<DraftAttachment>) => void;
  setLocalFolders: (key: string, update: DraftListUpdate<LocalFolderPath>) => void;
  setPartOrder: (key: string, update: DraftListUpdate<DraftPartOrderItem>) => void;
  setText: (key: string, text: string) => void;
  setModel: (model: DraftModelValue, draftKey?: string) => void;
  setExecutionModel: (key: string, executionModel: ExecutionModel | undefined) => void;
  clear: (key: string) => void;
  prepareSubmission: (key: string, input: DraftSubmitInput) => DraftSubmission;
  acknowledgeSubmission: (key: string, submission: DraftSubmission) => DraftContent | undefined;
};

export const defaultDraftKey = "chat";
export const widgetDraftKey = (itemID: string) => `widget:${itemID}`;
export const emptyDraftContent: DraftContent = { attachments: [], localFolders: [], partOrder: [], text: "" };

const LAST_MODEL_STORAGE_KEY = "pudding.lastModel";

function readLastModel(): DraftModelValue {
  if (typeof window === "undefined") {
    return {};
  }
  try {
    const raw = window.localStorage.getItem(LAST_MODEL_STORAGE_KEY);
    if (!raw) {
      return {};
    }
    const parsed = JSON.parse(raw) as DraftModelValue;
    if (typeof parsed.provider === "string" && typeof parsed.model === "string" && parsed.provider && parsed.model) {
      return { provider: parsed.provider, model: parsed.model };
    }
  } catch {
    // localStorage 可能被禁用;draft 继续使用内存态。
  }
  return {};
}

function writeLastModel(model: DraftModelValue) {
  if (typeof window === "undefined") {
    return;
  }
  try {
    if (model.provider && model.model) {
      window.localStorage.setItem(LAST_MODEL_STORAGE_KEY, JSON.stringify({ provider: model.provider, model: model.model }));
      return;
    }
    window.localStorage.removeItem(LAST_MODEL_STORAGE_KEY);
  } catch {
    // 忽略持久化失败。
  }
}

// 新会话的本地草稿。持久化由 draftPersistence 处理，提交成功只清理本次快照。
export const useDraftStore = create<DraftState>((set, get) => ({
  drafts: {},
  model: readLastModel(),
  setAttachments: (key, update) => set((state) => {
    const current = state.drafts[key] || emptyDraftContent;
    const attachments = applyDraftListUpdate(current.attachments, update);
    if (attachments === current.attachments) return state;
    return { drafts: { ...state.drafts, [key]: { ...current, attachments } } };
  }),
  setLocalFolders: (key, update) => set((state) => ({ drafts: { ...state.drafts, [key]: { ...(state.drafts[key] || emptyDraftContent), localFolders: applyDraftListUpdate(state.drafts[key]?.localFolders || [], update) } } })),
  setPartOrder: (key, update) => set((state) => ({ drafts: { ...state.drafts, [key]: { ...(state.drafts[key] || emptyDraftContent), partOrder: applyDraftListUpdate(state.drafts[key]?.partOrder || [], update) } } })),
  setText: (key, text) => set((state) => ({ drafts: { ...state.drafts, [key]: { ...(state.drafts[key] || emptyDraftContent), text } } })),
  setExecutionModel: (key, executionModel) => set((state) => ({
    drafts: { ...state.drafts, [key]: { ...(state.drafts[key] || emptyDraftContent), executionModel } },
  })),
  setModel: ({ codexAccountID, ...model }, key) => {
    // Only the provider and model are global preferences. Keep an explicit
    // registration with the draft until the first message is acknowledged.
    writeLastModel(model);
    set(state => {
      if (!key || !codexAccountID && !state.drafts[key]?.codexModel) return { model };
      const draft = state.drafts[key] || emptyDraftContent;
      const codexModel = codexAccountID ? { ...model, codexAccountID } : undefined;
      return { model, drafts: { ...state.drafts, [key]: { ...draft, codexModel } } };
    });
  },
  clear: (key) => set((state) => ({ drafts: { ...state.drafts, [key]: { ...(state.drafts[key] || emptyDraftContent), text: "", partOrder: [], submission: undefined } } })),
  prepareSubmission: (key, input) => {
    const draft = get().drafts[key] || emptyDraftContent;
    const { submission: previous, ...snapshot } = draft;
    const sameConversation = previous && previous.input.projectID === input.projectID && previous.input.widgetDraft === input.widgetDraft;
    const submission = {
      clientRequestID: sameConversation ? previous.clientRequestID : newClientID(),
      clientMessageID: sameConversation && previous.input.text === input.text && JSON.stringify(previous.input.parts) === JSON.stringify(input.parts) ? previous.clientMessageID : newClientID(),
      input,
      snapshot,
    };
    set({ drafts: { ...get().drafts, [key]: { ...draft, submission } } });
    return submission;
  },
  acknowledgeSubmission: (key, submission) => {
    const current = get().drafts[key];
    if (!current || current.submission !== submission) return;
    const { snapshot } = submission;
    // Entries are immutable: additions and replacements (including uploads
    // completing later) belong to the next draft, even if their IDs match.
    const attachments = current.attachments.filter((item) => !snapshot.attachments.includes(item));
    const localFolders = current.localFolders.filter((item) => !snapshot.localFolders.includes(item));
    for (const item of current.attachments) {
      if (!attachments.includes(item) && item.previewURL) URL.revokeObjectURL(item.previewURL);
    }
    const remaining = {
      attachment: new Set(attachments.map((item) => item.id)),
      local_folder: new Set(localFolders.map((item) => item.id)),
      project_reference: new Set<string>(),
    };
    const draft = {
      attachments, localFolders,
      ...(current.codexModel !== snapshot.codexModel ? { codexModel: current.codexModel } : {}),
      ...(current.executionModel !== snapshot.executionModel ? { executionModel: current.executionModel } : {}),
      text: current.text === snapshot.text ? "" : current.text,
      partOrder: current.partOrder.filter((item) => remaining[item.type].has(item.id)),
    };
    set((state) => ({ drafts: { ...state.drafts, [key]: draft } }));
    return draft;
  },
}));

function applyDraftListUpdate<T>(current: T[], update: DraftListUpdate<T>) {
  return typeof update === "function" ? update(current) : update;
}
