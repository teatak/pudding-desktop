import { Check, MessageCircleQuestionMark, Pencil, X } from "@/components/icons";
import { useMemo, useRef, type KeyboardEvent, type ReactNode } from "react";

import { ChoiceMenu, type ChoiceMenuItem } from "@/components/ChoiceMenu";
import { ComposerFloatingPanel } from "@/components/ComposerFloatingPanel";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/i18n";
import { cn } from "@/lib/utils";
import {
  booleanOptionLabel, normalizeInputFlow, numberValue, parseRecord, stringValue,
  type FormInputFlowSchema, type RepeatInputFlowSchema, type InputFlowSchema,
  type InputFlowStep, type InputFlowAfterItem,
} from "@/lib/inputFlowSchema";
import { dismissInputFlow, type InputFlowRequest } from "@/state/inputFlowStore";
import type { ContentPart } from "@/api/client";
import {InputFlowLifecycle, useInputFlowDraft, useInputFlowLifecycle} from "./InputFlowLifecycle";

type InputFlowOption = {
  data?: Record<string, unknown>;
  label?: string;
  title?: string;
  value?: unknown;
};
type Translate = ReturnType<typeof useI18n>["t"];
export type InputFlowSubmission = {
  formResult: Extract<ContentPart, { type: "form_result" }>;
  request: InputFlowRequest;
  result: Record<string, unknown>;
  text: string;
};

function noop() {}

export function InputFlowPanel({ request, onSubmit, token, sourceLabel }: { request: InputFlowRequest; onSubmit: (submission: InputFlowSubmission) => void; token?: string; sourceLabel?: string }) {
  return <InputFlowLifecycle request={request} token={token} sourceLabel={sourceLabel}><InputFlowContent request={request} onSubmit={onSubmit} /></InputFlowLifecycle>;
}

function InputFlowContent({ request, onSubmit }: { request: InputFlowRequest; onSubmit: (submission: InputFlowSubmission) => void }) {
  const schema = useMemo(() => normalizeInputFlow(request.args), [request.args]);

  if (!schema) {
    return null;
  }
  if (schema.type === "form") {
    return <FormInputFlowContent request={request} schema={schema} onSubmit={onSubmit} />;
  }
  return <RepeatInputFlowContent request={request} schema={schema} onSubmit={onSubmit} />;
}

