import { ShieldAlert, ShieldCheck } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useI18n } from "@/i18n";
import { formatModelLabel } from "@/lib/model";
import { useModelDisplayName } from "@/state/modelDisplayNameStore";
import type { ToolApprovalVM } from "./types";

function ReviewModel({ model }: { model: string }) {
  const displayName = useModelDisplayName(undefined, model);
  return <dd className="break-words" title={model}>{formatModelLabel(model, displayName)}</dd>;
}

export function ToolApprovalButton({ approval }: { approval: ToolApprovalVM }) {
  const { t, locale } = useI18n();
  const { review, source, status } = approval;
  const passed = review ? review.decision === "allow" : status === "approved";
  const reason = review?.decision === "ask" || review?.decision === "deny" ? review.reason?.trim() : undefined;
  const policyReason = approval.reason && t(`transcript.audit.policy.${approval.reason}`);
  const outcome = source === "rule" ? t("transcript.audit.ruleApproved")
    : source === "model" ? t(status === "denied" ? "transcript.audit.modelDenied" : "transcript.audit.modelApproved") : t(`transcript.audit.${status}`);
  const label = t("transcript.audit.title");
  const number = (amount: number) => amount.toLocaleString(locale, { maximumSignificantDigits: 10 });
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          className="pudding-round-action size-5 hover:bg-interactive-hover data-[state=open]:bg-interactive-selected"
          aria-label={label}
          aria-description={[review && t(`transcript.audit.${review.decision}`), outcome, policyReason].filter(Boolean).join(" · ")}
        >
          {passed ? (
            <ShieldCheck aria-hidden="true" className="size-3.5 text-success" />
          ) : (
            <ShieldAlert aria-hidden="true" className="size-3.5 text-warning" />
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent
        aria-label={label}
        align="start"
        side="top"
        className="max-h-(--radix-popover-content-available-height) w-fit min-w-48 max-w-[min(21rem,90vw)] gap-2 overflow-y-auto overscroll-contain p-3 text-xs"
      >
        <p className="font-medium text-foreground">{outcome}</p>
        {policyReason && <p className="border-t pt-2 leading-relaxed text-muted-foreground">{policyReason}</p>}
        {review ? (
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-5 gap-y-1.5 border-t border-border pt-2 text-muted-foreground [&_dd]:text-right [&_dd]:tabular-nums [&_dd]:text-foreground">
            <dt>{t("transcript.audit.model")}</dt>
            <ReviewModel model={review.model} />
            <dt>{t("transcript.audit.verdict")}</dt>
            <dd>{t(`transcript.audit.${review.decision}`)}</dd>
            <dt>{t("transcript.audit.duration")}</dt>
            <dd>{number(review.durationMs)} ms</dd>
            {review.inputTokens != null && review.outputTokens != null ? (
              <>
                <dt>{t("transcript.audit.tokens")}</dt>
                <dd>{number(review.inputTokens)} / {number(review.outputTokens)}</dd>
              </>
            ) : null}
            <dt>{t("transcript.audit.cost")}</dt>
            <dd>{review.cost == null ? t("transcript.audit.unreported") : number(review.cost)}</dd>
          </dl>
        ) : null}
        {reason ? (
          <div className="space-y-1 border-t border-border pt-2">
            <p className="text-muted-foreground">{t("transcript.audit.reason")}</p>
            <p className="select-text leading-relaxed wrap-anywhere text-foreground">{reason}</p>
          </div>
        ) : null}
      </PopoverContent>
    </Popover>
  );
}
