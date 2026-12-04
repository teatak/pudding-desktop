import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";

import { APIError, fetchLocalAgentQuota } from "@/api/client";
import { queryKeys } from "@/api/queryKeys";
import { AppPopoverContent, appPopoverItemStateClassName } from "@/components/AppPopover";
import { AppTooltip } from "@/components/AppTooltip";
import { Gauge, RefreshCw } from "@/components/icons";
import { Spinner } from "@/components/Spinner";
import { Button } from "@/components/ui/button";
import { Popover, PopoverTrigger } from "@/components/ui/popover";
import { useI18n } from "@/i18n";
import { openExternalURL } from "@/lib/desktopBridge";
import { cn } from "@/lib/utils";

const usageURL = "https://antigravity.google.com/remote?settingsOpen=true&settingsScreen=Models";
const actionClass = cn(
  "flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground hover:text-foreground focus-visible:text-foreground",
  appPopoverItemStateClassName,
);

export function AntigravityQuota({ token, remote }: { token: string; remote: boolean }) {
  const { t } = useI18n();
  const label = t("picker.viewQuota");
  if (remote) {
    return (
      <AppTooltip content={label} side="top">
        <a href={usageURL} target="_blank" rel="noreferrer" aria-label={label} className={actionClass}
          onClick={(event) => {
            event.preventDefault();
            void openExternalURL(event.currentTarget.href);
          }}>
          <Gauge aria-hidden className="size-3.5" />
        </a>
      </AppTooltip>
    );
  }
  return (
    <Popover>
      <AppTooltip content={label} side="top">
        <PopoverTrigger asChild>
          <button type="button" className={actionClass} aria-label={label}>
            <Gauge aria-hidden className="size-3.5" />
          </button>
        </PopoverTrigger>
      </AppTooltip>
      <AppPopoverContent
        align="end"
        aria-label={t("picker.quotaAccount")}
        className="max-h-[min(21rem,var(--radix-popover-content-available-height))] w-64 max-w-[var(--radix-popover-content-available-width)] gap-0 overflow-y-auto overscroll-contain p-0"
        collisionPadding={8}
        side="bottom"
        sideOffset={6}
      >
        <QuotaPanel token={token} />
      </AppPopoverContent>
    </Popover>
  );
}

function QuotaPanel({ token }: { token: string }) {
  const { t, locale } = useI18n();
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  const queryClient = useQueryClient();
  const key = queryKeys.localAgentQuota();
  const quota = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => fetchLocalAgentQuota(token, { signal }),
    staleTime: 60_000,
    gcTime: Infinity,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  const refresh = useMutation({
    mutationFn: () => fetchLocalAgentQuota(token, { refresh: true }),
    onSuccess: (snapshot) => queryClient.setQueryData(key, snapshot),
  });
  const loading = quota.isFetching || refresh.isPending;
  const error = refresh.error || quota.error;
  const percent = new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 0 });
  const resetTime = new Intl.DateTimeFormat(locale, { dateStyle: "short", timeStyle: "short" });

  return (
    <div className="px-2.5 py-1.5 text-xs">
      <div className="mb-1 flex min-h-7 items-center justify-between gap-2">
        <h3 className="font-medium text-muted-foreground">{t("picker.quotaAccount")}</h3>
        <Button type="button" size="icon-xs" variant="ghost" aria-label={t("picker.quotaRefresh")}
          title={t("picker.quotaRefresh")} disabled={loading} onClick={() => refresh.mutate()}>
          {loading ? <Spinner /> : <RefreshCw />}
        </Button>
      </div>
      {loading && !quota.data ? <p role="status" className="py-2 text-muted-foreground">{t("common.loading")}</p> : null}
      {error ? <p role="alert" className="py-2 text-muted-foreground">{t(quotaErrorKey(error))}</p> : null}
      {quota.data?.groups.map((group) => (
        <section key={group.name} className="border-t border-border/50 py-2">
          <h4 className="mb-1.5 font-medium text-foreground">{group.name}</h4>
          <dl className="space-y-2">
            {(["weekly", "5h"] as const).map((window) => {
              const bucket = group.windows.find((entry) => entry.window === window);
              if (!bucket) return null;
              const label = t(window === "5h" ? "picker.quotaFiveHours" : "picker.quotaWeekly");
              const remaining = t("picker.quotaRemaining", { percent: percent.format(bucket.remainingFraction) });
              const resetAt = Date.parse(bucket.resetAt ?? "");
              const countdown = resetAt > now ? formatQuotaCountdown(resetAt - now, locale) : undefined;
              return (
                <div key={window} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 gap-y-0.5">
                  <dt className="text-muted-foreground">{label}</dt>
                  <dd className="flex items-center gap-1.5 font-medium tabular-nums text-foreground/85">
                    <span aria-hidden="true">{remaining}</span>
                    <QuotaRing label={label} remaining={remaining} fraction={bucket.remainingFraction} inactive={bucket.disabled} />
                  </dd>
                  {countdown || bucket.disabled ? (
                    <dd className="col-span-full flex flex-wrap gap-x-2 text-[11px] text-muted-foreground">
                      {countdown && <time dateTime={bucket.resetAt} title={resetTime.format(resetAt)}>{t("picker.quotaResetsIn", { time: countdown })}</time>}
                      {bucket.disabled && <span>{t("picker.quotaInactive")}</span>}
                    </dd>
                  ) : null}
                </div>
              );
            })}
          </dl>
        </section>
      ))}
    </div>
  );
}

function QuotaRing({ label, remaining, fraction, inactive }: { label: string; remaining: string; fraction: number; inactive?: boolean }) {
  return (
    <span
      role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={1} aria-valuenow={fraction} aria-valuetext={remaining}
      className={cn("size-3.5 shrink-0 rounded-full", inactive ? "text-muted-foreground" : fraction <= 0.1 ? "text-destructive" : fraction <= 0.25 ? "text-warning" : "text-success")}
      style={{
        background: `conic-gradient(currentColor ${fraction * 100}%, color-mix(in oklab, var(--muted-foreground) 30%, transparent) 0)`,
        maskImage: "radial-gradient(farthest-side, transparent calc(100% - 2px), black calc(100% - 1.5px))",
      }}
    />
  );
}

function formatQuotaCountdown(milliseconds: number, locale: string) {
  const minutes = Math.max(1, Math.floor(milliseconds / 60_000));
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);
  const unit = (value: number, measure: "day" | "hour" | "minute") =>
    new Intl.NumberFormat(locale, { style: "unit", unit: measure, unitDisplay: "narrow" }).format(value);
  if (days > 0) return [unit(days, "day"), hours % 24 ? unit(hours % 24, "hour") : ""].filter(Boolean).join(" ");
  if (hours > 0) return [unit(hours, "hour"), minutes % 60 ? unit(minutes % 60, "minute") : ""].filter(Boolean).join(" ");
  return unit(minutes, "minute");
}

function quotaErrorKey(error: Error) {
  if (error instanceof APIError) {
    if (error.code === "local_agent_quota_cli_too_old") return "picker.quotaUpgrade";
    if (error.code === "local_agent_quota_cli_unavailable") return "picker.agentNotInstalled";
  }
  return "picker.quotaUnavailable";
}
