import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useId, useImperativeHandle, useRef, useState, type FormEvent, type ReactNode, type Ref } from "react";
import { Star } from "lucide-react";
import { toast } from "sonner";
import { favoriteAssistantAppearance, unfavoriteAssistantAppearance, saveAssistant, type AssistantAppearance, type AssistantSnapshot, type SaveAssistantInput } from "@/api/assistant";
import { APIError } from "@/api/client";
import { queryKeys } from "@/api/queryKeys";
import { AppTooltip } from "@/components/AppTooltip";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Dialog, DialogContent, DialogTitle } from "@/components/AppDialog";
import { UnsavedChangesAlert } from "@/components/UnsavedChangesAlert";
import { useUnsavedChangesGuard } from "@/hooks/useUnsavedChangesGuard";
import { useI18n } from "@/i18n";
import { DEFAULT_ASSISTANT_APPEARANCE, sameAssistantAppearance } from "@/lib/assistantAppearance";
import { appearanceVoice } from "@/lib/assistantLooks";
import { useCanCall } from "@/lib/clientCapabilities";
import { AssistantAppearanceVoice } from "./AssistantLiveSetup";
import { AssistantAppearanceEditor } from "./AssistantAppearanceEditor";
import { AssistantAppearanceLibrary } from "./AssistantAppearanceLibrary";
import { AssistantAvatar } from "./AssistantAvatar";

function preference(snapshot: AssistantSnapshot) {
  return snapshot.memories.find(memory => memory.id === "communication_preference")?.content ?? "";
}

type AssistantSettingsFormHandle = {
  requestClose: (close: () => void) => void;
};

export function AssistantSettingsDialog({ token, snapshot, open, onOpenChange }: {
  token: string; snapshot: AssistantSnapshot; open: boolean; onOpenChange: (open: boolean) => void;
}) {
  const { t } = useI18n();
  const form = useRef<AssistantSettingsFormHandle>(null);
  const close = () => onOpenChange(false);
  function handleOpenChange(nextOpen: boolean) {
    if (!nextOpen && form.current) {
      form.current.requestClose(close);
      return;
    }
    onOpenChange(nextOpen);
  }

  return <Dialog open={open} onOpenChange={handleOpenChange}>
    <DialogContent aria-describedby={undefined} className="max-h-[85vh] w-[calc(100%-2rem)] gap-0 overflow-hidden p-0 sm:max-w-190" onOpenAutoFocus={event => event.preventDefault()}>
      <AssistantSettingsForm ref={form} token={token} snapshot={snapshot} onSaveComplete={close} title={<DialogTitle>{t("assistant.edit")}</DialogTitle>} />
    </DialogContent>
  </Dialog>;
}

type AppearanceDraft = Pick<SaveAssistantInput, "name" | "appearance">;

