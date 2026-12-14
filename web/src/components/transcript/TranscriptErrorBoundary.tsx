import { Component, type ErrorInfo, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { useI18n } from "@/i18n";
import { reportConversationError } from "@/lib/conversationErrors";

function TranscriptUnavailable({ onReload }: { onReload: () => void }) {
  const { t } = useI18n();
  return (
    <div className="mb-[var(--pudding-composer-overlay-height)] flex min-h-0 flex-1 flex-col items-center justify-center gap-3 px-4 text-center">
      <p role="alert" className="text-sm text-muted-foreground">{t("transcript.historyUnavailable")}</p>
      <Button type="button" variant="outline" size="sm" onClick={onReload}>
        {t("transcript.reloadConversation")}
      </Button>
    </div>
  );
}

// Only remount the history reader. The composer and event subscription stay live.
export class TranscriptErrorBoundary extends Component<{ sessionID: string; children: ReactNode }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    reportConversationError("transcript", this.props.sessionID, error, info.componentStack);
  }

  render() {
    return this.state.failed
      ? <TranscriptUnavailable onReload={() => this.setState({ failed: false })} />
      : this.props.children;
  }
}
