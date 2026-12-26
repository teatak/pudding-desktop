import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useEffect, useState } from "react";

import { APIError, fetchLocalAgentQuota, type ACPCreditQuota } from "@/api/client";
import { queryKeys } from "@/api/queryKeys";
import { AppPopoverContent, appPopoverItemStateClassName } from "@/components/AppPopover";
import { AppTooltip } from "@/components/AppTooltip";
import { Gauge, RefreshCw } from "@/components/icons";
import { Spinner } from "@/components/Spinner";
import { Button } from "@/components/ui/button";
import { Popover, PopoverTrigger } from "@/components/ui/popover";
import { useI18n } from "@/i18n";
import { openExternalURL } from "@/lib/desktopBridge";
import { antigravityProfileID } from "@/lib/modelCatalog";
import { cn } from "@/lib/utils";
import { remoteMetadataURL } from "@/state/apiBase";

const actionClass = cn(
  "pudding-round-action flex size-5 shrink-0 items-center justify-center text-muted-foreground hover:text-foreground focus-visible:text-foreground",
  appPopoverItemStateClassName,
);

type AgentQuotaProps = { token: string; provider: string; remote: boolean; usageURL?: string };

export function AgentQuota({ token, provider, remote, usageURL }: AgentQuotaProps) {
  const { t } = useI18n();
  if (usageURL && !remote) {
    const label = t("codex.manageUsage");
    return (
      <AppTooltip content={label} side="top">
        <button type="button" className={actionClass} aria-label={label} onClick={() => void openExternalURL(usageURL)}>
          <Gauge aria-hidden className="size-3.5" />
        </button>
      </AppTooltip>
    );
  }
  if (provider !== antigravityProfileID && !["local_agent:qoder", "local_agent:qoder-cn"].includes(provider)) return null;
  const label = t("picker.viewQuota");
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
        className="max-h-(--radix-popover-content-available-height) w-72 max-w-(--radix-popover-content-available-width) gap-0 overflow-y-auto overscroll-contain p-0"
        collisionPadding={8}
        side="bottom"
        sideOffset={6}
      >
        <QuotaPanel token={token} remote={remote} provider={provider} />
      </AppPopoverContent>
    </Popover>
  );
}

function QuotaPanel({ token, provider, remote }: AgentQuotaProps) {
  const { t, locale } = useI18n();
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  const queryClient = useQueryClient();
  const key = queryKeys.localAgentQuota(provider, remote ? remoteMetadataURL("/quota") : "");
  const quota = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => fetchLocalAgentQuota(token, provider, { remote, signal }),
    networkMode: "always",
    staleTime: 60_000,
    gcTime: Infinity,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  const refresh = useMutation({
    mutationFn: () => fetchLocalAgentQuota(token, provider, { refresh: true, remote }),
    onSuccess: (snapshot) => queryClient.setQueryData(key, snapshot),
  });
  const loading = quota.isFetching || refresh.isPending;
  const error = refresh.error || quota.error;
  const groups = quota.data && "groups" in quota.data ? quota.data.groups : undefined;
  const percent = quotaPercentFormatter(locale, 0);
  const resetTime = new Intl.DateTimeFormat(locale, { dateStyle: "short", timeStyle: "short" });

  return (
    <div className="px-3 pb-1.5 text-xs leading-4.5">
      <div className="sticky top-0 z-10 bg-popover">
        <div className="flex items-center justify-between gap-2 py-1.5">
          <h3 className="font-medium text-muted-foreground">{t("picker.quotaAccount")}</h3>
          <Button type="button" size="icon-sm" variant="ghost" className="pudding-round-action" aria-label={t("picker.quotaRefresh")}
            title={t("picker.quotaRefresh")} disabled={loading} onClick={() => refresh.mutate()}>
            {loading ? <Spinner /> : <RefreshCw />}
          </Button>
        </div>
        {!loading && error ? <p role="alert" className="py-2 text-muted-foreground">{t(provider === antigravityProfileID ? quotaErrorKey(error) : "picker.acpQuotaUnavailable")}</p> : null}
      </div>
      {loading && !quota.data ? <p role="status" className="py-2 text-muted-foreground">{t("common.loading")}</p> : null}
      {!loading && !error && groups?.length === 0 ? (
        <p role="status" className="py-2 text-muted-foreground">{t("picker.quotaUnavailable")}</p>
      ) : null}
      {quota.data && "credits" in quota.data && <CreditBalances quota={quota.data} />}
      {groups?.map((group) => (
        <section key={group.name} className="border-t border-border/50 py-2">
          <h4 className="mb-1.5 font-semibold text-foreground">{group.name}</h4>
          <dl className="space-y-2">
            {(["weekly", "5h"] as const).map((window) => {
              const bucket = group.windows.find((entry) => entry.window === window);
              if (!bucket) return null;
              const label = t(window === "5h" ? "picker.quotaFiveHours" : "picker.quotaWeekly");
              const remaining = t("picker.quotaRemaining", { percent: percent(bucket.remainingFraction) });
              const resetAt = Date.parse(bucket.resetAt ?? "");
              const countdown = resetAt > now ? formatQuotaCountdown(resetAt - now, locale) : undefined;
              return (
                <QuotaRow key={window} label={label} remaining={remaining} fraction={bucket.remainingFraction}
                  inactive={bucket.disabled} detailTitle={countdown ? resetTime.format(resetAt) : undefined}>
                  {bucket.disabled && <span>{t("picker.quotaInactive")}</span>}
                  {countdown && <time dateTime={bucket.resetAt}>{t("picker.quotaResetsIn", { time: countdown })}</time>}
                  {!bucket.disabled && !countdown && t("picker.quotaNoResetTime")}
                </QuotaRow>
              );
            })}
          </dl>
        </section>
      ))}
    </div>
  );
}

