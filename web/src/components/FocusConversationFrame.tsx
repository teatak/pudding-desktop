import { useCallback, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { getSession } from "@/api/client";
import { queryKeys } from "@/api/queryKeys";
import { useI18n } from "@/i18n";
import { useChildSessions } from "@/hooks/useChildSessions";
import { setWorkspacePresentation } from "@/state/workspaceStore";
import { ConversationFrame, ConversationIconButton } from "@/studio/ConversationFrame";
import { useConversationSummary } from "@/studio/useConversationSummary";
import { defaultConversationLayout, parseConversationLayout, type ConversationLayout } from "@/studio/conversationLayout";
import { ArrowLeftRight } from "lucide-react";
import "@/studio/studioConversation.css";

const storageKey = "pudding.focusConversationLayout.v1";
function initialLayout(): ConversationLayout {
  try {
    const saved = parseConversationLayout(JSON.parse(localStorage.getItem(storageKey) || "null"));
    if (saved) return saved;
  } catch { /* A missing preference does not prevent opening the workspace. */ }
  return { ...defaultConversationLayout, mode: "compact" };
}

// The existing ChatPanes stay mounted inside this frame, including both split
// inputs. Only geometry and which split is visible change in focus mode.
export function FocusConversationFrame({ token, enabled, activeSessionID, otherSessionID, children }: {
  token: string; enabled: boolean; activeSessionID: string; otherSessionID?: string; children: ReactNode;
}) {
  const { t } = useI18n();
  const [layout, setLayout] = useState(initialLayout);
  const update = useCallback((patch: Partial<ConversationLayout>) => setLayout(current => {
    const next = { ...current, ...patch };
    try { localStorage.setItem(storageKey, JSON.stringify(next)); } catch { /* Layout preferences must not block interaction. */ }
    return next;
  }), []);
  const session = useQuery({ queryKey: queryKeys.session(activeSessionID), queryFn: () => getSession(token, activeSessionID), enabled: enabled && !!activeSessionID });
  const childSessions = useChildSessions(token, activeSessionID, enabled);
  const summary = useConversationSummary(token, enabled ? session.data : undefined, childSessions.data?.children.map(child => child.session.id) ?? []);
  return <ConversationFrame enabled={enabled} focusConversation layout={layout} update={update}
    summary={summary} sessionKey={activeSessionID}
    title={<span className="min-w-0 max-w-44 truncate px-1.5 text-xs text-muted-foreground">{session.data?.title}</span>}
    actions={otherSessionID && <ConversationIconButton label={t("studio.switchConversation")} icon={<ArrowLeftRight className="size-3.5" />}
      onClick={() => setWorkspacePresentation(otherSessionID, "focused")} action="switch" />}>
    {children}
  </ConversationFrame>;
}