function RepeatInputFlowContent({
  request,
  schema,
  onSubmit,
}: {
  request: InputFlowRequest;
  schema: RepeatInputFlowSchema;
  onSubmit: (submission: InputFlowSubmission) => void;
}) {
  const { t } = useI18n();
  const lifecycle = useInputFlowLifecycle();
  const [items, setItems] = useInputFlowDraft<Array<Record<string, unknown>>>(request, "items", []);
  const [stepIndex, setStepIndex] = useInputFlowDraft(request, "stepIndex", 0);
  const [current, setCurrent] = useInputFlowDraft<Record<string, unknown>>(request, "current", {});
  const [rawSelections, setRawSelections] = useInputFlowDraft<Record<string, unknown>>(request, "rawSelections", {});
  const [collectingNext, setCollectingNext] = useInputFlowDraft(request, "collectingNext", false);
  const [nextStepIndex, setNextStepIndex] = useInputFlowDraft(request, "nextStepIndex", 0);
  const [nextValues, setNextValues] = useInputFlowDraft<Record<string, unknown>>(request, "nextValues", {});
  const [textValue, setTextValue] = useInputFlowDraft(request, "textValue", "");
  const [multiSelectedKeys, setMultiSelectedKeys] = useInputFlowDraft<string[]>(request, "multiSelectedKeys", []);

  const steps = schema.repeatSteps;
  const activeStep = steps[stepIndex];
  const nextStep = schema.nextSteps[nextStepIndex];
  const currentReady = !collectingNext && stepIndex >= steps.length;
  const minItems = Math.max(1, Math.floor(schema.minItems || 1));
  const maxItems = schema.maxItems && schema.maxItems > 0 ? Math.floor(schema.maxItems) : undefined;
  const completedItemCount = items.length + (currentReady && Object.keys(compactRecord(current)).length > 0 ? 1 : 0);
  const canAddMore = !maxItems || completedItemCount < maxItems;
  const doneDisabled = completedItemCount < minItems;

  function advance() {
    setTextValue("");
    setStepIndex((index) => Math.min(index + 1, steps.length));
  }

  function selectOption(step: InputFlowStep, option: InputFlowOption) {
    const next = { ...current };
    const label = stringValue(option.title) || stringValue(option.label);
    if (option.value === undefined && option.data && typeof option.data === "object") {
      Object.assign(next, option.data);
    } else {
      next[step.id] = option.value !== undefined ? option.value : label;
    }
    if (label) {
      next[`${step.id}Label`] = label;
    }
    setCurrent(next);
    setRawSelections((previous) => ({ ...previous, [step.id]: option }));
    advance();
  }

  function commitCurrentValue(step: InputFlowStep, value: unknown) {
    setCurrent((previous) => ({ ...previous, [step.id]: value }));
    setRawSelections((previous) => ({ ...previous, [step.id]: value }));
    advance();
  }

  function commitCurrent() {
    const nextItem = compactRecord(current);
    const nextItems = Object.keys(nextItem).length > 0 ? [...items, nextItem] : items;
    setItems(nextItems);
    setCurrent({});
    setRawSelections({});
    setStepIndex(0);
    return nextItems;
  }

  function startNextSteps(finalItems: Array<Record<string, unknown>>) {
    if (schema.nextSteps.length === 0) {
      submit(finalItems, nextValues);
      return;
    }
    setItems(finalItems);
    setCollectingNext(true);
    setNextStepIndex(0);
    setTextValue("");
  }

  function commitNextValue(step: InputFlowStep, value: unknown) {
    const values = value === undefined ? nextValues : { ...nextValues, [step.id]: value };
    setNextValues(values);
    setTextValue("");
    setMultiSelectedKeys([]);
    const nextIndex = nextStepIndex + 1;
    if (nextIndex >= schema.nextSteps.length) {
      submit(items, values);
      return;
    }
    setNextStepIndex(nextIndex);
  }

  function submit(finalItems: Array<Record<string, unknown>>, values: Record<string, unknown>) {
    const result = resultPayload(schema, finalItems, values);
    dismissInputFlow(request);
    onSubmit({ formResult: formResultPart(schema, result), request, result, text: inputFlowSubmissionText(schema, result, t) });
  }

  return (
    <FloatingUIPanel
      cancelLabel={t("common.cancel")}
      title={schema.title}
    >
      <div className="space-y-3 text-sm text-foreground">
        {items.length > 0 ? <SelectedItems items={items} /> : null}
        {!collectingNext && activeStep ? (
          <ActiveStep
            key={activeStep.id}
            max={numberLimit(activeStep, rawSelections)}
            step={activeStep}
            textValue={textValue}
            onTextChange={setTextValue}
            onTextSubmit={(value) => commitCurrentValue(activeStep, value)}
            onOptionSelect={(option) => selectOption(activeStep, option)}
            onSkip={activeStep.required === false ? advance : undefined}
          />
        ) : null}
        {collectingNext && nextStep ? (
          <ActiveStep
            key={nextStep.id}
            max={numberLimit(nextStep, nextValues)}
            multiSelectedKeys={multiSelectedKeys}
            step={nextStep}
            textValue={textValue}
            onMultiSelectedKeys={setMultiSelectedKeys}
            onMultiSubmit={(value) => commitNextValue(nextStep, value)}
            onOptionSelect={(option) => commitNextValue(nextStep, optionValue(option))}
            onTextChange={setTextValue}
            onTextSubmit={(value) => commitNextValue(nextStep, value)}
            onConfirm={() => commitNextValue(nextStep, true)}
            onSkip={nextStep.required === false && nextStep.type !== "confirm" ? () => commitNextValue(nextStep, undefined) : undefined}
            confirmItems={items}
            confirmResultKey={schema.resultKey || "items"}
            confirmValues={nextValues}
          />
        ) : null}
        {currentReady ? (
          <AfterItemMenu
            canAddMore={canAddMore}
            current={current}
            doneDisabled={doneDisabled}
            schema={schema}
            onCancel={lifecycle.dismiss}
            onContinue={commitCurrent}
            onDone={() => {
              const finalItems = commitCurrent();
              startNextSteps(finalItems);
            }}
          />
        ) : null}
      </div>
    </FloatingUIPanel>
  );
}

