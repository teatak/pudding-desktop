import { useI18n } from "@/i18n";
import { useStudioConversationSource } from "./StudioConversationContext";
import { StudioConversationPanel, type StudioConversationProps } from "./StudioConversation";
import { ConversationLayer } from "./ConversationLayer";

const prepareChat: StudioConversationProps["prepare"] = async text => ({ text });
const ignoreOpen = () => {};

export function StudioWorkspaceConversation({ token, itemID, active, presented, inline, headerTarget, inlineContainer }: {
  token: string; itemID?: string; active: boolean; presented: boolean; inline: boolean; headerTarget: HTMLDivElement | null; inlineContainer: HTMLDivElement | null;
}) {
  const { t } = useI18n();
  const { source, references, remove, sent } = useStudioConversationSource(itemID);
  return <div data-studio-conversation-workspace className="pointer-events-none absolute inset-x-0 bottom-0 top-(--toolbar-h)">
    <ConversationLayer active={presented} floating={!inline} inlineContainer={inlineContainer}>
      <StudioConversationPanel token={token} visible={active} presented={presented} inline={inline} headerTarget={headerTarget}
        item={source?.item ?? { id: "", name: t("studio.title") }}
        references={references} contextKey={source?.contextKey ?? ""}
        prepare={source?.prepare ?? prepareChat} registerSession={source?.registerSession}
        open={source?.open ?? false} setOpen={source?.setOpen ?? ignoreOpen}
        onRemove={remove} onSent={sent} />
    </ConversationLayer>
  </div>;
}
