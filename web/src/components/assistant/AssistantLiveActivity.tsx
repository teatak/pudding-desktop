import { Link } from "@tanstack/react-router";
import { ChevronRight, ChevronUp, Clock3, Images, MessageCircle, ShieldCheck } from "lucide-react";
import { memo, useMemo, useState } from "react";
import type { LiveActivity, LiveState } from "@/api/assistantLive";
import { ImageLightbox } from "@/components/ImageLightbox";
import { Spinner } from "@/components/Spinner";
import { Button } from "@/components/ui/button";
import type { Attachment } from "@/contracts/api";
import { useI18n } from "@/i18n";
import { attachmentResourceURL } from "@/lib/attachmentURL";
import { cn } from "@/lib/utils";
import { useAssistantLive } from "@/state/assistantLiveStore";

const CapturePreview = memo(function CapturePreview({ token, captures, small }: {
  token: string; captures: Attachment[]; small: boolean;
}) {
  const { t } = useI18n();
  const [openIndex, setOpenIndex] = useState<number | null>(null);
  const images = useMemo(() => captures.map(item => ({
    id: item.id, name: item.name, size: item.size, url: attachmentResourceURL(item, token),
  })), [captures, token]);
  const latest = images[images.length - 1];
  return <>
    <button type="button" aria-label={t("imageLightbox.title")} onClick={() => setOpenIndex(images.length - 1)}
      className={cn("relative shrink-0 cursor-zoom-in overflow-hidden bg-muted shadow-sm ring-1 ring-border hover:ring-foreground/30",
        small ? "size-12 rounded-lg" : "h-full max-w-full rounded-xl")}>
      <img src={latest.url} alt={latest.name} className={small ? "size-full object-cover" : "h-full max-w-full object-contain"} />
      {images.length > 1 && <span className="absolute right-1 bottom-1 flex items-center gap-1 rounded-full bg-black/65 px-1.5 py-0.5 text-xs text-white">
        {!small && <Images className="size-3" />}{images.length}
      </span>}
    </button>
    <ImageLightbox images={images} openIndex={openIndex} onOpenIndexChange={setOpenIndex} />
  </>;
});

const statuses = {
  approval_required: { label: "collaboration.pendingApproval", icon: ShieldCheck, priority: 0 },
  input_required: { label: "collaboration.pendingInput", icon: MessageCircle, priority: 0 },
  running: { label: "collaboration.running", icon: Spinner, priority: 1 },
  queued: { label: "collaboration.queued", icon: Clock3, priority: 2 },
};

function ActivityList({ activities, sessionID }: { activities: LiveActivity[]; sessionID: string }) {
  const { t } = useI18n();
  const [expanded, setExpanded] = useState(false);
  const sorted = [...activities].sort((a, b) => statuses[a.status].priority - statuses[b.status].priority);
  const collapse = () => useAssistantLive.setState({ compact: true });
  return <div className="flex max-h-full min-w-0 flex-1 items-center gap-1">
    <ul aria-live="polite" className="min-w-0 flex-1 space-y-1 self-stretch overflow-y-auto overscroll-contain">
      {(expanded ? sorted : sorted.slice(0, 1)).map(task => {
        const { label, icon: Icon, priority } = statuses[task.status];
        const waiting = priority === 0;
        const className = cn("flex w-full items-center gap-2 rounded-xl border px-3 text-sm hover:bg-interactive-hover",
          expanded && sorted.length > 1 ? "h-10" : "h-12",
          waiting ? "border-warning/30 bg-warning/5" : "bg-muted/40");
        const body = <>
          <Icon className={cn("size-4 shrink-0", waiting ? "text-warning" : "text-muted-foreground")} />
          <span className="min-w-0 flex-1 truncate text-left" title={task.title}>{task.title}</span>
          <span className={cn("shrink-0 text-xs", waiting ? "text-warning" : "text-muted-foreground")}>{t(label)}</span>
          <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />
        </>;
        return <li key={task.id} data-assistant-task={task.id} data-task-status={task.status}>
          {task.sessionID === sessionID
            ? <button type="button" onClick={collapse} className={className}>{body}</button>
            : <Link to="/" search={{ session: task.sessionID }} onClick={collapse} className={className}>{body}</Link>}
        </li>;
      })}
    </ul>
    {sorted.length > 1 && <Button variant="ghost" size="xs" className="pudding-round-action" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}
      aria-label={expanded ? t("session.showLess") : t("session.showMore").replace("{count}", String(sorted.length - 1))}>
      {expanded ? <ChevronUp /> : `+${sorted.length - 1}`}
    </Button>}
  </div>;
}

export function AssistantLiveActivity({ token, sessionID, state }: { token: string; sessionID: string; state: LiveState }) {
  const { t } = useI18n();
  const { activities, captures, receipt } = state;
  const busy = !!activities?.length;
  // Reserve the same space while quiet so the avatar and captions never jump.
  return <div className="flex h-[clamp(76px,calc(100vh-36rem),9rem)] w-full max-w-md flex-col items-center justify-center gap-1">
    {(busy || !!captures?.length) && <div className="flex min-h-0 w-full flex-1 items-center justify-center gap-3 p-1">
      {!!captures?.length && <CapturePreview token={token} captures={captures} small={busy} />}
      {busy && <ActivityList activities={activities} sessionID={sessionID} />}
    </div>}
    {receipt && (!busy || receipt === "failed") && <p className="text-xs text-muted-foreground">{t(`live.receipt.${receipt}`)}</p>}
  </div>;
}
