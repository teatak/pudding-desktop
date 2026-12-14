import { Circle, CircleCheckBig, ListChecks } from "@/components/icons";
import { memo, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";

import { Spinner } from "@/components/Spinner";
import { useI18n } from "@/i18n";
import { cn } from "@/lib/utils";

import { TranscriptItemMeasureContext } from "./TranscriptItemMeasureContext";
import type { TurnPlanStep, TurnPlanVM } from "./turnPlan";

type CardStage = "hidden" | "entering" | "open" | "exiting";

const EXIT_DURATION_MS = 220;

// extractTurnPlan rebuilds its view model on every tool event. All progress
// fields derive from these steps. Re-caching identical plans from an effect
// can exhaust React's nested update limit during a burst of store updates.
function samePlan(a?: TurnPlanVM, b?: TurnPlanVM) {
  if (a === b) return true;
  if (!a || !b || a.steps.length !== b.steps.length) return false;
  return a.steps.every(({ step, status }, i) => step === b.steps[i].step && status === b.steps[i].status);
}

export const TurnPlanCard = memo(function TurnPlanCard({
  plan,
  visible,
}: {
  plan?: TurnPlanVM;
  visible: boolean;
}) {
  const { t } = useI18n();
  const shouldShow = visible && Boolean(plan);
  const [stage, setStage] = useState<CardStage>(() => (shouldShow ? "entering" : "hidden"));
  const [cachedPlan, setCachedPlan] = useState<TurnPlanVM | undefined>(() => (shouldShow ? plan : undefined));
  const measureItem = useContext(TranscriptItemMeasureContext);
  const previousLayoutRef = useRef({ stage, count: cachedPlan?.steps.length ?? 0 });

  useEffect(() => {
    if (shouldShow && plan) {
      setCachedPlan(plan);
      setStage((current) => (current === "hidden" || current === "exiting" ? "entering" : current));
      return;
    }
    setStage((current) => (current === "open" || current === "entering" ? "exiting" : current));
  }, [plan, shouldShow]);

  useEffect(() => {
    if (stage !== "entering") {
      return;
    }
    let frame2 = 0;
    const frame1 = requestAnimationFrame(() => {
      frame2 = requestAnimationFrame(() => {
        setStage((current) => (current === "entering" ? "open" : current));
      });
    });
    return () => {
      cancelAnimationFrame(frame1);
      if (frame2) {
        cancelAnimationFrame(frame2);
      }
    };
  }, [stage]);

  useEffect(() => {
    if (stage !== "exiting") {
      return;
    }
    const timer = window.setTimeout(() => {
      setStage("hidden");
      setCachedPlan(undefined);
    }, EXIT_DURATION_MS + 40);
    return () => window.clearTimeout(timer);
  }, [stage]);

  const stepCount = cachedPlan?.steps.length ?? 0;
  useLayoutEffect(() => {
    const previous = previousLayoutRef.current;
    previousLayoutRef.current = { stage, count: stepCount };
    if (!measureItem || (previous.stage === stage && previous.count === stepCount)) {
      return;
    }
    queueMicrotask(measureItem);
  }, [measureItem, stage, stepCount]);

  if (stage === "hidden" || !cachedPlan) {
    return null;
  }

  const expanded = stage === "open";
  const progressText = t("transcript.toolAgentStepsProgress")
    .replace("{done}", String(cachedPlan.completedCount))
    .replace("{total}", String(cachedPlan.totalCount));
  const progressPercent = cachedPlan.totalCount > 0
    ? Math.round((cachedPlan.completedCount / cachedPlan.totalCount) * 100)
    : 0;
  const allCompleted = cachedPlan.totalCount > 0 && cachedPlan.completedCount === cachedPlan.totalCount;

  return (
    <div
      className={cn(
        "grid min-w-0 transition-[grid-template-rows,opacity,transform,margin] duration-200 ease-out motion-reduce:transition-none",
        expanded
          ? "grid-rows-[1fr] translate-y-0 opacity-100"
          : "pointer-events-none -mb-1.5 grid-rows-[0fr] -translate-y-1 opacity-0",
      )}
      data-turn-plan-card
      data-turn-plan-stage={stage}
      onTransitionEnd={(event) => {
        if (stage === "exiting" && event.target === event.currentTarget && event.propertyName === "grid-template-rows") {
          setStage("hidden");
          setCachedPlan(undefined);
        }
      }}
    >
      <div className="min-h-0 overflow-hidden">
        <section className="pudding-transcript-card min-w-0 overflow-hidden text-[13px]">
          <div className="pudding-transcript-card-header flex min-w-0 items-center gap-2 px-3 py-2">
            <span className="inline-flex size-4 shrink-0 items-center justify-center text-muted-foreground" aria-hidden="true">
              {allCompleted ? <CircleCheckBig className="size-3.5 text-foreground/75" /> : <ListChecks className="size-3.5" />}
            </span>
            <span className="shrink-0 font-medium text-foreground/85">{t("transcript.turnPlanTitle")}</span>
            <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{progressText}</span>
            <span className="min-w-0 flex-1" />
            <span
              aria-hidden="true"
              className="h-1 w-14 shrink-0 overflow-hidden rounded-full bg-border/80"
            >
              <span
                className="block h-full rounded-full bg-foreground/65 transition-[width] duration-200"
                style={{ width: `${progressPercent}%` }}
              />
            </span>
          </div>
          <ol className="grid gap-1.5 border-t border-transcript-divider px-3 py-2.5">
            {cachedPlan.steps.map((item, index) => (
              <TurnPlanStepRow key={`${index}:${item.step}`} item={item} />
            ))}
          </ol>
        </section>
      </div>
    </div>
  );
}, (previous, next) => previous.visible === next.visible && samePlan(previous.plan, next.plan));

function TurnPlanStepRow({ item }: { item: TurnPlanStep }) {
  return (
    <li
      className="grid min-w-0 grid-cols-[16px_minmax(0,1fr)] items-start gap-2 leading-5"
      data-turn-plan-step={item.status}
    >
      <span className="mt-0.5 inline-flex size-4 shrink-0 items-center justify-center" aria-hidden="true">
        {item.status === "completed" ? (
          <CircleCheckBig className="size-3.5 text-muted-foreground/75" />
        ) : item.status === "in_progress" ? (
          <Spinner className="size-3 text-foreground" />
        ) : (
          <Circle className="size-3.5 text-muted-foreground/45" />
        )}
      </span>
      <span
        className={cn(
          "min-w-0 [overflow-wrap:anywhere]",
          item.status === "completed" && "text-muted-foreground",
          item.status === "in_progress" && "font-medium text-foreground",
          item.status === "pending" && "text-foreground/75",
        )}
      >
        {item.step}
      </span>
    </li>
  );
}
