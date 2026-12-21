import { useEffect, useRef, useState } from "react";
import { ChevronDown, Plus } from "lucide-react";
import { useI18n } from "@/i18n";
import type { AIRequestSessionController } from "@/hooks/useAIRequestSession";
import { Button } from "@/components/ui/button";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem } from "@/components/ui/command";
import { ConversationLoadState } from "./ConversationLoadState";
import { AssistantAvatar } from "./assistant/AssistantAvatar";
import { Spinner } from "@/components/Spinner";
import { RequestTargetList } from "@/components/RequestTargetList";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useClientCapabilities } from "@/lib/clientCapabilities";
import { cn } from "@/lib/utils";
import { openSettings } from "@/state/settingsDialogStore";

export function AIRequestSessionPicker({ request, open = true, iconOnly = false, showAssistantAvatar = false, className, onAfterClose }: {
  request: AIRequestSessionController; open?: boolean;
  iconOnly?: boolean;
  showAssistantAvatar?: boolean;
  className?: string;
  onAfterClose: () => void;
}) {
  const { t } = useI18n();
  const { busy, creating, destination, modelDescription, sessionTitle, scope, targetID,
    modelCatalog, options, setTarget, createNewSession } = request;
  const [sessionPickerOpen, setSessionPickerOpen] = useState(false);
  const interactedOutsideRef = useRef(false);
  const selectedRef = useRef(false);
  const createPending = useRef(false);
  const [createError, setCreateError] = useState("");
  const capabilities = useClientCapabilities();
  const assistant = request.assistant.data?.assistant;

  useEffect(() => {
    if (!open || sessionPickerOpen || busy || !selectedRef.current || destination?.id !== targetID) return;
    selectedRef.current = false;
    // Selecting a session changes the floating-layer scope, which deliberately
    // suppresses its close autofocus. Focus the selected, loaded conversation
    // as an explicit action instead; dismissal/navigation must not request it.
    if (!interactedOutsideRef.current && document.hasFocus()) onAfterClose();
  }, [open, sessionPickerOpen, busy, destination?.id, targetID, onAfterClose]);

  return (
    <Popover
        open={open && sessionPickerOpen}
        onOpenChange={(nextOpen) => {
          if (busy) return;
          if (nextOpen) {
            interactedOutsideRef.current = false;
            selectedRef.current = false;
            setCreateError("");
          }
          setSessionPickerOpen(nextOpen);
        }}
    >
      <PopoverTrigger asChild>
        <Button
          data-ai-request-session=""
          type="button"
          variant="ghost"
          size="sm"
          disabled={busy}
          aria-label={iconOnly ? t("studio.selectSession") : undefined}
          className={cn(
            "pudding-round-action",
            iconOnly ? "size-6 shrink-0 p-0 text-muted-foreground" : "h-7 min-w-0 flex-1 justify-start gap-1 px-1 text-xs font-normal",
            className,
          )}
          title={
            destination
              ? [
                  scope(targetID),
                  sessionTitle(destination),
                  modelDescription(destination),
                ]
                  .filter(Boolean)
                  .join(" · ")
              : t("studio.selectSession")
          }
        >
          {showAssistantAvatar && destination && assistant && destination.id === assistant.sessionID && <AssistantAvatar appearance={assistant.appearance} className="size-5 shrink-0" />}
          <span className={iconOnly ? "sr-only" : "truncate"}>
            {destination ? sessionTitle(destination) : t("studio.selectSession")}
          </span>
          <span className="sr-only">{scope(targetID)}</span>
          <ChevronDown className="size-3 shrink-0" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        data-ai-session-picker=""
        className="no-drag-region w-72 gap-0 p-0"
        align="start"
        side="top"
        onInteractOutside={(event) => {
          if (busy) {
            event.preventDefault();
            return;
          }
          interactedOutsideRef.current = true;
        }}
        onEscapeKeyDown={(event) => {
          if (busy) {
            event.preventDefault();
            return;
          }
          interactedOutsideRef.current = true;
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
        }}
      >
        <Command defaultValue={destination?.id} className="h-auto pb-0">
          <CommandInput
            data-ai-session-search
            autoFocus
            disabled={busy}
            placeholder={t("selectionComment.searchSessions")}
          />
          <RequestTargetList>
            <ConversationLoadState pending={request.sessions.isPending} error={request.sessions.error} onRetry={() => { void request.sessions.refetch(); }} />
            <ConversationLoadState pending={request.assistant.isLoading} error={request.assistant.error} onRetry={() => { void request.assistant.refetch(); }} />
            {!request.sessions.isPending && !request.sessions.error && <CommandEmpty>
              {t(options.length ? "selectionComment.noMatches" : "selectionComment.noSessions")}
            </CommandEmpty>}
            <CommandGroup className="py-0">
              {options.map((session) => (
                <CommandItem
                  key={session.id}
                  className="h-12"
                  value={session.id}
                  keywords={[
                    sessionTitle(session),
                    session.provider,
                    session.model,
                    modelDescription(session),
                  ]}
                  data-ai-session-title={sessionTitle(session)}
                  data-ai-session-assistant={session.id === assistant?.sessionID ? "" : undefined}
                  disabled={busy}
                  data-checked={session.id === targetID}
                  onSelect={() => {
                    setTarget(session.id);
                    selectedRef.current = true;
                    setSessionPickerOpen(false);
                  }}
                >
                  {session.id === assistant?.sessionID && <AssistantAvatar appearance={assistant.appearance} className="size-6 shrink-0" />}
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="truncate">
                        {sessionTitle(session)}
                      </span>
                      <span className="shrink-0 text-[10px] text-muted-foreground">
                        {scope(session.id)}
                      </span>
                    </div>
                    <p className="truncate text-[10px] text-muted-foreground">
                      {modelDescription(session)}
                    </p>
                  </div>
                </CommandItem>
              ))}
            </CommandGroup>
          </RequestTargetList>
        </Command>
        <div className="border-t p-1">
          <Button
            data-ai-request-new-session
            type="button"
            variant="ghost"
            size="sm"
            className="h-7 w-full justify-start gap-2 px-2 text-xs hover:bg-interactive-hover dark:hover:bg-interactive-hover hover:text-foreground active:bg-interactive-pressed"
            disabled={busy || modelCatalog.isPending}
            aria-busy={creating}
            onClick={async () => {
              if (busy || createPending.current) return;
              createPending.current = true;
              setCreateError("");
              try {
                if (await createNewSession()) {
                  selectedRef.current = true;
                  setSessionPickerOpen(false);
                }
              } catch (error) {
                setCreateError((error as Error).message);
              } finally { createPending.current = false; }
            }}
          >
            {creating ? <Spinner className="size-3.5" /> : <Plus className="size-3.5" />}
            {t(creating ? "studio.conversation.creating" : "selectionComment.newSession")}
          </Button>
          {createError && <div role="alert" className="space-y-1 px-2 py-1.5 text-xs text-destructive">
            <p>{createError}</p>
            {createError === t("selectionComment.noModels") && capabilities.configuration &&
              <button type="button" className="underline" onClick={() => { setSessionPickerOpen(false); openSettings("model"); }}>{t("settings.title")}</button>}
          </div>}
        </div>
      </PopoverContent>
    </Popover>
  );
}
