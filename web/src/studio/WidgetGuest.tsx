import { widgetMCPCandidate } from "@/mcp/widgetMCPProfile";
import { authorizeWidgetPage, openWidgetPage, writeWidgetPage } from "./widgetPageClient";
import {
  widgetNotification,
  widgetSessionCandidates,
  widgetInteractionConnect,
  widgetRequestKey,
  type WidgetRun,
} from "@/contracts/widget";
import {
  changeWidgetRun,
  notifyWidgetRun,
  publicWidgetRun,
  setWidgetRequests,
  createWidgetRun,
  setWidgetParticipants,
} from "./widgetRunClient";
import { createElement, useLayoutEffect, useRef, useState } from "react";
import { desktopBridge, openExternalURL } from "@/lib/desktopBridge";
import { useModelDisplayNameStore } from "@/state/modelDisplayNameStore";
import { toast } from "@/lib/notifications";
import { isClipboardWriteRefusal, widgetActionFailure } from "./widgetError";
import { WidgetErrorPanel } from "./WidgetErrorPanel";
import { useI18n } from "@/i18n";
import { useRouter } from "@tanstack/react-router";
import type { WidgetRequest } from "./WidgetFrame";
import { widgetBridgeRequest } from "@/contracts/widget";
import { APIError } from "@/api/client";
import { z } from "zod";
import {
  notifyWidgetInspectorReady,
  registerWidgetInspector,
  type RuntimeInspection,
} from "./runtime";
import {
  bindWidgetTarget,
  registerWidgetTarget,
  WidgetInteractionError,
  type WidgetActor,
  type WidgetInteraction,
} from "./interactionRuntime";
import policy from "@/contracts/widget.json";
import { widgetRequestRejection, widgetQueuedRunRejection } from "./widgetRequestPolicy";
import { createWidgetRequestQueue, WidgetRequestError } from "./widgetRequestQueue";
import { WidgetReadinessError } from "./widgetReadiness";
import { closeWidgetInteractionPreview, withWidgetInteractionPreview } from "./previewRuntime";
import { recoverWidgetActivity, recoveredPlayersConnected } from "./widgetRunRecovery";

type WidgetWebview = HTMLElement & {
  send: (channel: string, payload: unknown) => void;
  getWebContentsId: () => number;
  reload: () => void;
};

function webviewNotReady(error: unknown) {
  return (
    error instanceof Error &&
    error.message.includes(
      "The WebView must be attached to the DOM and the dom-ready event emitted",
    )
  );
}

