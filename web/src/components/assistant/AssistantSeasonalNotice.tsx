import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { getAssistant, saveAssistant } from "@/api/assistant";
import { queryKeys } from "@/api/queryKeys";
import { Button } from "@/components/ui/button";
import { X } from "@/components/icons";
import { useAssistant } from "@/hooks/useAssistant";
import { useI18n } from "@/i18n";
import { SEASONAL_OUTFITS, assistantSeason, wearsSeasonalOutfit, type SeasonalEvent } from "@/lib/assistantSeasonal";
import { useAssistantSeasonalStore } from "@/state/assistantSeasonalStore";

export function AssistantSeasonalNotice({ token, sessionID }: { token: string; sessionID: string }) {
  const { t, locale } = useI18n();
  const client = useQueryClient();
  const profile = useAssistant(token);
  const [date, setDate] = useState(() => new Date());
  useEffect(() => {
    const refresh = () => setDate(new Date());
    const nextDay = new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1);
    const timer = window.setTimeout(refresh, nextDay.getTime() - date.getTime());
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [date]);
  const event = assistantSeason(date);
  const dismissedYear = useAssistantSeasonalStore(state => event ? state.dismissedYears[event.holiday][sessionID] : undefined);
  const dismiss = useAssistantSeasonalStore(state => state.dismiss);
  const mutation = useMutation({
    scope: { id: "assistant-profile" },
    mutationFn: async ({ holiday }: SeasonalEvent) => {
      await client.cancelQueries({ queryKey: queryKeys.assistant(), exact: true });
      // Read inside the shared save queue so a recent profile edit is preserved.
      const snapshot = await getAssistant(token);
      const assistant = snapshot.assistant!;
      return saveAssistant(token, {
        expectedRevision: assistant.revision,
        name: assistant.name, userName: assistant.userName,
        communicationPreference: snapshot.memories.find(memory => memory.id === "communication_preference")?.content ?? "",
        appearance: SEASONAL_OUTFITS[holiday].appearance,
      });
    },
    onSuccess: (saved, { holiday, year }: SeasonalEvent) => {
      client.setQueryData(queryKeys.assistant(), saved);
      dismiss(holiday, sessionID, year);
    },
    onError: () => {
      toast.error(t("assistant.seasonal.failed"));
      void client.invalidateQueries({ queryKey: queryKeys.assistant(), exact: true });
    },
  });
  const activeEvent = event
    && !(event.holiday === "springFestival" && locale === "en")
    && dismissedYear !== event.year
    && profile.data?.assistant
    && !wearsSeasonalOutfit(profile.data.assistant.appearance, event.holiday)
    ? event
    : null;
  const visible = activeEvent !== null;
  const noticeRef = useRef<HTMLElement | null>(null);

  useLayoutEffect(() => {
    if (!visible) return;
    const notice = noticeRef.current;
    const conversation = notice?.closest<HTMLElement>(".pudding-conversation");
    if (!notice || !conversation) return;
    let currentHeight = -1;
    const updateOffset = (entry?: ResizeObserverEntry) => {
      const nextHeight = Math.ceil(
        entry?.borderBoxSize?.[0]?.blockSize ?? notice.getBoundingClientRect().height,
      );
      if (currentHeight === nextHeight) return;
      currentHeight = nextHeight;
      if (nextHeight > 0) {
        conversation.style.setProperty(
          "--pudding-composer-bottom-dock-offset",
          `calc(${nextHeight}px + var(--pudding-composer-bottom-dock-gap, 0.5rem))`,
        );
      } else {
        conversation.style.removeProperty("--pudding-composer-bottom-dock-offset");
      }
    };
    updateOffset();
    const observer = new ResizeObserver(([entry]) => updateOffset(entry));
    observer.observe(notice, { box: "border-box" });
    return () => {
      observer.disconnect();
      conversation.style.removeProperty("--pudding-composer-bottom-dock-offset");
    };
  }, [visible]);

  if (!activeEvent) return null;

  return <aside ref={noticeRef} data-assistant-seasonal={activeEvent.holiday} className="pudding-composer-floating-panel absolute left-1/2 z-10 flex w-max max-w-[calc(100%-8rem)] -translate-x-1/2 items-center gap-1.5 rounded-lg border bg-background px-2 py-0.5 text-xs">
    <span aria-hidden="true">{SEASONAL_OUTFITS[activeEvent.holiday].emoji}</span>
    <div className="flex min-w-0 flex-wrap items-center justify-center gap-x-2 gap-y-0.5">
      <span className="text-center text-muted-foreground">{t(`assistant.${activeEvent.holiday}.message`)}</span>
      <Button type="button" variant="ghost" size="xs" data-seasonal-dress
        disabled={mutation.isPending} onClick={() => mutation.mutate(activeEvent)}>{t("assistant.seasonal.dress")}</Button>
    </div>
    <Button type="button" variant="ghost" size="icon-xs" className="pudding-round-action" data-seasonal-dismiss
      aria-label={t("common.close")} onClick={() => dismiss(activeEvent.holiday, sessionID, activeEvent.year)}><X className="size-3" /></Button>
  </aside>;
}
