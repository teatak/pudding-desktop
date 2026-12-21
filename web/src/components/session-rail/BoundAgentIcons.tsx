import { AppTooltip } from "@/components/AppTooltip";
import { ExternalAgentIcon } from "@/components/ExternalAgentIcon";
import { ShellActionButton } from "@/components/ShellActionButton";
import { useExternalAgentBindings } from "@/hooks/useExternalAgentBindings";
import { useI18n } from "@/i18n";
import { formatExternalAgentDisplayName } from "@/mcp/externalAgent";

export function BoundAgentIcons({ sessionID, token, onOpen }: { sessionID: string; token: string; onOpen: () => void }) {
  const { t } = useI18n();
  const agents = useExternalAgentBindings(token, sessionID);
  if (!agents?.length) return null;
  return agents.map(agent => {
    const name = formatExternalAgentDisplayName(agent.name, agent.title);
    return <AppTooltip key={agent.id} content={name}>
      <ShellActionButton size="sm" className="pudding-round-action h-7 shrink-0 px-1 text-muted-foreground" aria-label={t("agent.linkedNames", { names: name })} aria-haspopup="dialog" onClick={onOpen}>
        <ExternalAgentIcon pngBase64={agent.iconPNGBase64} />
      </ShellActionButton>
    </AppTooltip>;
  });
}