function FormInputFlowContent({
  request,
  schema,
  onSubmit,
}: {
  request: InputFlowRequest;
  schema: FormInputFlowSchema;
  onSubmit: (submission: InputFlowSubmission) => void;
}) {
  const { t } = useI18n();
  const [stepIndex, setStepIndex] = useInputFlowDraft(request, "stepIndex", 0);
  const [values, setValues] = useInputFlowDraft<Record<string, unknown>>(request, "values", {});
  const [rawSelections, setRawSelections] = useInputFlowDraft<Record<string, unknown>>(request, "rawSelections", {});
  const [textValue, setTextValue] = useInputFlowDraft(request, "textValue", "");
  const [multiSelectedKeys, setMultiSelectedKeys] = useInputFlowDraft<string[]>(request, "multiSelectedKeys", []);
  const activeStep = schema.steps[stepIndex];

  function resetStepState() {
    setTextValue("");
    setMultiSelectedKeys([]);
  }

  function commitValue(step: InputFlowStep, value: unknown, rawValue: unknown = value, customText = "") {
    const nextValues = { ...values };
    if (value !== undefined) nextValues[step.id] = value;
    if (step.customField && customText) nextValues[step.customField] = customText;
    setValues(nextValues);
    if (rawValue !== undefined) {
      setRawSelections((previous) => ({ ...previous, [step.id]: rawValue }));
    }
    resetStepState();
    if (stepIndex + 1 >= schema.steps.length) {
      const result = resultPayload(schema, [], nextValues);
      dismissInputFlow(request);
      onSubmit({ formResult: formResultPart(schema, result), request, result, text: inputFlowSubmissionText(schema, result, t) });
      return;
    }
    setStepIndex((index) => index + 1);
  }

  function selectOption(step: InputFlowStep, option: InputFlowOption) {
    commitValue(step, optionValue(option), option, textValue.trim());
  }

  if (!activeStep) {
    return null;
  }

  return (
    <FloatingUIPanel
      cancelLabel={t("common.cancel")}
      title={schema.title}
      progress={schema.steps.length > 1 ? `${stepIndex + 1} / ${schema.steps.length}` : undefined}
    >
      <div className="space-y-3 text-sm text-foreground">
        <ActiveStep
          key={activeStep.id}
          max={numberLimit(activeStep, rawSelections)}
          multiSelectedKeys={multiSelectedKeys}
          step={activeStep}
          textValue={textValue}
          onConfirm={() => commitValue(activeStep, true)}
          onMultiSelectedKeys={setMultiSelectedKeys}
          onMultiSubmit={(selected) => {
            const value = activeStep.customField && !selected.length && textValue.trim() ? undefined : selected;
            commitValue(activeStep, value, value, textValue.trim());
          }}
          onOptionSelect={(option) => selectOption(activeStep, option)}
          onSkip={activeStep.required === false && activeStep.type !== "confirm" ? () => commitValue(activeStep, undefined) : undefined}
          onTextChange={setTextValue}
          onTextSubmit={(value) => {
            if (activeStep.customField) commitValue(activeStep, undefined, undefined, String(value));
            else commitValue(activeStep, value);
          }}
          confirmValues={values}
        />
      </div>
    </FloatingUIPanel>
  );
}

function FloatingUIPanel({
  cancelLabel,
  children,
  progress,
  title,
}: {
  cancelLabel: string;
  children: ReactNode;
  progress?: string;
  title: string;
}) {
  const lifecycle = useInputFlowLifecycle();
  const { dismiss } = lifecycle;
  return (
    <ComposerFloatingPanel
      className="flex max-h-[calc(100dvh-12rem)] flex-col gap-2 overflow-hidden bg-popover pb-1 backdrop-blur-none"
      data-input-flow-panel
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          dismiss();
        }
      }}
    >
      {lifecycle.sourceLabel ? <p className="text-xs text-muted-foreground">{lifecycle.sourceLabel}</p> : null}
      <div data-input-flow-header className="flex min-w-0 shrink-0 items-start gap-2">
        <MessageCircleQuestionMark aria-hidden="true" className="mt-1.5 size-4 shrink-0 text-muted-foreground" />
        <div className="min-w-0 flex-1">
          <div className="py-0.5 text-sm leading-6 text-muted-foreground">{title}</div>
        </div>
        {progress ? <span className="py-1 text-xs tabular-nums text-muted-foreground">{progress}</span> : null}
        {lifecycle.countdown}
        <Button
          aria-label={cancelLabel}
          className="size-7 shrink-0 rounded-full"
          size="icon-sm"
          type="button"
          variant="ghost"
          onClick={dismiss}
        >
          <X className="size-4" />
        </Button>
      </div>
      <div data-input-flow-body className="-mx-2 min-h-0 flex-1 space-y-2 overflow-y-auto overscroll-contain [scrollbar-color:var(--border)_transparent] [scrollbar-width:thin]">
        {children}
      </div>
    </ComposerFloatingPanel>
  );
}

