import { useEffect, useRef, useState, type ReactNode } from "react";

import { ComposerChristmasDecor, useChristmasComposerActive } from "@/components/ComposerChristmasDecor";
import { composerShellClassName } from "@/components/composerControlStyles";
import { useExternalAgentBindings } from "@/hooks/useExternalAgentBindings";
import { useI18n } from "@/i18n";
import { cn } from "@/lib/utils";

const idleTimeoutMs = 5 * 60_000;

export function useExternalAgentComposerMask(token: string, sessionID: string, running: boolean, externalRunning: boolean) {
  const bindings = useExternalAgentBindings(token, sessionID);
  const agent = bindings?.[0];
  const bindingID = externalRunning ? undefined : agent?.id;
  const [unlockedID, setUnlockedID] = useState<string>();
  const timer = useRef<number>(undefined);

  useEffect(() => {
    setUnlockedID(undefined);
    return () => window.clearTimeout(timer.current);
  }, [bindingID]);

  function restartTimer() {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setUnlockedID(undefined), idleTimeoutMs);
  }

  const unlocked = Boolean(bindingID && bindingID === unlockedID);
  return {
    maskedAgent: !running && !externalRunning && !unlocked ? agent : undefined,
    onActivity: unlocked ? restartTimer : undefined,
    unlock() {
      setUnlockedID(bindingID);
      restartTimer();
    },
  };
}

export function ExternalAgentComposerShell({ maskedStatus, micActive, onActivity, onUnlock, children }: {
  maskedStatus?: string;
  micActive: boolean;
  onActivity?: () => void;
  onUnlock: () => void;
  children: ReactNode;
}) {
  const { t } = useI18n();
  const christmasActive = useChristmasComposerActive();
  return (
    <div className={cn(composerShellClassName, "group/composer", christmasActive && "is-christmas", micActive && "is-mic-active")}
      onPointerDownCapture={onActivity} onKeyDownCapture={onActivity} onInputCapture={onActivity}
      onWheelCapture={onActivity} onFocusCapture={onActivity}>
      <ComposerChristmasDecor active={christmasActive} />
      <div className="contents" inert={Boolean(maskedStatus) || undefined}>{children}</div>
      {maskedStatus && (
        <button
          type="button"
          data-external-agent-unlock
          aria-label={t("agent.inputInPudding")}
          aria-description={maskedStatus}
          className="absolute top-3.5 right-3 z-20 inline-flex h-7 cursor-default items-center rounded-full border border-border/70 bg-muted/50 px-2.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          onClick={onUnlock}
        >
          {t("agent.inputInPudding")}
        </button>
      )}
    </div>
  );
}
