import type { ScheduledTaskView } from "@/api/client";
import type { ChildSession } from "@/contracts/api";
import type { ReactNode } from "react";
import { BrowserAutomationPip, useBrowserAutomationActivity } from "@/browser/BrowserRuntimeProvider";
import { useComputerPreview } from "@/hooks/useComputerPreview";
import { WidgetInteractionPip, useWidgetInteractionPreview } from "@/studio/WidgetInteractionPip";
import { WidgetPreviewPip, useWidgetSourcePreview } from "@/studio/WidgetPreviewPip";
import { ComputerUsePip } from "./ComputerUsePip";
import { ConversationActivityCard } from "./ConversationActivityCard";
import type { WorkspaceArtifact } from "./workspace/types";

export type ConversationActivityPresentation = "toolbar" | "wide";

// Mount only for a presented conversation. Hidden floating/child panes must
// not register native preview viewports or competing computer subscriptions.
export function ConversationActivity({ sessionID, token, artifacts, children, scheduledTasks, assistantTask, presentation, transition }: {
  sessionID: string; token: string; artifacts: WorkspaceArtifact[];
  children: ChildSession[]; scheduledTasks: ScheduledTaskView[]; presentation: ConversationActivityPresentation;
  transition?: "entering" | "exiting";
  assistantTask?: ReactNode;
}) {
  const wide = presentation === "wide";
  const widgetPreview = useWidgetSourcePreview(sessionID);
  const interaction = useWidgetInteractionPreview(sessionID);
  const interactionArtifact = interaction?.ownerSessionID === sessionID
    ? artifacts.find(artifact => artifact.kind === "studio" && artifact.itemID === interaction.id) : undefined;
  const embeddedInteraction = interaction && wide && interactionArtifact;
  const floatingInteraction = interaction && !embeddedInteraction;
  const browser = useBrowserAutomationActivity(sessionID);
  const computer = useComputerPreview(sessionID);
  const hasCards = !!(artifacts.length || children.length || scheduledTasks.length || assistantTask);
  // Narrow conversations use the header workspace preview; standalone PiPs keep
  // their existing lifecycle without reserving an activity rail.
  const showCards = hasCards && wide;
  if (!showCards && !computer.previews.length && !floatingInteraction) return null;
  return <aside data-activity-surface=""
    className={showCards
      ? "pointer-events-none absolute right-2 top-0 bottom-[var(--pudding-composer-overlay-height)] z-10 flex min-h-0 w-[var(--pudding-activity-rail-wide-width)] flex-col gap-3 overflow-hidden px-2 py-4"
      : "pointer-events-none absolute top-0 right-2 bottom-[var(--pudding-composer-overlay-height)] z-20 flex min-h-0 w-[min(16rem,100%)] flex-col items-end gap-3 overflow-hidden py-4 pr-2"}>
    <div className="contents" data-activity-cards={transition ?? ""} inert={transition === "exiting"}>
      {showCards && <ConversationActivityCard sessionID={sessionID} token={token} artifacts={artifacts}
        assistantTask={assistantTask}
        children={children} scheduledTasks={scheduledTasks}
        browserPreview={browser ? { content: <BrowserAutomationPip embedded sessionID={sessionID} />, resourceID: browser.tabID } : undefined}
        widgetPreview={embeddedInteraction
          ? { content: <WidgetInteractionPip activity={interaction} token={token} embedded />, resourceID: interactionArtifact.resourceID }
          : widgetPreview ? { content: <WidgetPreviewPip sessionID={sessionID} />, resourceID: widgetPreview.mountID } : undefined} />}
    </div>
    {floatingInteraction && <WidgetInteractionPip activity={interaction} token={token} />}
    {!!computer.previews.length && <ComputerUsePip previews={computer.previews} completed={computer.completed} />}
  </aside>;
}