function SelectedItems({ items }: { items: Array<Record<string, unknown>> }) {
  return (
    <div className="space-y-1">
      {items.map((item, index) => (
        <div key={index} className="flex items-center gap-2 rounded-md bg-background/60 px-2 py-1.5 text-xs">
          <Check className="size-3.5 text-primary" />
          <span className="min-w-0 truncate">{itemSummary(item)}</span>
        </div>
      ))}
    </div>
  );
}

function ActiveStep({
  confirmItems = [],
  confirmResultKey = "items",
  confirmValues = {},
  max,
  multiSelectedKeys = [],
  step,
  textValue = "",
  onConfirm,
  onMultiSelectedKeys,
  onMultiSubmit,
  onOptionSelect,
  onSkip,
  onTextChange,
  onTextSubmit,
}: {
  confirmItems?: Array<Record<string, unknown>>;
  confirmResultKey?: string;
  confirmValues?: Record<string, unknown>;
  max?: number;
  multiSelectedKeys?: string[];
  step: InputFlowStep;
  textValue?: string;
  onConfirm?: () => void;
  onMultiSelectedKeys?: (keys: string[]) => void;
  onMultiSubmit?: (values: unknown[]) => void;
  onOptionSelect: (option: InputFlowOption) => void;
  onSkip?: () => void;
  onTextChange?: (value: string) => void;
  onTextSubmit?: (value: unknown) => void;
}) {
  const { t } = useI18n();
  const skipAction = onSkip ? (
    <Button className="px-2 text-xs text-muted-foreground" type="button" variant="ghost" onClick={onSkip}>
      {t("inputFlow.skip")}
    </Button>
  ) : null;
  return (
    <div className="space-y-2">
      <StepTitle step={step} />
      {step.type === "single_select" ? (
        <OptionList step={step} value={textValue} skipAction={skipAction} onChange={onTextChange || noop} onCustomSubmit={onTextSubmit || noop} onSelect={onOptionSelect} />
      ) : step.type === "multi_select" ? (
        <MultiSelect
          customText={textValue}
          onCustomChange={onTextChange || noop}
          selectedKeys={multiSelectedKeys}
          skipAction={skipAction}
          step={step}
          onSelectedKeys={onMultiSelectedKeys || noop}
          onSubmit={onMultiSubmit || noop}
        />
      ) : step.type === "text_input" || step.type === "phone_input" || step.type === "number_input" || step.type === "date_input" ? (
        <TextInputStep max={max} skipAction={skipAction} step={step} value={textValue} onChange={onTextChange || noop} onSubmit={onTextSubmit || noop} />
      ) : step.type === "confirm" ? (
        <ConfirmStep items={confirmItems} resultKey={confirmResultKey} values={confirmValues} onConfirm={onConfirm || noop} />
      ) : null}
    </div>
  );
}

