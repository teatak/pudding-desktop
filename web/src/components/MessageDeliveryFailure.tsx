import { APIError } from "@/api/client";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/i18n";
import { getSubmitFailure } from "@/lib/submitFailure";
import { useQueryClient } from "@tanstack/react-query";
import { retryUserMessage } from "@/lib/messageDelivery";
import type { PendingUserMessage } from "@/state/overlayStore";

export function MessageDeliveryFailure({ input, token }: { input: PendingUserMessage; token: string }) {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const { message } = getSubmitFailure(input.failure?.cause, {
    noModel: t("composer.noModel"), providerConfig: t("composer.providerConfig"),
    submitFailed: t("composer.submitFailed"), turnRunning: t("composer.turnRunning"), steerBlocked: t("composer.steerBlocked"),
  });
  const cause = input.failure?.cause;
  const description = cause === undefined ? t("composer.deliveryUnconfirmed")
    : cause instanceof APIError && cause.code === "turn_not_active" ? t("composer.steerNotActive") : message;
  return <span className="inline-flex min-w-0 max-w-full items-center gap-1 text-xs">
    <span className="truncate text-destructive" title={description}>{description}</span>
    <Button data-retry-delivery type="button" size="sm" variant="ghost" className="h-6 shrink-0 px-2 text-xs" onClick={() => void retryUserMessage(token, queryClient, input)}>{t("common.retry")}</Button>
  </span>;
}