// The port is bound to this mounted revision by closure; identities in page messages are never accepted.
export function WidgetGuest({
  token,
  html,
  identity,
  title,
  visible = true,
  allowInteraction = true,
  sessionID,
  onRequest,
  onError,
  onInteraction,
}: {
  onInteraction?: () => void;
  token: string;
  html: string;
  identity: string;
  title: string;
  visible?: boolean;
  allowInteraction?: boolean;
  sessionID: string;
  onRequest: (request: WidgetRequest) => Promise<unknown>;
  onError?: (error: string) => void;
}) {
  const router = useRouter();
  const { locale, t } = useI18n();
  const translate = useRef(t);
  translate.current = t;
  const currentLocale = useRef(locale);
  currentLocale.current = locale;
  const sendLocale = useRef<() => void>(() => {});
  useLayoutEffect(() => { sendLocale.current(); }, [locale]);
  const runRef = useRef<WidgetRun | null>(null);
  const dismissedActions = useRef(new Set<string>());
  const [actionFailure, setActionFailure] = useState<ReturnType<typeof widgetActionFailure>>(null);
  const frame = useRef<WidgetWebview>(null);
  const compiledHTML = useRef(html);
  compiledHTML.current = html;
  const interactionHandler = useRef(onInteraction);
  interactionHandler.current = onInteraction;
  const handler = useRef(onRequest);
  handler.current = onRequest;
  const errorHandler = useRef(onError);
  errorHandler.current = onError;
  const interactive = useRef(allowInteraction);
  interactive.current = allowInteraction;
  const syncTarget = useRef<() => void>(() => {});
  useLayoutEffect(() => { syncTarget.current(); notifyWidgetInspectorReady(); }, [allowInteraction]);
  const targetTitle = useRef(title);
  targetTitle.current = title;
  const cancelInteraction = useRef<() => void>(() => {});
  const isVisible = useRef(visible);
  isVisible.current = visible;
  const abortInflight = useRef<() => void>(() => {});
  const sendVisibility = useRef<(visible: boolean) => void>(() => {});
  useLayoutEffect(() => {
    sendVisibility.current(visible);
    if (!visible && !runRef.current) {
      abortInflight.current();
      cancelInteraction.current();
    }
    notifyWidgetInspectorReady();
  }, [visible]);
  useLayoutEffect(() => {
    const node = frame.current;
    if (!node) return;
    let connected = false;
    let lifecycleError: string | undefined;
    const permissions = desktopBridge()?.widgetPermissions;
    let permissionGuestID: number | undefined;
    let permissionInteractive: boolean | undefined;
    let pageID = "";
    let connectionGeneration = 0;
    let runConnectionLost = false;
    let resumeAfterReconnect = false;
    let resumeGuestPending = false;
    let executingActor: WidgetActor | undefined;
    let executingSessionID: string | undefined;
    let targetID = crypto.randomUUID();
    let unregisterTarget = () => {};
    const controls = new Map<
      string,
      { resolve: (data: unknown) => void; reject: (error: Error) => void }
    >();
    const clearControls = () => {
      if (connected && node.isConnected) {
        try {
          node.send("pudding:widget:message", { type: "cancelInput" });
        } catch {
          /* disconnected */
        }
      }
      for (const [id, pending] of controls) {
        if (connected && node.isConnected) {
          try {
            node.send("pudding:widget:message", {
              type: "cancelInteraction",
              id,
            });
          } catch {
            /* guest already detached */
          }
        }
        pending.reject(
          new Error(
            "Widget interaction interrupted; outcome unknown, observe before retrying",
          ),
        );
      }
      controls.clear();
    };
    cancelInteraction.current = () => {
      if (controls.size) {
        lifecycleError = "Widget interaction interrupted; reload before further interaction";
        unregisterTarget();
        clearControls();
        notifyWidgetInspectorReady();
      }
    };

    let queueNotifications = false;
    let unsubscribeModelNames: (() => void) | undefined;
    const disconnect = () => {
      unsubscribeModelNames?.();
      unsubscribeModelNames = undefined;
      if (permissionGuestID !== undefined) {
        void permissions?.unregister(permissionGuestID).catch(error => errorHandler.current?.(String(error)));
        permissionGuestID = undefined;
        permissionInteractive = undefined;
      }
      connectionGeneration++;
      queueNotifications = false;
      abortInflight.current();
      const previous = runRef.current;
      runRef.current = null;
      dismissedActions.current.clear();
      setActionFailure(null);
      runConnectionLost = false;
      resumeAfterReconnect = false;
      resumeGuestPending = false;
      pageID = "";
      node.dataset.widgetRun = "";
      if (previous)
        void changeWidgetRun(token, previous.id, "pause").catch(() => {});
      unregisterTarget();
      clearControls();
      const wasConnected = connected;
      connected = false;
      delete node.dataset.widgetReady;
      if (wasConnected) notifyWidgetInspectorReady();
    };
    const send = (payload: unknown) => {
      if (!connected) return false;
      if (!node.isConnected) {
        disconnect();
        return false;
      }
      try {
        node.send("pudding:widget:message", payload);
        return true;
      } catch (error) {
        if (!webviewNotReady(error)) throw error;
        disconnect();
        return false;
      }
    };
    const notifyCandidatesChanged = () => {
      send({ type: "interactionCandidatesChanged" });
    };
    const unsubscribeClients = desktopBridge()?.widgetMCP?.onClientsChanged(notifyCandidatesChanged);
    sendLocale.current = () => send({ type: "locale", locale: currentLocale.current });
    sendVisibility.current = (next) => {
      if (permissionGuestID !== undefined)
        void permissions?.visibility(permissionGuestID, next).catch(error => errorHandler.current?.(String(error)));
      if (connected) send({ type: "visibility", visible: next });
    };
    const control = (operation: Record<string, unknown>) =>
      new Promise<unknown>((resolve, reject) => {
        const id = crypto.randomUUID();
        controls.set(id, { resolve, reject });
        if (!send({ ...operation, type: "interaction", id })) {
          controls.delete(id);
          reject(new Error("Widget runtime is not connected"));
        }
      });
    const execute = async (
      operation: WidgetInteraction,
      actorSessionID: string,
      actor?: WidgetActor,
    ) => {
      const bridge = window.puddingElectronWidget;
      if (!bridge)
        throw new Error("Widget page operations require the desktop bridge");
      const run = async () => {
        if (operation.action === "invoke")
          return control({ ...operation, sessionID: actorSessionID, actor });
        if (operation.action === "observe") {
          const description = z
            .object({
              stateVersion: z.number().int().nonnegative(),
              instructions: z.string().max(12000).default(""),
              interfaces: z
                .array(
                  z.object({
                    name: z.string().max(64),
                    description: z.string().max(2000),
                    inputSchema: z.record(z.string(), z.unknown()),
                  }),
                )
                .max(64),
            })
            .parse(await control({ action: "describe" }));
          const include = operation.include;
          const page = include.includes("text") || include.includes("controls")
            ? await bridge.operate(node.getWebContentsId(), operation)
            : undefined;
          const screenshot = include.includes("screenshot")
            ? await bridge.capture(node.getWebContentsId())
            : undefined;
          return {
            stateVersion: description.stateVersion,
            instructions: description.instructions,
            ...(include.includes("interfaces") ? { interfaces: description.interfaces } : {}),
            ...(page !== undefined ? { page } : {}),
            ...(screenshot !== undefined ? { screenshot } : {}),
            ...(actor ? { actor } : {}),
          };
        }
        await control({
          action: "beginInput",
          sessionID: actorSessionID,
          actor,
        });
        try {
          return await bridge.operate(node.getWebContentsId(), operation);
        } finally {
          await control({ action: "endInput" });
        }
      };
      const [itemID, revisionHash, binding] = identity.split(":");
      // Presentation may follow the visible primary conversation, but execution
      // and trusted actor identity always retain the actual calling session.
      const primarySessionID = router.state.location.search.session;
      const previewSessionID = primarySessionID && (
        primarySessionID === actorSessionID || primarySessionID === sessionID ||
        runRef.current?.participants.some(p => p.sessionID === primarySessionID)
      ) ? primarySessionID : actorSessionID;
      return withWidgetInteractionPreview({
        sessionID: previewSessionID, ownerSessionID: sessionID, id: itemID,
        revisionHash, bindingVersion: Number(binding), targetID, title: targetTitle.current,
      }, async () => {
        let timer: ReturnType<typeof setTimeout> | undefined;
        node.style.pointerEvents = "none";
        executingActor = actor;
        executingSessionID = actorSessionID;
        try {
          return await Promise.race([
            run(),
            new Promise<never>((_, reject) => {
              timer = setTimeout(() => {
                lifecycleError = "Widget interaction timed out; outcome unknown. Reload before further interaction";
                unregisterTarget();
                clearControls();
                notifyWidgetInspectorReady();
                reject(
                  new Error(
                    "Widget interaction timed out; outcome unknown. Reload before further interaction",
                  ),
                );
              }, 10000);
            }),
          ]);
        } catch (error) {
          if (error instanceof Error && error.message.includes("timed out")) {
            lifecycleError = error.message;
            unregisterTarget();
            notifyWidgetInspectorReady();
          }
          throw error;
        } finally {
          clearTimeout(timer);
          node.style.pointerEvents = "";
          executingActor = undefined;
          executingSessionID = undefined;
        }
      });
    };
    const requestQueue = createWidgetRequestQueue(policy.maxConcurrentRequests);
    abortInflight.current = () => requestQueue.cancelAll();
    let disposed = false;
    // Serialize run round trips, including heartbeats: an older snapshot must
    // never replace the receipt/request state returned by a newer mutation.
    let runTail: Promise<unknown> = Promise.resolve();
    const withRun = <T,>(task: (run: WidgetRun) => Promise<T>): Promise<T> => {
      const expectedRunID = runRef.current?.id;
      const result = runTail.then(async () => {
        const run = runRef.current;
        if (disposed || !run || run.id !== expectedRunID)
          throw new Error("Widget run ended");
        if (runConnectionLost) throw new Error(translate.current("studio.widgetError.connectionPending"));
        return task(run);
      });
      runTail = result.catch(() => {});
      return result;
    };
    const updateRun = (run: WidgetRun | null) => {
      if (runRef.current?.id !== run?.id) dismissedActions.current.clear();
      runRef.current = run;
      setActionFailure(widgetActionFailure(run, translate.current("studio.untitled"), dismissedActions.current));
      node.dataset.widgetRun = run?.id || "";
      bindWidgetTarget(targetID, run?.id);
      send({ type: "runContext", run: run ? publicWidgetRun(run) : null });
    };
    const finishResume = async (next: WidgetRun) => {
      resumeAfterReconnect = false;
      resumeGuestPending = false;
      try { await control({ action: "resume" }); }
      catch (error) {
        if (runRef.current?.id === next.id) await withRun(async run => updateRun(await changeWidgetRun(token, run.id, "pause")));
        throw error;
      }
    };
    const controlRun = async (action: "pause" | "resume" | "stop", automatic = false) => {
      const next = await withRun(async (run) => {
        if (automatic) {
          const clients = await desktopBridge()?.widgetMCP?.clients() ?? [];
          if (disposed || runRef.current?.id !== run.id || !resumeAfterReconnect ||
              run.status !== "paused" || !["restored", "connection_lost"].includes(run.reason || "") ||
              !recoveredPlayersConnected(run, clients)) return null;
          // If the response is lost, the next heartbeat confirms the status
          // before delivering onResume. Never repeat an uncertain guest action.
          resumeGuestPending = true;
        } else {
          resumeAfterReconnect = false;
          resumeGuestPending = false;
        }
        const next = await changeWidgetRun(token, run.id, action, automatic ? AbortSignal.timeout(10_000) : undefined);
        if (runRef.current?.id !== run.id) throw new Error("Widget run ended");
        if (action !== "resume") clearControls();
        updateRun(action === "stop" ? null : next);
        return next;
      });
      // The author may call notify/setRequests; never hold their round-trip queue.
      if (action === "resume" && next) await finishResume(next);
    };
    let checking = false;
    const heartbeat = setInterval(() => {
      const previous = runRef.current;
      if (!previous || checking) return;
      const generation = connectionGeneration;
      checking = true;
      const currentPage = () => !disposed && generation === connectionGeneration && runRef.current?.id === previous.id;
      const result = runTail.then(async () => {
        if (!currentPage()) return;
        const [itemID, revisionHash] = identity.split(":");
        const read = () => changeWidgetRun(token, previous.id, "heartbeat", AbortSignal.timeout(10_000));
        const next = runConnectionLost ? await recoverWidgetActivity({
          read,
          unavailable: (error) => error instanceof APIError && error.status === 400 &&
            error.message === "widget run unavailable or invalid request",
          reopen: async () => {
            // An expired lease may be restored; never reclaim a page that
            // another runtime has replaced. The guest and its state stay put.
            await authorizeWidgetPage(token, itemID, revisionHash, targetID);
            if (!currentPage()) return null;
            const restored = await openWidgetPage(token, itemID, sessionID, revisionHash, targetID);
            return restored.run;
          },
        }) : await read();
        if (currentPage()) {
          runConnectionLost = false;
          if (next.status !== "paused" || next.reason !== "restored") {
            if (!resumeGuestPending || next.status !== "running") {
              resumeAfterReconnect = false;
              resumeGuestPending = false;
            }
          }
          // Keep the widget's existing reconnecting state while its original
          // external players are offline. Human and session players need no MCP.
          updateRun(resumeAfterReconnect && next.status === "paused" && next.reason === "restored"
            ? { ...next, reason: "connection_lost" } : next);
          return next;
        }
      });
      runTail = result.catch(() => {});
      void result.then(async next => {
        if (!next || disposed || generation !== connectionGeneration || runRef.current?.id !== next.id) return;
        if (resumeAfterReconnect && next.status === "paused" && next.reason === "restored") {
          await controlRun("resume", true);
        } else if (resumeGuestPending && next.status === "running") {
          await finishResume(next);
        }
      }, error => {
        if (!currentPage()) return;
        if (!runConnectionLost) {
          resumeAfterReconnect ||= previous.status === "running";
          runConnectionLost = true;
          clearControls();
          // Block actions during the outage without discarding display data.
          updateRun({ ...previous, status: "paused", reason: "connection_lost" });
        }
        // Transient transport failures retry on the next heartbeat. Revoked
        // access and invalid pages still use the ordinary runtime error path.
        if (error instanceof APIError && error.status >= 400 && error.status < 500 &&
            ![408, 429].includes(error.status) && error.message !== "widget run unavailable or invalid request") {
          errorHandler.current?.(String(error));
        }
      }).catch(error => {
        // A failed resume request can be checked again without waking a model
        // twice. Guest onResume failures remain visible and stop auto-resuming.
        const retryable = error instanceof TypeError ||
          (error instanceof DOMException && ["AbortError", "TimeoutError"].includes(error.name)) ||
          (error instanceof APIError && (error.status >= 500 || [408, 429].includes(error.status)));
        if (!(resumeGuestPending && retryable) && !disposed && generation === connectionGeneration) {
          resumeAfterReconnect = false;
          resumeGuestPending = false;
          errorHandler.current?.(String(error));
        }
      }).finally(() => { checking = false; });
    }, 2500);
    const request = async (
      message: {
        method: WidgetRequest["method"];
        params: Record<string, unknown>;
        operationID?: string;
      },
      signal: AbortSignal,
      context: { actor?: WidgetActor; sessionID?: string },
    ) => {
      if (message.method === "stateWrite") {
        if (!pageID) throw new Error("Widget page is read-only");
        return writeWidgetPage(token, pageID, targetID, message.params, signal);
      }
      if (
        message.method === "interactionNotify" ||
        message.method === "interactionRequests"
      ) {
        const actor = context.actor?.participantID;
        return withRun(async (run) => {
          const next =
            message.method === "interactionNotify"
              ? await (async () => {
                  const params = z
                    .object({
                      notification: widgetNotification,
                      stateVersion: z.number().int().nonnegative(),
                    })
                    .strict()
                    .parse(message.params);
                  return notifyWidgetRun(
                    token,
                    run.id,
                    params.notification,
                    params.stateVersion,
                    actor,
                  );
                })()
              : await setWidgetRequests(
                  token,
                  run.id,
                  z
                    .object({ requests: z.array(widgetRequestKey).max(64) })
                    .strict()
                    .parse(message.params).requests,
                );
          if (disposed || runRef.current?.id !== run.id)
            throw new Error("Widget run ended");
          updateRun(next);
          return publicWidgetRun(next);
        });
      }
      if (message.method === "interactionControl") {
        const { action } = z
          .object({ action: z.enum(["pause", "resume", "stop"]) })
          .strict()
          .parse(message.params);
        await controlRun(action);
        return runRef.current ? publicWidgetRun(runRef.current) : null;
      }
      if (message.method === "interactionCandidates") {
        // An Agent catalog can finish loading after the first player list.
        unsubscribeModelNames ??= useModelDisplayNameStore.subscribe(notifyCandidatesChanged);
        const candidates = widgetSessionCandidates.parse(
          await handler.current({ ...message, signal, targetID }),
        );
        const external = await desktopBridge()?.widgetMCP?.clients() ?? [];
        return {
          ...candidates,
          sessions: [...external.map(widgetMCPCandidate), ...candidates.sessions].map((session) => ({
            ...session,
            participantID: runRef.current?.participants.find((p) => (p.externalID || p.sessionID) === session.id)?.id,
          })),
          connectedSessionIDs: runRef.current
            ? runRef.current.participants.flatMap((p) =>
                p.externalID ? [p.externalID] : p.sessionID ? [p.sessionID] : [],
              )
            : null,
        };
      }
      if (message.method === "interactionRemoveCandidate") {
        const { id } = z.object({ id: z.string().min(1) }).strict().parse(message.params);
        // Agents manage only their own connection through widget_disconnect.
        if (context.sessionID) throw new Error("Only the user can remove candidates; MCP agents can use widget_disconnect to leave");
        const bridge = desktopBridge()?.widgetMCP;
        if (!bridge) throw new Error("External MCP connections require the desktop host");
        await bridge.removeClient(id);
        return null;
      }
      if (message.method === "interactionConnect") {
        if (context.sessionID) throw new Error("Only the user can assign participants and start an activity");
        if (runConnectionLost) throw new Error(translate.current("studio.widgetError.connectionPending"));
        const { sessionIDs } = widgetInteractionConnect.parse(
          await handler.current({ ...message, signal, targetID }),
        );
        const clients = await desktopBridge()?.widgetMCP?.clients() ?? [];
        const participants = [
          {},
          ...sessionIDs.map((id) => {
            if (!id.startsWith("external-")) return { sessionID: id };
            const client = clients.find(client => client.id === id);
            if (!client?.connected) throw new Error("External participant disconnected; refresh the player list");
            return { externalID: client.id, name: client.name };
          }),
        ];
        const [itemID, revisionHash, binding] = identity.split(":");
        const result = runTail.then(async () => {
          if (disposed || signal.aborted || !connected)
            throw new Error("Widget closed");
          const current = runRef.current;
          const run = current
            ? await setWidgetParticipants(token, current.id, participants)
            : await createWidgetRun(token, itemID, {
                targetID,
                revisionHash,
                bindingVersion: Number(binding),
                participants,
              });
          if (disposed || signal.aborted || !connected) {
            void changeWidgetRun(token, run.id, "stop").catch(() => {});
            throw new Error("Widget closed");
          }
          const actor = context.actor;
          if (
            actor &&
            !run.participants.some((p) => p.id === actor.participantID)
          )
            clearControls();
          updateRun(run);
          return publicWidgetRun(run);
        });
        runTail = result.catch(() => {});
        return result;
      }
      return handler.current({ ...message, signal, targetID });
    };
    const requests: RuntimeInspection["requests"] = [];
    const inspections = new Map<string, (value: unknown) => void>();
    const registerTarget = () => {
      unregisterTarget();
      if (!connected || !interactive.current || lifecycleError) return;
      const [itemID, revisionHash, binding] = identity.split(":");
      const registeredTargetID = targetID;
      const removeTarget = registerWidgetTarget(
        { targetID, sessionID, itemID, revisionHash, bindingVersion: Number(binding), title: targetTitle.current },
        () => connected && node.isConnected && (isVisible.current || !!runRef.current) && interactive.current,
        execute,
      );
      unregisterTarget = () => { removeTarget(); closeWidgetInteractionPreview(registeredTargetID); };
      bindWidgetTarget(targetID, runRef.current?.id);
    };
    // A source preview can become the main page without replacing its guest.
    syncTarget.current = () => {
      registerTarget();
      if (permissions && permissionGuestID !== undefined && permissionInteractive !== interactive.current) {
        const generation = connectionGeneration;
        permissionInteractive = interactive.current;
        void permissions.register(permissionGuestID, { itemID: identity.split(":")[0], title: targetTitle.current,
          sessionID, visible: isVisible.current, interactive: permissionInteractive,
        }).catch(error => {
          if (disposed || generation !== connectionGeneration) return;
          lifecycleError = String(error);
          unregisterTarget();
          errorHandler.current?.(lifecycleError);
          notifyWidgetInspectorReady();
        });
      }
    };
    const unregister = registerWidgetInspector(
      identity,
      async () => {
        if (!connected || !frame.current)
          throw new Error("Widget runtime is not connected");
        const id = crypto.randomUUID();
        const data = await new Promise<unknown>((resolve, reject) => {
          const timer = setTimeout(() => {
            inspections.delete(id);
            reject(new Error("Widget inspection timed out"));
          }, 3000);
          inspections.set(id, (value) => {
            clearTimeout(timer);
            resolve(value);
          });
          if (!send({ type: "inspect", id })) {
            clearTimeout(timer);
            inspections.delete(id);
            reject(new Error("Widget runtime is not connected"));
          }
        });
        const inspection = z
          .object({
            text: z.string().max(12000),
            controls: z
              .array(
                z.object({
                  role: z.string().max(100),
                  name: z.string().max(200),
                }),
              )
              .max(100),
            errors: z.array(z.string().max(2000)).max(20),
            layout: z.object({
              viewportWidth: z.number().nonnegative(),
              viewportHeight: z.number().nonnegative(),
              documentWidth: z.number().nonnegative(),
              horizontalOverflow: z.boolean(),
            }),
          })
          .parse(data);
        const snapshot = { ...inspection, requests: [...requests] };
        try {
          if (!window.puddingElectronWidget)
            throw new Error("Widget screenshot unavailable: desktop capture bridge is missing");
          const screenshot = await window.puddingElectronWidget.capture(node.getWebContentsId());
          if (!screenshot.startsWith("data:image/png;base64,"))
            throw new Error("Widget screenshot unavailable: capture did not return a PNG");
          return { ...snapshot, screenshot };
        } catch (error) {
          return { ...snapshot, screenshotError: error instanceof Error ? error.message : String(error) };
        }
      },
      () => isVisible.current,
      () => connected,
      sessionID,
      {
        state: () => ({ targetID, runID: runRef.current?.id, interactive: interactive.current, error: lifecycleError }),
        reload: () => {
          disconnect();
          lifecycleError = undefined;
          errorHandler.current?.("");
          notifyWidgetInspectorReady();
          try { node.reload(); }
          catch (error) {
            lifecycleError = String(error);
            errorHandler.current?.(lifecycleError);
            notifyWidgetInspectorReady();
            throw error;
          }
        },
      },
    );
    const storageChanged = (event: Event) => {
      if (
        (event as CustomEvent<{ itemID: string }>).detail.itemID ===
        identity.split(":")[0]
      )
        send({ type: "storageChanged" });
    };
    window.addEventListener("pudding:widget:storage-changed", storageChanged);
    const retryQueries = (event: Event) => {
      const detail = (event as CustomEvent<{ itemID: string; revisionHash: string; sessionID: string }>).detail;
      if (identity.startsWith(`${detail.itemID}:${detail.revisionHash}:`) && sessionID === detail.sessionID)
        send({ type: "retryQueries" });
    };
    window.addEventListener("pudding:widget:retry-queries", retryQueries);
    // Rebuilding an immutable revision changes its CSP nonce, not its runtime
    // identity. Keep the live port/state; a real load uses the latest build.
    const connect = () => {
      // Injecting the source with document.write emits another dom-ready.
      // The opened page already owns this document; only committed navigation
      // clears pageID and permits a new runtime/target to be opened.
      if (pageID) return;
      disconnect();
      lifecycleError = undefined;
      errorHandler.current?.("");
      const generation = connectionGeneration;
      targetID = crypto.randomUUID();
      const [itemID, revisionHash] = identity.split(":");
      void openWidgetPage(token,itemID,sessionID,revisionHash,targetID).then(async ({page,run}) => {
        if(disposed || generation!==connectionGeneration || !node.isConnected) return;
        if (permissions) {
          permissionGuestID = node.getWebContentsId();
          permissionInteractive = interactive.current;
          await permissions.register(permissionGuestID, { itemID, title: targetTitle.current, sessionID, visible: isVisible.current, interactive: permissionInteractive });
          if (disposed || generation !== connectionGeneration || !node.isConnected) return;
          await permissions.visibility(permissionGuestID, isVisible.current);
        }
        if (disposed || generation !== connectionGeneration || !node.isConnected) return;
        pageID=page.id;
        runRef.current=run;
        node.dataset.widgetRun=run?.id || "";
        // Non-executable JSON precedes the bundle, including author module initialization.
        const bootstrap=JSON.stringify({locale:currentLocale.current,state:{version:page.version,data:page.data},run:run?publicWidgetRun(run):null,capabilities:{binaryFileExport:true,requestQueue:true}}).replace(/</g,"\\u003c");
        node.send("pudding:widget:initialize",compiledHTML.current.replace("<head>",()=>`<head><script type="application/json" id="pudding-page-bootstrap">${bootstrap}</script>`));
      }).catch(error=>{if(!disposed && generation===connectionGeneration) {
        lifecycleError = String(error);
        errorHandler.current?.(lifecycleError);
        notifyWidgetInspectorReady();
      }});
    };
    const receive = (event: Event) => {
      if (disposed) return;
      const messageEvent = event as Event & {
        channel: string;
        args: unknown[];
      };
      if (messageEvent.channel === "pudding:widget:clipboard-error") {
        if (messageEvent.args[0] === "failed") toast.error(translate.current("studio.permissions.copyFailed"));
        return;
      }
      if (messageEvent.channel === "pudding:widget:ready") {
        window.dispatchEvent(
          new CustomEvent("pudding:widget:selection", {
            detail: { identity, sessionID, selection: null },
          }),
        );
        connected = true;
        node.dataset.widgetReady = "true";
        syncTarget.current();
        sendVisibility.current(isVisible.current);
        sendLocale.current();
        notifyWidgetInspectorReady();
        return;
      }
      if (messageEvent.channel === "pudding:widget:interaction") {
        if (isVisible.current && interactive.current) interactionHandler.current?.();
        return;
      }
      if (messageEvent.channel === "pudding:widget:shortcut") {
        const key = messageEvent.args[0];
        if (key === "f" || key === "p" || key === "Escape")
          window.dispatchEvent(
            new CustomEvent("pudding:widget:shortcut", {
              detail: { identity, sessionID, key },
            }),
          );
        return;
      }
      if (messageEvent.channel === "pudding:widget:open-url") {
        const url = messageEvent.args[0];
        if (typeof url === "string") {
          void openExternalURL(url);
        }
        return;
      }
      if (messageEvent.channel === "pudding:widget:selection") {
        if (isVisible.current)
          window.dispatchEvent(
            new CustomEvent("pudding:widget:selection", {
              detail: { identity, sessionID, selection: messageEvent.args[0] },
            }),
          );
        return;
      }
      if (messageEvent.channel !== "pudding:widget:message") return;
      const data = messageEvent.args[0] as {
        type?: string;
        id?: string;
        data?: unknown;
        error?: unknown;
        message?: unknown;
      };
      if (data?.type === "interactionResult" && typeof data.id === "string") {
        const pending = controls.get(data.id);
        controls.delete(data.id);
        if (pending) {
          try {
            if (
              new TextEncoder().encode(JSON.stringify(data)).length >
              256 * 1024
            )
              throw new Error("Widget interaction result is too large");
            if (data.error) throw new WidgetInteractionError(data.error);
            pending.resolve(data.data);
          } catch (error) {
            pending.reject(
              error instanceof Error
                ? error
                : new Error("Invalid widget interaction result"),
            );
          }
        }
        return;
      }
      if (data?.type === "runtimeError") {
        if (connected && typeof data.message === "string" && data.message.length <= 64000 && !isClipboardWriteRefusal(data.message))
          errorHandler.current?.(data.message);
        return;
      }
      if (data?.type === "inspection" && typeof data.id === "string") {
        const receiveInspection = inspections.get(data.id);
        inspections.delete(data.id);
        receiveInspection?.(data);
        return;
      }
      if (data?.type === "requestQueueReady") {
        queueNotifications = true;
        return;
      }
      const parsed = widgetBridgeRequest.safeParse(data);
      if (!parsed.success) return;
      const message = parsed.data;
      const requestTargetID = targetID;
      const reply = (payload: unknown) => {
        if (!disposed && targetID === requestTargetID) send(payload);
      };
      if (message.method === "cancel") {
        requestQueue.cancel(message.id);
        return;
      }
      if (requestQueue.has(message.id)) return;
      const method = message.method;
      // Queueing must retain the trusted caller, even if another interaction
      // becomes current before this job receives an execution slot.
      const requestContext = { actor: executingActor, sessionID: executingSessionID, runID: runRef.current?.id };
      let size: number;
      try {
        size = new TextEncoder().encode(JSON.stringify(message)).length;
      } catch {
        reply({
          id: message.id,
          error: { code: "invalid_payload", message: "Request must be JSON" },
        });
        return;
      }
      const rejection = widgetRequestRejection({
        method: message.method, visible: isVisible.current, connected: !!runRef.current,
        bytes: size, maxBytes: policy.maxRequestBytes,
      });
      if (rejection) {
        reply({
          id: message.id,
          error: rejection,
        });
        return;
      }
      if (queueNotifications) reply({ id: message.id, type: "requestStatus", status: "queued" });
      const record = {
        method: message.method,
        operationID: message.operationID,
        status: "pending",
      };
      requests.push(record);
      if (requests.length > 50) requests.shift();
      void requestQueue.run(message.id, async (signal) => {
        // Visibility/run state can change while an accepted request waits.
        const rejection = widgetRequestRejection({
          method: message.method, visible: isVisible.current, connected: !!runRef.current,
          bytes: size, maxBytes: policy.maxRequestBytes,
        });
        if (rejection) throw new WidgetRequestError(rejection.code, rejection.message);
        const runRejection = widgetQueuedRunRejection(method, requestContext.runID, runRef.current?.id, requestContext.actor?.runID);
        if (runRejection) throw new WidgetRequestError(runRejection.code, runRejection.message);
        return request({ method, operationID: message.operationID, params: message.params || {} }, signal, requestContext);
      }, () => {
        if (queueNotifications) reply({ id: message.id, type: "requestStatus", status: "running" });
      })
        .then(
          (data) => {
            record.status = "succeeded";
            reply({ id: message.id, data });
          },
          (error) => {
            record.status = "failed";
            const text = error instanceof Error ? error.message : String(error);
            const hiddenRead = ["query", "storageRead", "linksList"].includes(method) && !isVisible.current;
            // Request failures belong to their callers (UI or model), not the
            // page's fatal-error banner. The widget can localize and recover.
            reply({
              id: message.id,
              error: {
                code: hiddenRead ? "widget_hidden" : error instanceof APIError || error instanceof WidgetRequestError || error instanceof WidgetReadinessError ? error.code : "request_failed",
                message: text,
                hostHandled: error instanceof WidgetReadinessError,
                retryAfterMS:
                  error instanceof APIError ? error.retryAfterMS : undefined,
              },
            });
          },
        );
    };
    // Blocked external navigation also emits did-start-loading, but leaves the
    // current document intact. Revoke its runtime only when navigation commits.
    const renderGone = () => {
      disconnect();
      lifecycleError = "Widget renderer stopped. Reload the widget to continue.";
      errorHandler.current?.(lifecycleError);
      notifyWidgetInspectorReady();
    };
    node.addEventListener("did-navigate", disconnect);
    node.addEventListener("render-process-gone", renderGone);
    node.addEventListener("dom-ready", connect);
    node.addEventListener("destroyed", disconnect);
    node.addEventListener("ipc-message", receive);
    return () => {
      unsubscribeClients?.();
      disconnect();
      cancelInteraction.current = () => {};
      syncTarget.current = () => {};
      unregister();
      window.removeEventListener("pudding:widget:retry-queries", retryQueries);
      window.removeEventListener(
        "pudding:widget:storage-changed",
        storageChanged,
      );
      disposed = true;
      clearInterval(heartbeat);
      delete node.dataset.widgetReady;
      node.removeEventListener("did-navigate", disconnect);
      node.removeEventListener("render-process-gone", renderGone);
      node.removeEventListener("dom-ready", connect);
      node.removeEventListener("destroyed", disconnect);
      node.removeEventListener("ipc-message", receive);
      sendVisibility.current = () => {};
      sendLocale.current = () => {};
      abortInflight.current();
      abortInflight.current = () => {};

    };
  }, [identity, sessionID, token, router]);
  return (
    <div className="flex h-full flex-col">
      {actionFailure && (
        <WidgetErrorPanel kind="action" detail={actionFailure.detail} onDismiss={() => {
          for (const id of actionFailure.ids) dismissedActions.current.add(id);
          setActionFailure(null);
        }} />
      )}
      {createElement("webview", {
        ref: frame,
        "data-widget-guest": identity,
        "data-session-id": sessionID,
        title,
        src: "pudding-widget://runtime/",
        partition: "pudding-widget",
        className: "min-h-0 w-full flex-1",
      })}
    </div>
  );
}