function AfterItemMenu({
  canAddMore,
  current,
  doneDisabled,
  schema,
  onCancel,
  onContinue,
  onDone,
}: {
  canAddMore: boolean;
  current: Record<string, unknown>;
  doneDisabled: boolean;
  schema: RepeatInputFlowSchema;
  onCancel: () => void;
  onContinue: () => void;
  onDone: () => void;
}) {
  const { t } = useI18n();
  return (
    <div className="space-y-3">
      {schema.afterItem?.title ? <div className="text-xs font-medium text-muted-foreground">{schema.afterItem.title}</div> : null}
      <div className="px-2 py-1 text-xs text-muted-foreground">{itemSummary(current)}</div>
      <ChoiceMenu
        variant="question"
        items={[
          ...(canAddMore
            ? [
                {
                  id: "continue",
                  label: actionLabel(schema.afterItem, "continue", t("inputFlow.continue")),
                  value: "continue" as const,
                },
              ]
            : []),
          {
            id: "done",
            label: actionLabel(schema.afterItem, "done", t("inputFlow.done")),
            value: "done" as const,
            disabled: doneDisabled,
          },
          { id: "cancel", label: t("common.cancel"), value: "cancel" as const },
        ]}
        onSelect={(action) => {
          if (action === "continue") {
            onContinue();
            return;
          }
          if (action === "done") {
            onDone();
            return;
          }
          onCancel();
        }}
      />
    </div>
  );
}

function StepTitle({ step }: { step: InputFlowStep }) {
  return (
    <div data-input-flow-step-title className="min-w-0 px-2">
      <div className="whitespace-normal break-words text-sm font-medium leading-6">{step.title}</div>
    </div>
  );
}

function MultiSelect({
  customText,
  onCustomChange,
  selectedKeys,
  skipAction,
  step,
  onSelectedKeys,
  onSubmit,
}: {
  customText: string;
  onCustomChange: (value: string) => void;
  selectedKeys: string[];
  skipAction: ReactNode;
  step: InputFlowStep;
  onSelectedKeys: (keys: string[]) => void;
  onSubmit: (values: unknown[]) => void;
}) {
  const { t } = useI18n();
  const options = (step.options || []).map(normalizeOption).filter(Boolean) as InputFlowOption[];
  const entries = options.map((option, index) => ({ key: optionKey(option, index), option }));
  const selected = new Set(selectedKeys);
  const min = typeof step.min === "number" ? Math.max(0, Math.floor(step.min)) : step.required === false ? 0 : 1;
  const max = typeof step.max === "number" && step.max > 0 ? Math.floor(step.max) : undefined;
  const maxReached = max !== undefined && selected.size >= max;

  function toggle(key: string) {
    if (selected.has(key)) {
      onSelectedKeys(selectedKeys.filter((item) => item !== key));
      return;
    }
    if (!maxReached) {
      onSelectedKeys([...selectedKeys, key]);
    }
  }

  return (
    <div className="space-y-2">
      <ChoiceMenu
        variant="question"
        items={entries.map(({ key, option }, index) => {
          const title = stringValue(option.title) || stringValue(option.label) || String(option.value ?? "");
          const checked = selected.has(key);
          return {
            id: key,
            label: title,
            checked,
            disabled: maxReached && !checked,
            value: key,
            render: () => (
              <div className="flex min-w-0 items-start gap-2.5">
                <span aria-hidden="true" className={cn("mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-md border text-xs tabular-nums", checked ? "border-primary bg-primary text-primary-foreground" : "border-border text-muted-foreground")}>
                  {checked ? <Check className="size-3" data-icon-weight="strong" /> : index + 1}
                </span>
                <span className="min-w-0">
                  <span className="block whitespace-normal break-words text-sm font-medium leading-6">{title}</span>
                </span>
              </div>
            ),
          };
        })}
        onSelect={toggle}
      />
      {step.customField ? <InputEntryRow>
        <input
          aria-label={step.customLabel || t("inputFlow.custom")}
          className={entryInputClassName}
          placeholder={step.customLabel || t("inputFlow.customPlaceholder")}
          value={customText}
          onChange={(event) => onCustomChange(event.target.value)}
        />
      </InputEntryRow> : null}
      <div className="flex items-center gap-2">
        {skipAction}
        <Button
          className="px-3 text-xs"
          type="button"
          disabled={selected.size < min && !(step.customField && !selected.size && customText.trim() && step.required === false)}
          onClick={() =>
            onSubmit(
              entries
                .filter(({ key }) => selected.has(key))
                .map(({ option }) => optionValue(option)),
            )
          }
        >
          {t("inputFlow.confirm")}
        </Button>
      </div>
    </div>
  );
}

