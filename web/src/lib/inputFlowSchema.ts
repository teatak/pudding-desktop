export type FormInputFlowSchema = {
  steps: InputFlowStep[];
  title: string;
  type: "form";
};
export type RepeatInputFlowSchema = {
  afterItem?: InputFlowAfterItem;
  maxItems?: number;
  minItems?: number;
  nextSteps: InputFlowStep[];
  repeatSteps: InputFlowStep[];
  resultKey?: string;
  title: string;
  type: "repeat";
};
export type InputFlowSchema = FormInputFlowSchema | RepeatInputFlowSchema;
export type InputFlowStep = {
  allowCustom?: boolean;
  customField?: string;
  customLabel?: string;
  id: string;
  integer?: boolean;
  max?: number;
  maxFrom?: string;
  min?: number;
  options?: unknown[];
  placeholder?: string;
  required?: boolean;
  title: string;
  type:
    | "single_select"
    | "multi_select"
    | "number_input"
    | "text_input"
    | "phone_input"
    | "date_input"
    | "confirm";
};
export type InputFlowAfterItem = {
  actions?: Array<{ id: "continue" | "done"; label: string }>;
  title?: string;
};

// Tool acknowledgement and panel rendering must agree on whether a question
// can be shown. Preserve the panel's filtering rules for historical questions.
export function normalizeInputFlow(value: unknown): InputFlowSchema | null {
  const raw = parseRecord(value);
  if (!raw || (raw.type !== "form" && raw.type !== "repeat")) {
    return null;
  }
  const title = stringValue(raw.title);
  if (!title) {
    return null;
  }
  if (raw.type === "form") {
    const steps = Array.isArray(raw.steps) ? (raw.steps.map(normalizeStep).filter(Boolean) as InputFlowStep[]) : [];
    if (steps.length === 0) {
      return null;
    }
    return { steps, title, type: "form" };
  }
  if (!Array.isArray(raw.repeatSteps)) {
    return null;
  }
  const repeatSteps = raw.repeatSteps.map(normalizeStep).filter(Boolean) as InputFlowStep[];
  if (repeatSteps.length === 0) {
    return null;
  }
  return {
    afterItem: normalizeAfterItem(raw.afterItem),
    maxItems: numberValue(raw.maxItems),
    minItems: numberValue(raw.minItems),
    nextSteps: Array.isArray(raw.nextSteps) ? (raw.nextSteps.map(normalizeStep).filter(Boolean) as InputFlowStep[]) : [],
    repeatSteps,
    resultKey: stringValue(raw.resultKey) || "items",
    title,
    type: "repeat",
  };
}

function normalizeStep(value: unknown): InputFlowStep | null {
  const record = parseRecord(value);
  if (!record) {
    return null;
  }
  const type =
    record.type === "single_select" ||
    record.type === "multi_select" ||
    record.type === "number_input" ||
    record.type === "text_input" ||
    record.type === "phone_input" ||
    record.type === "date_input" ||
    record.type === "confirm"
      ? record.type
      : "";
  const id = stringValue(record.id) || (type === "confirm" ? "confirm" : "");
  const title = stringValue(record.title);
  if (!id || !title || !type) {
    return null;
  }
  return {
    allowCustom: record.allowCustom === true || Boolean(stringValue(record.customField)),
    customField: stringValue(record.customField) || undefined,
    customLabel: stringValue(record.customLabel),
    id,
    integer: record.integer === true || undefined,
    max: numberValue(record.max),
    maxFrom: stringValue(record.maxFrom),
    min: numberValue(record.min),
    options: Array.isArray(record.options) ? record.options : undefined,
    placeholder: stringValue(record.placeholder),
    required: record.required === false ? false : undefined,
    title,
    type,
  };
}

function normalizeAfterItem(value: unknown): InputFlowAfterItem | undefined {
  const record = parseRecord(value);
  if (!record) {
    return undefined;
  }
  return {
    title: stringValue(record.title),
    actions: Array.isArray(record.actions)
      ? record.actions
          .map((action) => {
            const actionRecord = parseRecord(action);
            const id = actionRecord?.id === "continue" || actionRecord?.id === "done" ? actionRecord.id : undefined;
            const label = stringValue(actionRecord?.label);
            return id && label ? { id, label } : null;
          })
          .filter(Boolean) as InputFlowAfterItem["actions"]
      : undefined,
  };
}

export function parseRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value);
      return parseRecord(parsed);
    } catch {
      return null;
    }
  }
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

export function stringValue(value: unknown) {
  return typeof value === "string" ? value : "";
}

export function numberValue(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

export function booleanOptionLabel(value: boolean, t: (key: string) => string) {
  return value ? t("inputFlow.yes") : t("inputFlow.no");
}
