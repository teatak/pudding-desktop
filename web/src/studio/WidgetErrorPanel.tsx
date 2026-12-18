import { useEffect, useId, useRef, useState } from "react";
import { Check, ChevronDown, ChevronUp, Copy, TriangleAlert, X } from "lucide-react";
import { ShellActionButton } from "@/components/ShellActionButton";
import { useI18n } from "@/i18n";
import { copyText } from "@/lib/clipboard";
import { widgetErrorSummary } from "./widgetError";
import "./widgetError.css";

export function WidgetErrorPanel({ detail, kind = "runtime", onDismiss }: {
  detail: string;
  kind?: "runtime" | "load" | "build" | "compatibility" | "action";
  onDismiss?: () => void;
}) {
  const { t } = useI18n();
  const id = useId();
  const [expanded, setExpanded] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [copy, setCopy] = useState<"idle" | "pending" | "copied" | "failed">("idle");
  const current = useRef(detail);
  current.current = detail;
  useEffect(() => { setExpanded(false); setCopy("idle"); setDismissed(false); }, [detail, kind]);
  const label = t(`studio.widgetError.${kind}`);
  const summary = widgetErrorSummary(detail);
  if (dismissed) return null;
  return <section data-widget-error={kind} className="widget-error-panel border-b bg-destructive/5 text-destructive" aria-label={label}>
    <div className="widget-error-header">
      <TriangleAlert aria-hidden className="size-3.5 shrink-0" />
      <div role="alert" className="min-w-0 flex-1 truncate text-xs" title={summary}>
        <span className="font-medium">{label}</span>
        {summary ? <span> · {summary}</span> : null}
      </div>
      <ShellActionButton data-widget-error-toggle size="icon-xs" aria-expanded={expanded} aria-controls={id}
        aria-label={t(expanded ? "studio.widgetError.hideDetails" : "studio.widgetError.showDetails")}
        title={t(expanded ? "studio.widgetError.hideDetails" : "studio.widgetError.showDetails")}
        onClick={() => setExpanded(value => !value)}>
        {expanded ? <ChevronUp /> : <ChevronDown />}
      </ShellActionButton>
      <ShellActionButton data-widget-error-copy size="icon-xs" disabled={copy === "pending"}
        aria-label={t(copy === "copied" ? "common.copied" : "studio.widgetError.copyDetails")}
        title={t(copy === "copied" ? "common.copied" : "studio.widgetError.copyDetails")}
        onClick={async () => {
          setCopy("pending");
          try { await copyText(detail); if (current.current === detail) setCopy("copied"); }
          catch { if (current.current === detail) setCopy("failed"); }
        }}>
        {copy === "copied" ? <Check /> : <Copy />}
      </ShellActionButton>
      <span role="status" className={copy === "failed" ? "max-w-40 truncate text-xs" : "sr-only"}>
        {copy === "copied" ? t("common.copied") : copy === "failed" ? t("studio.widgetError.copyFailed") : ""}
      </span>
      {kind !== "compatibility" ? <ShellActionButton data-widget-error-dismiss size="icon-xs" aria-label={t("common.close")} title={t("common.close")}
        onClick={onDismiss ?? (() => setDismissed(true))}><X /></ShellActionButton> : null}
    </div>
    {expanded ? <pre id={id} data-widget-error-details className="widget-error-details font-mono text-xs text-foreground"
      tabIndex={0} role="region" aria-label={t("studio.widgetError.details")}>{detail}</pre> : null}
  </section>;
}
