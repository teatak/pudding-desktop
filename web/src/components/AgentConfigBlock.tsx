import { useEffect } from "react";
import { useMutation } from "@tanstack/react-query";
import { Check, Copy } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/i18n";
import { copyText } from "@/lib/clipboard";

export function useClipboardCopy() {
  const copy = useMutation({ mutationFn: copyText, networkMode: "always", gcTime: 0 });
  const { isSuccess, reset } = copy;
  useEffect(() => {
    if (!isSuccess) return;
    const timer = window.setTimeout(reset, 2000);
    return () => window.clearTimeout(timer);
  }, [isSuccess, reset]);
  return copy;
}

export function AgentConfigBlock({ value, label }: { value: string; label: string }) {
  const { t } = useI18n();
  const copy = useClipboardCopy();
  return <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-1.5">
    <div className="relative flex min-h-0 min-w-0 flex-1 flex-col rounded-lg border border-border/70 bg-muted/40">
      <pre className="selectable-text max-h-44 flex-1 overflow-y-auto whitespace-pre-wrap [overflow-wrap:anywhere] py-2.5 pl-3 pr-10 font-mono text-xs leading-relaxed"><code>{value}</code></pre>
      <Button type="button" variant="ghost" size="icon-xs" className="pudding-round-action absolute top-1.5 right-1.5 text-muted-foreground"
        title={label} aria-label={copy.isSuccess ? t("common.copied") : label} onClick={() => copy.mutate(value)}>
        {copy.isSuccess ? <Check className="text-success" /> : <Copy />}
      </Button>
    </div>
    {copy.error && <p role="alert" className="text-xs text-destructive">{t("agent.manualCopy")}</p>}
  </div>;
}