export function AssistantSettingsForm({ ref, token, snapshot, onSaved, onSaveComplete, title }: {
  ref?: Ref<AssistantSettingsFormHandle>;
  token: string;
  snapshot: AssistantSnapshot;
  onSaved?: (snapshot: AssistantSnapshot) => void;
  onSaveComplete?: () => void;
  title?: ReactNode;
}) {
  const { t } = useI18n();
  const id = useId();
  const client = useQueryClient();
  const canCall = useCanCall();
  // A refetch must not replace the draft or let it overwrite a concurrent profile edit.
  const [input, setInput] = useState<AppearanceDraft>(() => ({
    name: snapshot.assistant?.name ?? "",
    appearance: snapshot.assistant?.appearance ?? DEFAULT_ASSISTANT_APPEARANCE,
  }));
  // Refresh history on the next opening, not during a save or the closing animation.
  const [history] = useState(() => snapshot.assistant?.appearanceHistory ?? []);
  const confirmed = useRef<SaveAssistantInput>({ ...input, expectedRevision: snapshot.assistant?.revision ?? 0,
    userName: snapshot.assistant?.userName ?? "", communicationPreference: preference(snapshot) });
  const failed = useRef<SaveAssistantInput | null>(null);
  const mounted = useRef(true);
  const [hasSaved, setHasSaved] = useState(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const mutation = useMutation({
    scope: { id: "assistant-profile" },
    mutationFn: async (draft: AppearanceDraft) => {
      await client.cancelQueries({ queryKey: queryKeys.assistant(), exact: true });
      async function write(request: SaveAssistantInput) {
        // Retry an uncertain write unchanged before using its new revision.
        failed.current = request;
        const saved = await saveAssistant(token, request);
        failed.current = null;
        confirmed.current = { ...request, expectedRevision: saved.assistant!.revision };
        client.setQueryData(queryKeys.assistant(), saved);
        onSaved?.(saved);
      }
      if (failed.current) await write(failed.current);
      const request = { ...confirmed.current, ...draft, name: draft.name.trim() };
      if (confirmed.current.expectedRevision === 0 || request.name !== confirmed.current.name || !sameAssistantAppearance(request.appearance, confirmed.current.appearance)) await write(request);
    },
    onSuccess: () => {
      setHasSaved(true);
      // Keep any newer edits made while the submitted draft was saving.
      if (mounted.current && input.name.trim() === confirmed.current.name && sameAssistantAppearance(input.appearance, confirmed.current.appearance)) onSaveComplete?.();
    },
    onError: error => {
      if (error instanceof APIError && error.code === "assistant_conflict") void client.invalidateQueries({ queryKey: queryKeys.assistant(), exact: true });
      if (!mounted.current) toast.error(t("assistant.saveFailedClosed"));
    },
  });
  const favoriteMutation = useMutation({
    scope: { id: "assistant-profile" },
    mutationFn: async (choice: { appearance: AssistantAppearance; favoriteID?: string }) => {
      await client.cancelQueries({ queryKey: queryKeys.assistant(), exact: true });
      const saved = choice.favoriteID
        ? await unfavoriteAssistantAppearance(token, choice.favoriteID)
        : await favoriteAssistantAppearance(token, choice.appearance);
      client.setQueryData(queryKeys.assistant(), saved);
      onSaved?.(saved);
    },
    onError: () => toast.error(t("assistant.favoriteFailed")),
  });
  const conflict = mutation.error instanceof APIError && mutation.error.code === "assistant_conflict";
  const dirty = input.name.trim() !== confirmed.current.name || !sameAssistantAppearance(input.appearance, confirmed.current.appearance);
  const { confirmationOpen, discard, request, setConfirmationOpen } = useUnsavedChangesGuard(dirty);
  useImperativeHandle(ref, () => ({
    requestClose(close) {
      if (!mutation.isPending) request(close);
    },
  }), [mutation.isPending, request]);
  const canSave = !mutation.isPending && !conflict && (dirty || failed.current !== null);
  const saved = hasSaved && !dirty && !mutation.isError;
  const currentFavorite = snapshot.assistant?.appearanceFavorites.find(favorite => sameAssistantAppearance(favorite.appearance, input.appearance));
  function changeAppearance(appearance: AssistantAppearance) { setInput(previous => ({ ...previous, appearance })); }
  function submit(event: FormEvent) {
    event.preventDefault();
    if (canSave) mutation.mutate(input);
  }

  const form = <form data-assistant-settings data-saving={mutation.isPending ? "" : undefined} onSubmit={submit} className="flex h-[min(32rem,85vh)] min-h-0 w-full min-w-0 flex-col">
    <Tabs defaultValue="recommended" className="min-h-0 flex-1 gap-0">
      <div className="flex shrink-0 flex-wrap items-center gap-x-5 gap-y-2 border-b px-5 py-4 pr-12">
        {title ?? <h2 className="text-base font-semibold">{t("assistant.edit")}</h2>}
        <TabsList aria-label={t("assistant.edit")} className="pudding-assistant-switch min-w-0">
          <TabsTrigger value="recommended" data-assistant-editor-tab="recommended" className="px-4">
            <span className="truncate">{t("assistant.recommendedLooks")}</span>
          </TabsTrigger>
          <TabsTrigger value="outfit" data-assistant-editor-tab="outfit" className="px-4">
            <span className="truncate">{t("assistant.outfitTab")}</span>
          </TabsTrigger>
        </TabsList>
      </div>
      <div className="grid min-h-0 flex-1 grid-cols-[210px_minmax(0,1fr)] overflow-hidden max-[560px]:grid-cols-1 max-[560px]:overflow-y-auto">
        <aside className="flex min-w-0 flex-col items-center overflow-y-auto border-r bg-muted/25 p-5 max-[560px]:overflow-visible max-[560px]:border-r-0 max-[560px]:border-b">
          <div className="grid w-full gap-2"><Label htmlFor={`${id}-name`} className="text-xs text-muted-foreground">{t("assistant.name")}</Label>
            <Input id={`${id}-name`} name="assistantName" maxLength={80} placeholder={t("assistant.defaultName")} value={input.name} onChange={event => setInput(previous => ({ ...previous, name: event.target.value }))} />
          </div>
          <div data-assistant-preview className={`relative -mx-5 flex h-42 shrink-0 items-center justify-center self-stretch overflow-x-clip ${canCall ? "my-2" : "my-5"}`}>
            <span aria-hidden="true" className="absolute bottom-5 h-2 w-24 rounded-[50%] bg-black/8 blur-[3px] dark:bg-black/30" />
            <AssistantAvatar appearance={input.appearance} className="size-36" animated />
          </div>
          {canCall && <AssistantAppearanceVoice token={token} sessionID={snapshot.assistant?.sessionID}
            appearance={input.appearance} onChange={changeAppearance} />}
          <div className="flex w-full items-center gap-2">
            <Button type="submit" data-assistant-save data-assistant-retry={mutation.isError && !conflict ? "" : undefined} disabled={!canSave} className="min-w-0 flex-1">
              {t(mutation.isPending ? "assistant.saving" : saved ? "assistant.saved" : mutation.isError ? "common.retry" : "common.save")}
            </Button>
            <AppTooltip content={t(currentFavorite ? "assistant.unfavoriteAppearance" : "assistant.favoriteAppearance")}>
              <Button type="button" variant="outline" size="icon" data-assistant-favorite aria-pressed={Boolean(currentFavorite)} aria-label={t(currentFavorite ? "assistant.unfavoriteAppearance" : "assistant.favoriteAppearance")}
                aria-disabled={favoriteMutation.isPending} onClick={() => { if (!favoriteMutation.isPending) favoriteMutation.mutate({ appearance: input.appearance, favoriteID: currentFavorite?.id }); }}>
                <Star className={currentFavorite ? "size-4 fill-current" : "size-4"} />
              </Button>
            </AppTooltip>
          </div>
          {mutation.isError && <p role="alert" className="mt-3 w-full text-xs text-destructive">{t(conflict ? "assistant.conflict" : "assistant.saveFailed")}</p>}
        </aside>
        <div data-assistant-editor-scroll className="min-h-0 min-w-0 overflow-y-auto overscroll-contain p-5 max-[560px]:min-h-90 max-[560px]:overflow-visible">
          <TabsContent value="recommended" forceMount className="m-0 data-[state=inactive]:hidden">
            <AssistantAppearanceLibrary value={input.appearance} history={history} favorites={snapshot.assistant?.appearanceFavorites ?? []}
              favoritesBusy={favoriteMutation.isPending} onRestore={changeAppearance}
              onUnfavorite={favoriteID => favoriteMutation.mutate({ appearance: input.appearance, favoriteID })} />
          </TabsContent>
          <TabsContent value="outfit" forceMount className="m-0 data-[state=inactive]:hidden">
            <AssistantAppearanceEditor value={input.appearance} disabled={false} onChange={appearance => {
              const voice = appearanceVoice(input.appearance);
              changeAppearance(voice === appearanceVoice(appearance) ? appearance : { ...appearance, voice });
            }} />
          </TabsContent>
        </div>
      </div>
    </Tabs>
  </form>;

  return <>
    {form}
    <UnsavedChangesAlert open={confirmationOpen} onDiscard={discard} onOpenChange={setConfirmationOpen} />
  </>;
}