function OptionList({
  value,
  skipAction,
  step,
  onChange,
  onCustomSubmit,
  onSelect,
}: {
  value: string;
  skipAction: ReactNode;
  step: InputFlowStep;
  onChange: (value: string) => void;
  onCustomSubmit: (value: string) => void;
  onSelect: (option: InputFlowOption) => void;
}) {
  const { t } = useI18n();
  const inputRef = useRef<HTMLInputElement>(null);
  const options = (step.options || []).map(normalizeOption).filter(Boolean) as InputFlowOption[];
  const answer = value.trim();
  const menuItems: Array<ChoiceMenuItem<{ type: "option"; option: InputFlowOption } | { type: "custom" }>> = options.map((option, index) => ({
    id: String(index),
    label: stringValue(option.title) || stringValue(option.label) ||
      (typeof option.value === "boolean" ? booleanOptionLabel(option.value, t) : String(optionValue(option))),
    value: { type: "option", option },
  }));
  if (step.allowCustom) {
    menuItems.push({
      id: "custom",
      label: step.customLabel || t("inputFlow.custom"),
      noActiveStyle: true,
      className: "hover:bg-interactive-hover focus-within:bg-interactive-hover",
      value: { type: "custom" as const },
      render: () => (
        <InputEntryRow embedded>
          <input
            ref={inputRef}
            aria-label={step.title}
            className={entryInputClassName}
            placeholder={step.placeholder || step.customLabel || t("inputFlow.customPlaceholder")}
            type="text"
            value={value}
            onChange={(event) => onChange(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.nativeEvent.isComposing && answer) {
                event.preventDefault();
                onCustomSubmit(answer);
              }
            }}
          />
          {skipAction}
          <Button type="button" disabled={!answer} onMouseDown={(event) => event.preventDefault()} onClick={() => onCustomSubmit(answer)}>
            {t("composer.send")}
          </Button>
        </InputEntryRow>
      ),
    });
  }
  return (
    <>
      <ChoiceMenu
        variant="question"
        items={menuItems}
        onSelect={(item) => {
          if (item.type === "option") {
            onSelect(item.option);
          } else {
            inputRef.current?.focus();
          }
        }}
      />
      {!step.allowCustom && skipAction}
    </>
  );
}

const entryInputClassName = "h-8 min-w-0 flex-1 border-0 bg-transparent p-0 text-sm outline-none placeholder:text-muted-foreground/60 aria-invalid:text-destructive";

function InputEntryRow({ children, embedded = false }: { children: ReactNode; embedded?: boolean }) {
  return (
    <div data-input-flow-entry className={cn("group/entry flex min-w-0 flex-1 items-center gap-2.5", !embedded && "min-h-11 rounded-md px-2 py-1.5 hover:bg-interactive-hover focus-within:bg-interactive-hover")}>
      <span aria-hidden="true" className="flex size-7 shrink-0 items-center justify-center rounded-md border border-foreground/10 bg-foreground/5 text-muted-foreground group-focus-within/entry:text-foreground">
        <Pencil className="size-3.5" />
      </span>
      {children}
    </div>
  );
}

function TextInputStep({
  max,
  skipAction,
  step,
  value,
  onChange,
  onSubmit,
}: {
  max?: number;
  skipAction: ReactNode;
  step: InputFlowStep;
  value: string;
  onChange: (value: string) => void;
  onSubmit: (value: unknown) => void;
}) {
  const { t } = useI18n();
  const text = value.trim();
  const numericValue = Number(text);
  const numberValid =
    step.type !== "number_input" ||
    (text.length > 0 &&
      Number.isFinite(numericValue) &&
      (!step.integer || Number.isInteger(numericValue)) &&
      (typeof step.min !== "number" || numericValue >= step.min) &&
      (typeof max !== "number" || numericValue <= max));
  const valid = text.length > 0 && numberValid;
  function handleSubmit() {
    if (valid) {
      onSubmit(step.type === "number_input" && text ? numericValue : text);
    }
  }
  const inputType = step.type === "phone_input" ? "tel" : step.type === "number_input" ? "number" : step.type === "date_input" ? "date" : "text";
  return (
    <InputEntryRow>
      <input
        autoFocus
        aria-label={step.title}
        aria-invalid={Boolean(value && !valid)}
        className={entryInputClassName}
        inputMode={step.type === "phone_input" ? "tel" : step.type === "number_input" ? "decimal" : "text"}
        min={step.type === "number_input" ? step.min : undefined}
        max={step.type === "number_input" ? max : undefined}
        placeholder={step.placeholder || step.title}
        type={inputType}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event: KeyboardEvent<HTMLInputElement>) => {
          if (event.key === "Enter" && !event.nativeEvent.isComposing) {
            event.preventDefault();
            handleSubmit();
          }
        }}
      />
      {skipAction}
      <Button type="button" disabled={!valid} onClick={handleSubmit}>
        {t("composer.send")}
      </Button>
    </InputEntryRow>
  );
}

