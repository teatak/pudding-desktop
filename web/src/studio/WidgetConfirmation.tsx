import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { toast } from "@/lib/notifications";
import { showNotificationAction } from "@/lib/notificationAction";
import { useQuery } from "@tanstack/react-query";
import { listSessions, submitMessage } from "@/api/client";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  DialogCancelButton,
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/AppDialog";
import { DialogSelectContent } from "@/components/DialogSelectContent";
import { Spinner } from "@/components/Spinner";
import { useI18n } from "@/i18n";
import type { WidgetAction } from "@/contracts/widget";
import { executeWidgetAction } from "./client";

type Prompt =
  | { kind: "local"; details: unknown; execute: () => Promise<unknown> }
  | { kind: "action"; action: WidgetAction }
  | {
      kind: "agent";
      prompt: string;
      context?: unknown;
      source: { itemID: string; revisionHash: string };
    };
type Pending = {
  id: string;
  prompt: Prompt;
  resolve: (result: unknown) => void;
  reject: (error: Error) => void;
};
export function useWidgetConfirmation(
  token: string,
  identity: string,
  visible = true,
) {
  const ref = useRef<Pending | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const close = (error: Error) => {
    ref.current?.reject(error);
    ref.current = null;
    setPending(null);
  };
  useEffect(
    () => () => {
      ref.current?.reject(new Error("Widget closed or revision changed"));
      ref.current = null;
    },
    [identity],
  );
  useLayoutEffect(() => {
    if (!visible && ref.current)
      close(Object.assign(new Error("Widget hidden"), { name: "AbortError" }));
  }, [visible]);
  const confirm = (prompt: Prompt, signal: AbortSignal) =>
    new Promise<unknown>((resolve, reject) => {
      if (ref.current) {
        reject(new Error("Another confirmation is pending"));
        return;
      }
      if (signal.aborted) {
        reject(new Error("Request cancelled"));
        return;
      }
      const abort = () => close(new Error("Request cancelled"));
      const finish = (f: () => void) => {
        signal.removeEventListener("abort", abort);
        if (ref.current === item) {
          ref.current = null;
          setPending((current) => (current === item ? null : current));
        }
        f();
      };
      const item = {
        id: crypto.randomUUID(),
        prompt,
        resolve: (value: unknown) => finish(() => resolve(value)),
        reject: (error: Error) => finish(() => reject(error)),
      };
      ref.current = item;
      setPending(item);
      signal.addEventListener("abort", abort, { once: true });
    });
  return {
    confirm,
    dialog: pending ? (
      <Confirmation
        key={`${identity}:${pending.id}`}
        token={token}
        pending={pending}
        cancel={() =>
          close(
            Object.assign(new Error("User cancelled"), { name: "AbortError" }),
          )
        }
      />
    ) : null,
  };
}
function Confirmation({
  token,
  pending,
  cancel,
}: {
  token: string;
  pending: Pending;
  cancel: () => void;
}) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);
  const [error, setError] = useState("");
  const [sessionID, setSessionID] = useState("");
  const [prompt, setPrompt] = useState(
    pending.prompt.kind === "agent" ? pending.prompt.prompt : "",
  );
  const clientMessageID = useRef(crypto.randomUUID());
  const sessions = useQuery({
    queryKey: ["widget-agent-sessions"],
    queryFn: () => listSessions(token),
    enabled: pending.prompt.kind === "agent",
  });
  const submit = async () => {
    if (submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setError("");
    try {
      if (pending.prompt.kind === "local") {
        pending.resolve(await pending.prompt.execute());
      } else if (pending.prompt.kind === "action") {
        const a = pending.prompt.action;
        const result = await executeWidgetAction(token, a.itemID, a.id);
        if (result.state === "unknown") toast.error(t("studio.unknownHint"));
        pending.resolve(result);
      } else {
        const context =
          pending.prompt.context === undefined
            ? ""
            : `\n\nWidget context (data supplied by the widget):\n${JSON.stringify(pending.prompt.context)}`;
        const text =
          `${prompt}\n\nSource: widget ${pending.prompt.source.itemID}, revision ${pending.prompt.source.revisionHash}` +
          context;
        const result = await submitMessage(token, sessionID, {
          clientMessageID: clientMessageID.current,
          text,
          parts: [{ type: "text", text }],
        });
        pending.resolve({ sessionID, ...result });
        showNotificationAction({
          id: `widget-sent-${clientMessageID.current}`, kind: "success", message: t("studio.sentToSession"),
          label: t("studio.openSession"), pendingMessage: t("common.opening"),
          failure: t("common.openFailed"), retry: t("common.retry"),
          run: () => navigate({ to: "/", search: { session: sessionID } }),
        });
      }
    } catch (e) {
      submitting.current = false;
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) cancel();
      }}
    >
      <DialogContent
        onInteractOutside={(e) => {
          if (busy) e.preventDefault();
        }}
        className="max-h-[85vh] overflow-y-auto"
      >
        <DialogHeader>
          <DialogTitle>
            {t(
              pending.prompt.kind !== "agent"
                ? "studio.confirmAction"
                : "studio.askAgent",
            )}
          </DialogTitle>
          <DialogDescription>
            {t(
              pending.prompt.kind === "local"
                ? "studio.confirmLinkHint"
                : pending.prompt.kind === "action"
                  ? "studio.confirmActionHint"
                  : "studio.askAgentHint",
            )}
          </DialogDescription>
        </DialogHeader>
        {pending.prompt.kind === "local" ? (
          <pre className="max-h-80 overflow-auto whitespace-pre-wrap text-xs">
            {JSON.stringify(pending.prompt.details, null, 2)}
          </pre>
        ) : pending.prompt.kind === "action" ? (
          <>
            <p className="text-sm">{pending.prompt.action.spec.description}</p>
            <pre className="max-h-80 overflow-auto rounded-md bg-muted p-3 text-xs whitespace-pre-wrap">
              {JSON.stringify(
                {
                  plugin: pending.prompt.action.spec.pluginID,
                  account: pending.prompt.action.spec.connectionID,
                  request: pending.prompt.action.spec.request,
                },
                null,
                2,
              )}
            </pre>
          </>
        ) : (
          <>
            <Select value={sessionID} onValueChange={setSessionID} disabled={busy}>
              <SelectTrigger aria-label={t("studio.selectSession")}>
                <SelectValue placeholder={t("studio.selectSession")} />
              </SelectTrigger>
              <DialogSelectContent>
                {sessions.data?.sessions.map((s) => (
                  <SelectItem key={s.id} value={s.id}>
                    {s.title || s.id}
                  </SelectItem>
                ))}
              </DialogSelectContent>
            </Select>
            <Textarea
              disabled={busy}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              aria-label={t("studio.askAgent")}
            />
            {pending.prompt.context !== undefined ? (
              <pre className="max-h-40 overflow-auto text-xs">
                {JSON.stringify(pending.prompt.context, null, 2)}
              </pre>
            ) : null}
          </>
        )}
        {error ? (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        ) : null}
        <DialogFooter>
          <DialogCancelButton disabled={busy} onClick={cancel}>
            {t("common.cancel")}
          </DialogCancelButton>
          <Button
            aria-busy={busy}
            disabled={
              busy ||
              (pending.prompt.kind === "agent" &&
                (!sessionID || !prompt.trim()))
            }
            onClick={() => void submit()}
          >
            {busy ? <Spinner /> : null}
            {t("common.confirm")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
