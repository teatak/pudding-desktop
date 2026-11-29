import { useContext } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { toast } from "@/lib/notifications";
import { listStudioMounts } from "@/api/client";
import { StudioItemIcon } from "@/components/studio/StudioItemIcon";
import { useI18n } from "@/i18n";
import { openStudioReveal } from "@/state/studioRevealStore";
import { useSessionWorkspaceVisible } from "@/hooks/useSessionWorkspacePresentation";
import { getStudioItem, studioKeys } from "./client";
import { WidgetRuntimeContext, widgetRuntimeKey } from "./runtimeContext";
import { useWidgetPreviews, type WidgetInteractionPreview } from "./previewRuntime";
import { WidgetPreviewViewport } from "./WidgetPreviewPip";

const runtimeKey = (activity: WidgetInteractionPreview) => widgetRuntimeKey(
  activity.ownerSessionID, `${activity.id}:${activity.revisionHash}:${activity.bindingVersion}`,
);

export function useWidgetInteractionPreview(sessionID: string) {
  const activity = useWidgetPreviews()[sessionID];
  const context = useContext(WidgetRuntimeContext);
  const workspaceOpen = useSessionWorkspaceVisible(sessionID);
  return activity?.kind === "interaction" && !workspaceOpen &&
    !context?.mainTargets.has(runtimeKey(activity)) ? activity : undefined;
}

export function WidgetInteractionPip({ activity, token, embedded = false }: {
  activity: WidgetInteractionPreview; token: string; embedded?: boolean;
}) {
  const { t } = useI18n();
  const navigate = useNavigate({ from: "/" });
  const item = useQuery({
    queryKey: studioKeys.detail(activity.id),
    queryFn: () => getStudioItem(token, activity.id),
  });
  const open = async () => {
    if (activity.ownerSessionID === "library") {
      await navigate({ to: "/", search: { view: "studio", item: activity.id } });
      return;
    }
    // Reveal the existing host. Opening the item in the caller's session would
    // create another page with independent state.
    const mounts = await listStudioMounts(token, activity.ownerSessionID);
    const mount = mounts.items.find(m => m.itemID === activity.id && m.visible);
    if (!mount) throw new Error(t("studio.openFailed"));
    await navigate({ to: "/", search: previous =>
      ("session" in previous && previous.session === activity.ownerSessionID) || ("split" in previous && previous.split === activity.ownerSessionID)
        ? previous : { session: activity.ownerSessionID },
    });
    openStudioReveal(activity.ownerSessionID, mount.id);
  };
  const content = <div data-widget-interaction-pip={activity.targetID} data-phase={activity.phase}
    className="pointer-events-none overflow-hidden border-t border-border/70 bg-popover">
    <WidgetPreviewViewport target={runtimeKey(activity)} />
  </div>;
  if (embedded) return content;
  return <button type="button" aria-label={`${t("workspace.openArtifact")}: ${activity.title}`}
    className="pointer-events-auto w-full max-w-64 shrink-0 self-end overflow-hidden rounded-xl border border-border/70 bg-popover text-left text-popover-foreground shadow-lg"
    onClick={() => void open().catch(() => toast.error(t("studio.openFailed")))}>
    <span className="flex min-w-0 items-center gap-2 px-3 py-2">
      <StudioItemIcon icon={item.data?.icon} iconColor={item.data?.iconColor} />
      <span className="truncate text-xs font-medium">{activity.title}</span>
    </span>
    {content}
  </button>;
}