function ConfirmStep({
  items,
  resultKey,
  values,
  onConfirm,
}: {
  items: Array<Record<string, unknown>>;
  resultKey: string;
  values: Record<string, unknown>;
  onConfirm: () => void;
}) {
  const { t } = useI18n();
  return (
    <div className="space-y-3">
      <div className="space-y-1 rounded-md border border-border/60 bg-background/60 p-2 text-xs text-muted-foreground">
        {items.length > 0 ? (
          <>
            <div className="font-medium text-foreground">{resultKey}</div>
            {items.map((item, index) => (
              <div key={index} className="truncate">
                {index + 1}. {itemSummary(item)}
              </div>
            ))}
          </>
        ) : null}
        {Object.keys(values).length > 0 ? (
          <div className={cn(items.length > 0 && "border-t border-border/60 pt-1")}>
            <span className="text-foreground">{t("inputFlow.details")}</span> {itemSummary(values)}
          </div>
        ) : null}
      </div>
      <ChoiceMenu variant="question" items={[{ id: "confirm", label: t("inputFlow.confirm"), value: true }]} onSelect={onConfirm} />
    </div>
  );
}

function normalizeOption(value: unknown): InputFlowOption | null {
  if (typeof value === "number" || typeof value === "string") {
    return { value, title: String(value) };
  }
  const record = parseRecord(value);
  if (!record) {
    return null;
  }
  return {
    data: parseRecord(record.data) || undefined,
    label: stringValue(record.label),
    title: stringValue(record.title),
    value: record.value,
  };
}

function optionKey(option: InputFlowOption, index: number) {
  const value = optionValue(option);
  try {
    return `${index}:${JSON.stringify(value)}`;
  } catch {
    return `${index}:${String(value ?? "")}`;
  }
}

function optionValue(option: InputFlowOption): unknown {
  return option.value !== undefined ? option.value : option.data ?? option.title ?? option.label;
}

