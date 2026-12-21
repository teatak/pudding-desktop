import type { ScheduledTaskView } from "@/api/client";
import type { ChildSession } from "@/contracts/api";
import { useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { BrowserAutomationPip, useBrowserAutomationActivity } from "@/browser/BrowserRuntimeProvider";
import { useComputerPreview } from "@/hooks/useComputerPreview";
import { WidgetInteractionPip, useWidgetInteractionPreview } from "@/studio/WidgetInteractionPip";
import { WidgetPreviewPip, useWidgetSourcePreview } from "@/studio/WidgetPreviewPip";
import { ComputerUsePip } from "./ComputerUsePip";
import { ConversationActivityCard } from "./ConversationActivityCard";
import type { ConversationOutput } from "./conversationOutputs";
import { ImageLightbox, type ImageLightboxItem } from "./ImageLightbox";
import { WorkspaceActivityPreview } from "./WorkspaceActivityPreview";
import type { WorkspaceArtifact } from "./workspace/types";

export type ConversationActivityPresentation = "toolbar" | "wide";

// Mount only for a presented conversation. Hidden floating/child panes must
// not register native preview viewports or competing computer subscriptions.
export function ConversationActivity({ sessionID, token, artifacts, hasCards, presentation, live, ...content }: {
  sessionID: string; token: string; artifacts: WorkspaceArtifact[];
  children: ChildSession[]; scheduledTasks: ScheduledTaskView[]; presentation: ConversationActivityPresentation;
  assistantTask?: ReactNode;
  outputs: ConversationOutput[];
  hasCards: boolean;
  live?: { previewHost: HTMLDivElement | null };
}) {
  const wide = presentation === "wide";
  const widgetPreview = useWidgetSourcePreview(sessionID);
  const interaction = useWidgetInteractionPreview(sessionID);
  const interactionArtifact = interaction?.ownerSessionID === sessionID
    ? artifacts.find(artifact => artifact.kind === "studio" && artifact.itemID === interaction.id) : undefined;
  const embeddedInteraction = interaction && wide && interactionArtifact;
  const floatingInteraction = interaction && !embeddedInteraction;
  const browser = useBrowserAutomationActivity(sessionID);
  // The toolbar portal closes on pointer leave. The image viewer must outlive it.
  const [image, setImage] = useState<ImageLightboxItem>();
  const cardProps = { sessionID, token, artifacts, ...content, onPreviewImage: setImage };
  const showCards = hasCards && wide;
  const computer = useComputerPreview(sessionID, wide);
  const previews = wide && (browser || computer.previews.length > 0) && <>
    {browser && <BrowserAutomationPip sessionID={sessionID} />}
    {!!computer.previews.length && <ComputerUsePip previews={computer.previews} completed={computer.completed} />}
  </>;
  // Keep one subscription for this session. A hidden chat viewport would still
  // anchor Electron's browser surface above the call at the old chat position.
  if (live) return live.previewHost ? createPortal(previews, live.previewHost) : null;
  return <>
    <WorkspaceActivityPreview sessionID={sessionID} enabled={hasCards && !wide}>
      <ConversationActivityCard {...cardProps} preview />
    </WorkspaceActivityPreview>
    {image && <ImageLightbox images={[image]} openIndex={0} onOpenIndexChange={index => { if (index === null) setImage(undefined); }} />}
    {(showCards || previews || floatingInteraction) && <aside data-activity-surface=""
      className={showCards
        ? "pointer-events-none absolute right-2 top-0 bottom-[var(--pudding-composer-overlay-height)] z-10 flex min-h-0 w-[var(--pudding-activity-rail-wide-width)] flex-col gap-3 overflow-hidden px-2 py-4"
        : "pointer-events-none absolute top-0 right-2 bottom-[var(--pudding-composer-overlay-height)] z-20 flex min-h-0 w-[min(var(--pudding-activity-rail-wide-width),100%)] flex-col items-end gap-3 overflow-hidden px-2 py-4"}>
      <div className="contents" data-activity-cards="">
        {showCards && <ConversationActivityCard {...cardProps}
          widgetPreview={embeddedInteraction
            ? { content: <WidgetInteractionPip activity={interaction} token={token} embedded />, resourceID: interactionArtifact.resourceID }
            : widgetPreview ? { content: <WidgetPreviewPip sessionID={sessionID} />, resourceID: widgetPreview.mountID } : undefined} />}
      </div>
      {previews}
      {floatingInteraction && <WidgetInteractionPip activity={interaction} token={token} />}
    </aside>}
  </>;
}
