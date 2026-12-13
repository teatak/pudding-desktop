import { useQuery } from "@tanstack/react-query";
import type { ChatAssistantSnapshot } from "@/api/assistant";
import { queryKeys } from "@/api/queryKeys";
import { useI18n } from "@/i18n";
import { AssistantIcon } from "./AssistantAvatar";

export function AssistantTaskSourceBadge() {
  const { t } = useI18n();
  const profile = useQuery<ChatAssistantSnapshot>({ queryKey: queryKeys.assistant(), enabled: false });
  const name = profile.data?.assistant?.name || t("assistant.defaultName");
  const label = t("assistant.taskAssignedBy", { name });
  return <span data-assistant-task-avatar role="img" aria-label={label} title={label} className="flex size-4 shrink-0 items-center justify-center text-muted-foreground"><AssistantIcon appearance={profile.data?.assistant?.appearance} /></span>;
}
