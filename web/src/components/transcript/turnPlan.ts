import type { ContentPart, Message } from "@/api/client";
import type { AssistantOverlay, AssistantOverlayPart } from "@/state/overlayStore";

import type { AssistantOutputVM, TranscriptTurnVM } from "./types";

export const PLAN_UPDATE_TOOL = "builtin_plan_update";
export const ANTIGRAVITY_UPDATE_STEPS_TOOL = "antigravity.update_steps";

export type TurnPlanStepStatus = "pending" | "in_progress" | "completed";

export type TurnPlanStep = {
  step: string;
  status: TurnPlanStepStatus;
};

export type TurnPlanVM = {
  steps: TurnPlanStep[];
  completedCount: number;
  totalCount: number;
  currentStepIndex: number;
  currentStep?: TurnPlanStep;
};

export function isTurnPlanToolName(name: string | undefined): boolean {
  return name === PLAN_UPDATE_TOOL || name === ANTIGRAVITY_UPDATE_STEPS_TOOL;
}

function parseJSONObject(value: unknown): Record<string, unknown> | undefined {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  if (typeof value !== "string" || !value.trim()) {
    return undefined;
  }
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}

function normalizeStatus(raw: unknown): TurnPlanStepStatus {
  if (raw === "completed" || raw === "done") {
    return "completed";
  }
  if (raw === "in_progress" || raw === "running") {
    return "in_progress";
  }
  return "pending";
}

function parseBuiltinPlanSteps(value: unknown, requireOk = false): TurnPlanStep[] | undefined {
  const record = parseJSONObject(value);
  if (!record || (requireOk && record.ok === false) || !Array.isArray(record.plan)) {
    return undefined;
  }
  const steps: TurnPlanStep[] = [];
  for (const item of record.plan) {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      continue;
    }
    const entry = item as Record<string, unknown>;
    const step = typeof entry.step === "string" ? entry.step.trim() : "";
    if (!step) {
      continue;
    }
    steps.push({ step, status: normalizeStatus(entry.status) });
  }
  return steps.length > 0 ? steps : undefined;
}

function parseAntigravitySteps(value: unknown): TurnPlanStep[] | undefined {
  const record = parseJSONObject(value);
  if (!record || !Array.isArray(record.steps)) {
    return undefined;
  }
  const steps: TurnPlanStep[] = [];
  for (const item of record.steps) {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      continue;
    }
    const entry = item as Record<string, unknown>;
    const rawTitle = typeof entry.title === "string" ? entry.title : typeof entry.step === "string" ? entry.step : "";
    const step = rawTitle.trim();
    if (!step) {
      continue;
    }
    steps.push({ step, status: normalizeStatus(entry.status) });
  }
  return steps.length > 0 ? steps : undefined;
}

function stepsFromContentPart(part: ContentPart): TurnPlanStep[] | undefined {
  if (part.type === "tool_use") {
    if (part.name === PLAN_UPDATE_TOOL) {
      return parseBuiltinPlanSteps(part.args);
    }
    if (part.name === ANTIGRAVITY_UPDATE_STEPS_TOOL) {
      return parseAntigravitySteps(part.args);
    }
    return undefined;
  }
  if (part.type === "tool_result") {
    if (part.ok === false) {
      return undefined;
    }
    if (part.name === PLAN_UPDATE_TOOL) {
      return parseBuiltinPlanSteps(part.content, true);
    }
    return undefined;
  }
  return undefined;
}

function stepsFromOverlayPart(part: AssistantOverlayPart): TurnPlanStep[] | undefined {
  if (part.type !== "tool") {
    return undefined;
  }
  if (part.name === PLAN_UPDATE_TOOL) {
    const fromResult = part.resultOk !== false ? parseBuiltinPlanSteps(part.resultContent, true) : undefined;
    return fromResult || parseBuiltinPlanSteps(part.argsText);
  }
  if (part.name === ANTIGRAVITY_UPDATE_STEPS_TOOL) {
    return parseAntigravitySteps(part.argsText);
  }
  return undefined;
}

function scanMessages(messages: Message[] | undefined, onSteps: (steps: TurnPlanStep[]) => void) {
  if (!messages?.length) {
    return;
  }
  for (const message of messages) {
    for (const part of message.parts) {
      const steps = stepsFromContentPart(part);
      if (steps) {
        onSteps(steps);
      }
    }
  }
}

function scanOverlay(
  overlay: Pick<AssistantOverlay, "parts" | "previousSegments"> | undefined,
  onSteps: (steps: TurnPlanStep[]) => void,
) {
  if (!overlay) {
    return;
  }
  if (overlay.previousSegments?.length) {
    for (const segment of overlay.previousSegments) {
      for (const part of segment.overlay.parts) {
        const steps = stepsFromOverlayPart(part);
        if (steps) {
          onSteps(steps);
        }
      }
    }
  }
  for (const part of overlay.parts) {
    const steps = stepsFromOverlayPart(part);
    if (steps) {
      onSteps(steps);
    }
  }
}

function scanAssistant(assistant: AssistantOutputVM | undefined, onSteps: (steps: TurnPlanStep[]) => void) {
  if (!assistant) {
    return;
  }
  if (assistant.kind === "canonical") {
    scanMessages(assistant.messages, onSteps);
    return;
  }
  if (assistant.kind === "live") {
    scanMessages(assistant.messages, onSteps);
    scanOverlay(assistant.overlay, onSteps);
  }
}

export function extractTurnPlan(turn: Pick<TranscriptTurnVM, "assistant" | "sequence">): TurnPlanVM | undefined {
  let latest: TurnPlanStep[] | undefined;
  const record = (steps: TurnPlanStep[]) => {
    latest = steps;
  };
  scanAssistant(turn.assistant, record);
  if (turn.sequence?.length) {
    for (const item of turn.sequence) {
      if (item.kind === "assistant") {
        scanAssistant(item.assistant, record);
      }
    }
  }
  if (!latest || latest.length === 0) {
    return undefined;
  }
  const completedCount = latest.filter((item) => item.status === "completed").length;
  const currentStepIndex = latest.findIndex((item) => item.status === "in_progress");
  return {
    steps: latest,
    completedCount,
    totalCount: latest.length,
    currentStepIndex,
    currentStep: currentStepIndex >= 0 ? latest[currentStepIndex] : undefined,
  };
}