// Reserve 0% and 100% for empty and full balances, even at the display precision.
function quotaPercentFormatter(locale: string, digits: 0 | 1) {
  const percent = new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: digits });
  const step = digits === 0 ? 0.01 : 0.001;
  return (fraction: number) => {
    if (fraction > 0 && fraction < step) return `<${percent.format(step)}`;
    if (fraction < 1 && fraction > 1 - step) return `>${percent.format(1 - step)}`;
    return percent.format(fraction);
  };
}

function CreditBalances({ quota }: { quota: ACPCreditQuota }) {
  const { t, locale } = useI18n();
  const number = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 });
  const percent = quotaPercentFormatter(locale, 1);
  const labels = { plan: "picker.quotaPlan", addon: "picker.quotaAddon", organization: "picker.quotaOrganization" };
  return (
    <dl className="space-y-2 border-t border-border/50 py-2">
      {quota.credits.map(({ kind, remaining, total }) => {
        const fraction = total === undefined ? undefined : Math.min(1, remaining / total);
        const balance = fraction === undefined ? number.format(remaining) : percent(fraction);
        return (
          <QuotaRow key={kind} label={t(labels[kind])} fraction={fraction}
            remaining={t("picker.quotaRemaining", { percent: balance })}>
            {total !== undefined && `${number.format(remaining)} / ${number.format(total)}`}
          </QuotaRow>
        );
      })}
      {quota.expiresAt && (
        <div className="flex flex-wrap justify-between gap-x-2 border-t border-border/50 pt-2 text-[11px] leading-4 text-muted-foreground">
          <dt>{t("picker.quotaExpires")}</dt>
          <dd><time dateTime={quota.expiresAt}>{new Intl.DateTimeFormat(locale, { dateStyle: "short", timeStyle: "short" }).format(new Date(quota.expiresAt))}</time></dd>
        </div>
      )}
    </dl>
  );
}

function QuotaRow({ label, remaining, fraction, inactive, detailTitle, children }: {
  label: string;
  remaining: string;
  fraction?: number;
  inactive?: boolean;
  detailTitle?: string;
  children?: ReactNode;
}) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 gap-y-0.5">
      <dt className="truncate text-foreground/85" title={label}>{label}</dt>
      <dd className="flex items-center gap-1.5 font-medium whitespace-nowrap text-foreground tabular-nums">
        <span aria-hidden={fraction !== undefined}>{remaining}</span>
        {fraction !== undefined && <QuotaRing label={label} remaining={remaining} fraction={fraction} inactive={inactive} />}
      </dd>
      {children && (
        <dd className="col-span-full space-x-2 truncate text-[11px] leading-4 text-muted-foreground tabular-nums" title={detailTitle}>
          {children}
        </dd>
      )}
    </div>
  );
}

function QuotaRing({ label, remaining, fraction, inactive }: { label: string; remaining: string; fraction: number; inactive?: boolean }) {
  return (
    <span
      role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={1} aria-valuenow={fraction} aria-valuetext={remaining}
      className={cn("size-4 shrink-0 rounded-full", inactive ? "text-muted-foreground" : fraction <= 0.1 ? "text-destructive" : fraction <= 0.25 ? "text-warning" : "text-success")}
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