function numberLimit(step: InputFlowStep, selections: Record<string, unknown>) {
  if (typeof step.max === "number") {
    return step.max;
  }
  if (!step.maxFrom) {
    return undefined;
  }
  const value = getPath(selections, step.maxFrom);
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function getPath(source: unknown, path: string) {
  return path.split(".").reduce<unknown>((current, key) => {
    const record = parseRecord(current);
    return record ? record[key] : undefined;
  }, source);
}

function actionLabel(afterItem: InputFlowAfterItem | undefined, id: "continue" | "done", fallback: string) {
  return afterItem?.actions?.find((action) => action.id === id)?.label || fallback;
}

function resultPayload(schema: InputFlowSchema, items: Array<Record<string, unknown>>, values: Record<string, unknown>) {
  if (schema.type === "form") {
    return {
      type: "user_input_result",
      title: schema.title,
      ...compactRecord(values),
    };
  }
  const resultKey = schema.resultKey || "items";
  return {
    type: "user_input_result",
    title: schema.title,
    [resultKey]: items,
    ...compactRecord(values),
  };
}

function formResultPart(
  schema: InputFlowSchema,
  result: Record<string, unknown>,
): Extract<ContentPart, { type: "form_result" }> {
  return {
    type: "form_result",
    title: schema.title,
    schema: schema as unknown as Record<string, unknown>,
    result,
  };
}

function inputFlowSubmissionText(schema: InputFlowSchema, result: Record<string, unknown>, t: Translate) {
  const details: string[] = [];
  if (schema.type === "form") {
    for (const step of schema.steps) {
      const answers: string[] = [];
      if (Object.prototype.hasOwnProperty.call(result, step.id)) answers.push(formatStepSubmissionValue(step, result[step.id], t));
      if (step.customField && typeof result[step.customField] === "string") answers.push(String(result[step.customField]));
      if (answers.length) details.push(`${step.title}: ${answers.join("、")}`);
    }
  } else {
    const resultKey = schema.resultKey || "items";
    const items = result[resultKey];
    if (Array.isArray(items) && items.length > 0) {
      details.push(`${resultKey}: ${formatSubmissionValue(items)}`);
    }
    for (const step of schema.nextSteps) {
      if (!Object.prototype.hasOwnProperty.call(result, step.id)) {
        continue;
      }
      details.push(`${step.title}: ${formatStepSubmissionValue(step, result[step.id], t)}`);
    }
  }
  return t("inputFlow.response")
    .replace("{title}", schema.title)
    .replace("{values}", details.join("；") || t("inputFlow.confirmed"));
}

function formatStepSubmissionValue(step: InputFlowStep, value: unknown, t: Translate) {
  if (step.type === "confirm" && value === true) {
    return t("inputFlow.confirmed");
  }
  if (step.type === "single_select" || step.type === "multi_select") {
    const values = step.type === "multi_select" && Array.isArray(value) ? value : [value];
    return values
      .map((item) => {
        const raw = formatSubmissionValue(item);
        const label = selectedOptionLabel(step, item);
        return label && label !== raw ? `${label}（${raw}）` : label || raw;
      })
      .join("、");
  }
  return formatSubmissionValue(value);
}

function selectedOptionLabel(step: InputFlowStep, value: unknown) {
  const options = (step.options || []).map(normalizeOption).filter(Boolean) as InputFlowOption[];
  const target = comparableValue(value);
  for (const option of options) {
    if (comparableValue(optionValue(option)) === target) {
      return stringValue(option.title) || stringValue(option.label) || String(option.value ?? "");
    }
  }
  return "";
}

function comparableValue(value: unknown) {
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

function formatSubmissionValue(value: unknown): string {
  if (value === undefined || value === null) {
    return "";
  }
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  if (Array.isArray(value)) {
    return value.map(formatSubmissionValue).filter(Boolean).join("；");
  }
  const record = parseRecord(value);
  if (record) {
    return Object.entries(record)
      .filter(([, item]) => item !== undefined && item !== "")
      .map(([key, item]) => `${key}: ${formatSubmissionValue(item)}`)
      .join("，");
  }
  return String(value);
}

function itemSummary(item: Record<string, unknown>) {
  const friendly = friendlyItemSummary(item);
  if (friendly) {
    return friendly;
  }
  const entries = Object.entries(item).filter(([, value]) => value !== undefined && value !== "");
  if (entries.length === 0) {
    return "";
  }
  return entries
    .filter(([key]) => !technicalSummaryKey(key))
    .slice(0, 3)
    .map(([, value]) => String(value))
    .join(" · ");
}

function friendlyItemSummary(item: Record<string, unknown>) {
  const title =
    stringValue(item.title) ||
    stringValue(item.name) ||
    stringValue(item.label) ||
    stringValue(item.roomTypeLabel) ||
    stringValue(item.roomLabel);
  const count = numberValue(item.count) ?? numberValue(item.quantity) ?? numberValue(item.num);
  const price = numberValue(item.price) ?? numberValue(item.realRate) ?? numberValue(item.rate);
  const unit = stringValue(item.unit);
  const countSummary = count ? (unit ? `${count} ${unit}`.trim() : `×${count}`) : "";
  const parts = [title, priceSummary(price), countSummary].filter(Boolean);
  return parts.join(" · ");
}

function priceSummary(price: number | undefined) {
  if (price === undefined) {
    return "";
  }
  const amount = price >= 1000 && Number.isInteger(price) ? price / 100 : price;
  return `¥${Number.isInteger(amount) ? amount.toFixed(0) : amount.toFixed(2)}`;
}

function technicalSummaryKey(key: string) {
  const lower = key.toLowerCase();
  return lower.endsWith("id") || lower.endsWith("code") || lower === "availnum" || lower === "billingid";
}

function compactRecord(record: Record<string, unknown>) {
  return Object.fromEntries(Object.entries(record).filter(([, value]) => value !== undefined));
}
