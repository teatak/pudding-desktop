import type { ReactNode } from "react";
import { ShellActionButton } from "./ShellActionButton";
import { Spinner } from "./Spinner";
import { useI18n } from "@/i18n";

export function ConversationLoadState({ pending, error, onRetry, children }: {
  pending: boolean;
  error?: Error | null;
  onRetry: () => void;
  children?: ReactNode;
}) {
  const { t } = useI18n();
  if (pending) return <div data-conversation-loading role="status" className="flex min-h-16 flex-1 items-center justify-center p-4 text-muted-foreground">
    <Spinner className="size-5" aria-label={t("common.loading")} />
  </div>;
  if (error) return <div data-conversation-load-error role="alert" className="m-auto grid gap-3 p-4 text-sm">
    <p>{t("session.loadFailed")}</p>
    <p className="break-words text-xs text-muted-foreground">{error.message}</p>
    <ShellActionButton onClick={onRetry}>{t("common.retry")}</ShellActionButton>
  </div>;
  return children;
}
