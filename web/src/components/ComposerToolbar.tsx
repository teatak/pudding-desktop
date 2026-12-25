import { useCallOwnsAudio } from "@/state/assistantLiveStore";
import { useClientCapabilities } from "@/lib/clientCapabilities";
import { ArrowUp } from "@/components/icons";

import type { AudioBindings, Session } from "@/api/client";
import { BackgroundProcessControl } from "@/components/BackgroundProcessControl";
import { ComposerAddButton } from "@/components/ComposerAddMenu";
import { composerSendButtonClassName } from "@/components/composerControlStyles";
import { ContextUsageRing } from "@/components/ContextUsageRing";
import { ModelReasoningPicker } from "@/components/ModelReasoningPicker";
import { SessionApprovalPicker } from "@/components/ProjectComposerControls";
import { SessionAudioControls } from "@/components/SessionAudioControls";
import { Spinner } from "@/components/Spinner";
import { UIContextControl } from "@/components/UIContextControl";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useI18n } from "@/i18n";
import { primaryShortcut } from "@/lib/keyboardShortcuts";
import { formatModelLabel } from "@/lib/model";
import { cn } from "@/lib/utils";
import type { ResolvedModelSelection } from "@/lib/modelSelection";
import type { LocalAgentChoices } from "@/hooks/useModelCatalog";
import { useModelDisplayName } from "@/state/modelDisplayNameStore";
import type { UIContextPart } from "@/state/uiContextStore";

type ComposerToolbarProps = {
  addBusy: boolean;
  allowLocalAgents?: LocalAgentChoices;
  audioBindings?: AudioBindings;
  audioInputSupported?: boolean;
  showRawInput: boolean;
  cancelPending: boolean;
  compacting: boolean;
  context?: UIContextPart;
  inputDisabled?: boolean;
  mentionMenuOpen: boolean;
  audioInputDisabled: boolean;
  inheritsApprovalMode: boolean;
  reasoningEffort: string;
  sendEnabled: boolean;
  session: Session;
  showSendButton: boolean;
  showStopButton: boolean;
  queueing: boolean;
  steering: boolean;
  stopEnabled: boolean;
  submitPending: boolean;
  token: string;
  uiContextEnabled: boolean;
  onAddClick: () => void;
  onCancel: () => void;
  onModelPickerClose: () => void;
  onReasoningChange: (selection: ResolvedModelSelection, value: string) => void;
  onUIContextEnabledChange: (enabled: boolean) => void;
};

export function ComposerToolbar({
  addBusy,
  allowLocalAgents,
  audioBindings,
  audioInputSupported,
  showRawInput,
  cancelPending,
  compacting,
  context,
  inputDisabled = false,
  mentionMenuOpen,
  audioInputDisabled,
  inheritsApprovalMode,
  reasoningEffort,
  sendEnabled,
  session,
  showSendButton,
  showStopButton,
  queueing,
  steering,
  stopEnabled,
  submitPending,
  token,
  uiContextEnabled,
  onAddClick,
  onCancel,
  onModelPickerClose,
  onReasoningChange,
  onUIContextEnabledChange,
}: ComposerToolbarProps) {
  const capabilities = useClientCapabilities();
  const inCall = useCallOwnsAudio();
  const displayName = useModelDisplayName(session.provider, session.model);
  const { t } = useI18n();
  const inactiveToolbarClassName = inputDisabled ? "pointer-events-none select-none opacity-40" : undefined;

  return (
    <div data-composer-toolbar className="relative flex min-w-0 items-center gap-0.5 px-1.5 pb-1.5">
      <div
        data-composer-toolbar-leading
        className="flex min-w-0 flex-1 items-center gap-0.5"
      >
        <div
          inert={inputDisabled || undefined}
          className={cn("flex shrink-0 items-center", inactiveToolbarClassName)}
        >
          <ComposerAddButton
            active={mentionMenuOpen}
            busy={addBusy}
            label={t("composer.addMenuTitle")}
            onClick={onAddClick}
          />
        </div>
        {capabilities.sessionApprovalMode && !inheritsApprovalMode ? <SessionApprovalPicker key={session.id} session={session} token={token} /> : null}
        {context ? (
          <div
            inert={inputDisabled || undefined}
            className={cn("flex shrink-0 items-center", inactiveToolbarClassName)}
          >
            <UIContextControl
              context={context}
              enabled={uiContextEnabled}
              onEnabledChange={onUIContextEnabledChange}
            />
          </div>
        ) : null}
        <BackgroundProcessControl sessionID={session.id} token={token} />
        {compacting ? (
          <span
            aria-live="polite"
            className="min-w-0 max-w-40 truncate px-1 text-xs text-muted-foreground"
            role="status"
          >
            {t("composer.compacting")}
          </span>
        ) : null}
      </div>
      <div data-composer-toolbar-actions className="contents">
      <div
        inert={inputDisabled || undefined}
        className={cn("ml-auto flex min-w-0 items-center gap-0.5", inactiveToolbarClassName)}
      >
        <ContextUsageRing token={token} sessionID={session.id} />
        {capabilities.modelSettings ? <ModelReasoningPicker
          allowLocalAgents={allowLocalAgents}
          allowExecution={!inheritsApprovalMode && session.activeMode === "code" && session.modeLease === "session"}
          className="min-w-0"
          token={token}
          session={session}
          reasoningValue={reasoningEffort}
          onAfterClose={onModelPickerClose}
          onReasoningChange={onReasoningChange}
        /> : <span className="max-w-28 truncate text-xs text-muted-foreground">{formatModelLabel(session.model, displayName)}</span>}
        {capabilities.voice && !inCall ? <SessionAudioControls
          inputDisabled={audioInputDisabled}
          audioInputSupported={audioInputSupported}
          showRawInput={showRawInput}
          bindings={audioBindings}
          token={token}
          sessionID={session.id}
        /> : null}
      </div>
      {showStopButton ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              aria-label={t("composer.stop")}
              className="rounded-full !bg-foreground !text-background shadow-sm hover:!bg-foreground/90 hover:!text-background dark:hover:!bg-foreground/90"
              disabled={!stopEnabled}
              size="icon"
              type="button"
              variant="ghost"
              onClick={onCancel}
            >
              {cancelPending ? (
                <Spinner />
              ) : (
                <span aria-hidden="true" className="size-2.5 rounded-[2px] bg-current" />
              )}
            </Button>
          </TooltipTrigger>
          <TooltipContent>{t("composer.stop")}</TooltipContent>
        </Tooltip>
      ) : null}
      {showSendButton ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              aria-label={t(queueing ? "composer.queue" : "composer.send")}
              aria-keyshortcuts={steering ? `Enter ${primaryShortcut("Enter").aria}` : "Enter"}
              className={composerSendButtonClassName}
              disabled={!sendEnabled}
              size="icon"
              type="submit"
              variant="secondary"
            >
              {submitPending ? <Spinner /> : <ArrowUp />}
            </Button>
          </TooltipTrigger>
          <TooltipContent className="grid gap-1">
            <span className="flex items-center gap-2">
              <kbd>Enter</kbd>
              <span>{t(queueing && !steering ? "composer.queue" : "composer.send")}</span>
            </span>
            {steering ? (
              <span className="flex items-center gap-2">
                <kbd>{primaryShortcut("Enter").label}</kbd>
                <span>{t("composer.steerShortcut")}</span>
              </span>
            ) : null}
          </TooltipContent>
        </Tooltip>
      ) : null}
      </div>
    </div>
  );
}
