import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import type { ChatAssistantSnapshot } from "@/api/assistant";
import { queryKeys } from "@/api/queryKeys";
import { AppTooltip } from "@/components/AppTooltip";
import { ShellActionButton } from "@/components/ShellActionButton";
import { useI18n } from "@/i18n";
import { AssistantIcon } from "./AssistantAvatar";

export function AssistantTaskSourceBadge({ iconOnly = false }: { iconOnly?: boolean }) {
  const { t } = useI18n();
  const profile = useQuery<ChatAssistantSnapshot>({ queryKey: queryKeys.assistant(), enabled: false });
  const name = profile.data?.assistant?.name || t("assistant.defaultName");
  const label = t("assistant.taskAssignedBy", { name });
  if (iconOnly) return <span data-assistant-task-source data-assistant-task-avatar role="img" aria-label={label} title={label} className="flex size-4 shrink-0 items-center justify-center text-muted-foreground"><AssistantIcon appearance={profile.data?.assistant?.appearance} /></span>;
  const returnLabel = t("assistant.returnTo", { name });
  return <AppTooltip content={returnLabel}>
    <ShellActionButton asChild size="icon-sm" className="size-(--toolbar-icon-button-size) shrink-0 p-0">
      <Link data-assistant-task-source to="/" search={{ view: "assistant" }} aria-label={returnLabel}>
        <AssistantIcon appearance={profile.data?.assistant?.appearance} />
      </Link>
    </ShellActionButton>
  </AppTooltip>;
}
