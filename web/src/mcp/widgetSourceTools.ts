import { translate } from "@/i18n";
import { APIError, openStudioItem } from "@/api/client";
import { requestStudioReveal } from "@/state/studioRevealStore";
import { openWorkspaceTab, studioWorkspaceTabKey } from "@/state/workspaceStore";
import { inspectWidget, listWidgetRuntimes, reloadWidgetRuntime, waitForWidgetRuntime } from "@/studio/runtime";
import { recoverWidgetActivation, WidgetActivationConflict } from "@/studio/useWidgetActivation";
import { selectWidgetPage, widgetPageSelectionKey } from "@/studio/widgetPageClient";
import type { StudioItem } from "@/contracts/studio";
import { closeWidgetPreview, showWidgetPreview, withWidgetPreviewInspection } from "@/studio/previewRuntime";
import { widgetTemplateFiles, widgetTemplateIDs } from "@/studio/templates";
import { itemIconColors, itemIconIDs, widgetTemplateAppearance } from "@/studio/appearance";
import type { QueryClient } from "@tanstack/react-query";
import { z } from "zod";
import type { RuntimePluginDefinition, ToolDefinition } from "./browserMCP";
import widgetCodeInstructions from "./skills/widget-code/SKILL.md?raw";
import dataGuide from "./skills/widget-code/data.md?raw";
import collaborationGuide from "./skills/widget-code/collaboration.md?raw";
import hostGuide from "./skills/widget-code/host.md?raw";
import diagnosticsGuide from "./skills/widget-code/diagnostics.md?raw";
import { type WidgetBuildResult } from "@/contracts/widget";
import {
  buildWidget,
  commitWidgetDraft,
  createWidget,
  getStudioItem,
  listStudioItems,
  readWidgetRevision,
  startWidgetDraft,
  invalidateStudioItems,
} from "@/studio/client";

export const widgetAuthoringSkills: NonNullable<RuntimePluginDefinition["skills"]> = [
  {
    id: "widget-code", name: "Widget authoring", path: "skills/widget-code/SKILL.md",
    description: "Edit, commit, inspect, activate and verify a widget revision.", content: widgetCodeInstructions,
  },
  {
    id: "widget-data", name: "Widget data and UI", path: "skills/widget-code/data.md",
    description: "Package, layout, storage and plugin requests.", content: dataGuide,
  },
  {
    id: "widget-collaboration", name: "Widget collaboration", path: "skills/widget-code/collaboration.md",
    description: "Interfaces, participants, notifications and restore.", content: collaborationGuide,
  },
  {
    id: "widget-host", name: "Widget host APIs", path: "skills/widget-code/host.md",
    description: "Clipboard, notifications, import, export and links.", content: hostGuide,
  },
  {
    id: "widget-diagnostics", name: "Widget drafts and diagnostics", path: "skills/widget-code/diagnostics.md",
    description: "Edit drafts, inspect builds and recover failed activations.", content: diagnosticsGuide,
  },
];

const output = (value: unknown) => {
  if (value && typeof value === "object" && "runtime" in value) {
    const result = value as { runtime?: { screenshot?: string } };
    const screenshot = result.runtime?.screenshot;
    if (screenshot?.startsWith("data:image/png;base64,")) {
      delete result.runtime!.screenshot;
      return {
        content: [
          { type: "text", text: JSON.stringify(result) },
          {
            type: "image",
            data: screenshot.slice("data:image/png;base64,".length),
            mimeType: "image/png",
          },
        ],
      };
    }
  }
  return { content: [{ type: "text", text: JSON.stringify(value) }] };
};
const scope = z
  .object({ _pudding_session_id: z.string().min(1) })
  .passthrough();
const idSchema = {
  type: "string",
  description:
    "Persistent widget.id returned by widget_list, widget_read or widget_draft_open. Use the returned copy ID when editing an original; never pass a live targetID here.",
};
const hashSchema = {
  type: "string",
  description:
    "Exact committed source hash, not a metadata revision number or live stateVersion. Defaults to the head revision when omitted.",
};
const draftRequestID = z.string().regex(/^[A-Za-z0-9_-]{8,100}$/, "clientRequestID must contain 8–100 ASCII letters, digits, underscores or hyphens");
// Model-provided IDs belong to the calling session. Hash the pair to keep the
// same identity through HTTP/MCP response loss and runtime recreation without
// merging independent sessions that happen to choose the same short ID.
async function scopedDraftRequestID(sessionID: string, requestID: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify([sessionID, requestID])));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}
const diagnostics = (r: WidgetBuildResult) => {
  const { html: _, ...rest } = r;
  return rest;
};
const revisionWarning = (previous: string | undefined, next: string) => previous && previous !== next
  ? { warnings: [{ code: "widget_page_state_not_carried_over", previousRevisionHash: previous, revisionHash: next,
    message: "Switching source versions does not carry over the current page state. The destination version restores its own saved snapshot, or starts fresh. Shared durable storage is preserved; the previous snapshot remains available until the page is explicitly closed.",
  }] } : {};
const uncommitted = (widget: StudioItem) => ({ ok: false, code: "widget_revision_required", widget, page: { status: "draft" },
  nextStep: "This widget has no committed revision yet. Edit its draft with builtin_file_patch, then widget_commit before reading committed source, previewing or inspecting. Do not recreate the widget.",
});

export function createWidgetSourceTools(
  token: string,
  client: QueryClient,
): ToolDefinition[] {
  const tool = (
    name: string,
    description: string,
    properties: Record<string, unknown>,
    required: string[],
    handler: (
      args: Record<string, unknown>,
      sessionID: string,
    ) => Promise<unknown>,
  ): ToolDefinition => ({
    name,
    description,
    pluginID: "widget-authoring",
    capability: "code",
    inputSchema: {
      type: "object",
      properties,
      required,
      additionalProperties: false,
    },
    handler: async (raw) => {
      const args = scope.parse(raw);
      return output(await handler(args, args._pudding_session_id));
    },
  });
  const interactionTool = (...args: Parameters<typeof tool>): ToolDefinition => ({
    ...tool(...args), pluginID: "widget-interaction", capability: "chat",
  });
  const read = async (args: Record<string, unknown>) => {
    const id = z.string().min(1).parse(args.id);
    const w = await getStudioItem(token, id);
    if (w.kind !== "widget") throw new Error("Read a native page with page-authoring or a native sheet with sheet-authoring.");
    const hash =
      z.string().optional().parse(args.revisionHash) || w.headRevision;
    return { w, hash, source: hash ? await readWidgetRevision(token, id, hash) : undefined };
  };
  const build = (id: string, hash: string) => client.fetchQuery({
    queryKey: ["widget-build", id, hash],
    queryFn: () => buildWidget(token, id, hash),
    staleTime: Infinity,
    retry: false,
  });
  const present = async (w: StudioItem, hash: string, sessionID: string, selected: boolean, reload = false) => {
    const result = await build(w.id, hash);
    if (!result.ok) return { ...diagnostics(result), page: { itemID: w.id, revisionHash: hash, status: "failed" },
      nextStep: "Fix the build diagnostics and commit a new revision before loading it." };
    const mount = await openStudioItem(token, sessionID, w.id);
    await invalidateStudioItems(client);
    // Opening a mount record alone does not mount a native page. Open only the
    // caller's workspace tab; never switch the foreground conversation.
    requestStudioReveal(sessionID, mount.id, { revisionHash: hash });
    openWorkspaceTab(sessionID, studioWorkspaceTabKey(mount.id));
    if (reload) reloadWidgetRuntime(w.id, hash, sessionID);
    const runtime = await waitForWidgetRuntime(w.id, hash, sessionID, 10000, selected);
    const page = { ...runtime,
      status: runtime.status === "ready" ? !selected ? "preview" : !runtime.visible || !runtime.interactive ? "background" : "ready" : runtime.status,
      ...(selected ? {} : { targetID: undefined, interactive: false }),
    };
    return { item: mount, page, nextStep: page.status === "ready" && page.visible && page.interactive
      ? "Use widget_observe with this targetID, then the returned stateVersion for interface calls. The page is ready; no reload or reopening is needed."
      : page.status === "preview"
        ? "This is an unselected source preview. Inspect it, then activate its exact revision before business interactions."
        : page.status === "background"
          ? "The selected revision is ready in the background. widget_inspect can debug it now; open this conversation's existing widget tab for ordinary interaction. Repeated activation or reload will not bring the conversation to the foreground."
        : page.status === "failed"
          ? "Inspect the reported failure. After fixing its cause, call widget_reload for this item; do not recreate the widget."
          : "The mount exists but is not yet an available interaction target. Check widget_targets for page status; do not assume it is closed or recreate it.",
    };
  };
  return [
    interactionTool(
      "widget_list",
      "List saved widgets and their persistent IDs. Open one with widget_open.",
      {},
      [],
      async () => {
        const { items } = await listStudioItems(token);
        return {
          items: items
            .filter(item => item.kind === "widget")
            .map(({ id, name, headRevision, activeRevision }) => ({ id, name, headRevision, activeRevision })),
        };
      },
    ),
    interactionTool(
      "widget_open",
      "Open a saved widget at its selected version. An active page can return page.targetID; an unpublished revision opens as a read-only preview.",
      { id: { type: "string", description: "Persistent widget ID from widget_list or a @widget mention." } },
      ["id"],
      async (args, sessionID) => {
        const item = await getStudioItem(token, z.string().parse(args.id));
        if (item.kind !== "widget") throw new Error("To open a page or sheet, load artifact and call builtin_artifact_open with item_id.");
        if (!item.activeRevision && !item.headRevision) {
          return { widget: { id: item.id, name: item.name }, page: { status: "draft" },
            nextStep: "This widget has no committed revision. Continue its draft in Widget Authoring to publish it." };
        }
        const selection = await selectWidgetPage(token, item.id, sessionID);
        client.setQueryData(widgetPageSelectionKey(item.id, sessionID), selection);
        return present(item, selection.revisionHash, sessionID, Boolean(item.activeRevision));
      },
    ),
    tool(
      "widget_reload",
      "Reload this conversation's widget page. Defaults to the latest active revision; revisionHash can select an exact committed preview for debugging. Before switching versions, warn the user that current page state is not carried over; shared durable storage remains. Same-version reload preserves saved state. Replaces targetID and cancels in-flight interactions; never starts or resumes a game. Returns page readiness and warnings; observe the new target before invoking interfaces.",
      { id: idSchema, revisionHash: { ...hashSchema,
        description: "Exact committed revision to reload for debugging. Defaults to the active revision, or the head revision if none is active.",
      } },
      ["id"],
      async (args, sessionID) => {
        const w = await getStudioItem(token, z.string().parse(args.id));
        if (w.kind !== "widget") throw new Error("To open a page or sheet, load artifact and call builtin_artifact_open with item_id.");
        const hash = z.string().optional().parse(args.revisionHash) || w.activeRevision || w.headRevision;
        if (!hash) return { widget: w, page: { status: "draft" }, nextStep: "Commit the draft before previewing or reloading it." };
        const result = await build(w.id, hash);
        if (!result.ok) return { ...diagnostics(result), page: { status: "failed", revisionHash: hash }, nextStep: "Fix the build diagnostics and commit a new revision. The existing page has not been replaced." };
        const selected = hash === w.activeRevision;
        const previous = await selectWidgetPage(token, w.id, sessionID);
        if (selected) {
          const selection = await selectWidgetPage(token, w.id, sessionID, hash);
          client.setQueryData(widgetPageSelectionKey(w.id, sessionID), selection);
        }
        const shown = await present(w, hash, sessionID, selected, true);
        const pendingRevisionHash = selected && w.headRevision !== hash ? w.headRevision : undefined;
        return { ...shown, ...revisionWarning(previous.revisionHash, hash), ...(pendingRevisionHash ? {
          pendingRevisionHash,
          nextStep: `${shown.nextStep} A newer committed revision is not active yet. To load those edits, inspect and activate pendingRevisionHash first; reloading again will keep the active version.`,
        } : {}) };
      },
    ),
    tool(
      "widget_read",
      "Read committed widget source: manifest/file list, or one file. Defaults to the head revision. For uncommitted draft files use Code mode builtin_file_list/read/slice/search with scope=widget and widget_id.",
      { id: idSchema, revisionHash: hashSchema, path: { type: "string" } },
      ["id"],
      async (args) => {
        const { w, hash, source } = await read(args);
        if (!source) return uncommitted(w);
        if (typeof args.path === "string") {
          if (!Object.hasOwn(source.package.files, args.path))
            throw new Error("Source file not found");
          return {
            widget: w,
            revisionHash: hash,
            path: args.path,
            content: source.package.files[args.path],
          };
        }
        return {
          widget: w,
          revisionHash: hash,
          manifest: source.manifest,
          files: Object.keys(source.package.files),
        };
      },
    ),
    tool(
      "widget_draft_open",
      `Create or resume a persistent widget source draft. New widgets and first edits of downloaded originals require clientRequestID: choose one ID per logical creation and reuse it with the same arguments after errors or uncertain results. Use a new ID only to intentionally create another widget/copy. For a new widget, supply name and optionally template (${widgetTemplateIDs.join(", ")}), plus a meaningful icon and iconColor from the fixed lists. After success, resume using the returned widget.id; it does not create another copy. In Code mode, edit files afterward with builtin_file_patch using scope=widget, widget_id and the returned draftHash.`,
      { id: idSchema, name: { type: "string" }, clientRequestID: { type: "string", minLength: 8, maxLength: 100, pattern: "^[A-Za-z0-9_-]+$", description: "Required for new widgets or first edits of downloaded originals. Stable within this session: reuse for uncertain retries, change for a deliberate second creation." }, template: { type: "string", enum: [...widgetTemplateIDs] }, icon: { type: "string", enum: itemIconIDs }, iconColor: { type: "string", enum: itemIconColors } },
      [],
      async (args, sessionID) => {
        const id = z.string().optional().parse(args.id);
        const requestID = draftRequestID.optional().parse(args.clientRequestID);
        const template = z.enum(widgetTemplateIDs).optional().parse(args.template);
        const icon = z.string().optional().parse(args.icon);
        const iconColor = z.string().optional().parse(args.iconColor);
        if (icon && !itemIconIDs.some((id) => id === icon)) throw new Error("Unknown widget icon");
        if (iconColor && !itemIconColors.some((color) => color === iconColor)) throw new Error("Unknown widget icon color");
        if (id && (args.name !== undefined || template || icon || iconColor)) throw new Error("Name, template and appearance can only start a new widget");
        const requireRequestID = () => {
          if (!requestID) throw new Error("clientRequestID is required to create a widget or an edit copy. Choose one stable ID and reuse it with the same arguments when retrying an uncertain result.");
          return scopedDraftRequestID(sessionID, requestID);
        };
        const defaults = template ? widgetTemplateAppearance[template] : undefined;
        const w = id
          ? await getStudioItem(token, id)
          : await createWidget(token, z.string().min(1).parse(args.name), sessionID, {
            icon: icon ?? defaults?.icon ?? "orbit",
            iconColor: iconColor ?? defaults?.iconColor ?? "violet",
          }, { clientRequestID: await requireRequestID(), initialFiles: template ? widgetTemplateFiles(template) : {} });
        if (w.kind !== "widget") throw new Error("Source drafts require a widget");
        const copyRequestID = w.origin && !w.origin.copy ? await requireRequestID() : undefined;
        const draft = await startWidgetDraft(token, w.id, translate("studio.hub.editCopyName", {name:w.name}), copyRequestID);
        await invalidateStudioItems(client);
        return {
          widget: draft.widget,
          draft,
          nextStep: "Use the returned widget.id (downloaded originals become independent copies). Edit source with Code mode builtin_file_patch using scope=widget, widget_id=widget.id and expectedDraftHash=draft.draftHash. New file: action=create with full content, no hunks. Existing file: action=edit with hunks, no content. The Widget Authoring plugin has no separate file-write tool.",
        };
      },
    ),
    tool(
      "widget_commit",
      "Package the complete draft as one immutable source revision. Use the latest draftHash as expectedDraftHash; preserve clientRequestID for an uncertain retry. Commit does not activate or reload the working version. Next call widget_inspect on the returned revisionHash; reconcile conflicts before retrying.",
      { id: idSchema,
        expectedDraftHash: { type: "string", description: "Latest draftHash from draft open or file patch; not a committed revisionHash." },
        clientRequestID: { type: "string", description: "Stable ID for this logical commit. Reuse it with the original arguments after an uncertain result; use a new ID for a different commit." },
      },
      ["id", "expectedDraftHash"],
      async (args, sessionID) => {
        const id = z.string().parse(args.id);
        try {
          const w = await commitWidgetDraft(
            token,
            id,
            z.string().parse(args.expectedDraftHash),
            z.string().optional().parse(args.clientRequestID),
          );
          await invalidateStudioItems(client);
          closeWidgetPreview(id, undefined, sessionID);
          const mount = await openStudioItem(token, sessionID, w.id);
          await invalidateStudioItems(client);
          requestStudioReveal(sessionID, mount.id);
          return { widget: w, revisionHash: w.headRevision };
        } catch (error) {
          if (error instanceof APIError && (error.code === "revision_conflict" || error.code === "draft_conflict"))
            return { ok: false, error: error.code, currentRevision: error.currentRevision, currentHeadRevision: error.currentHeadRevision, currentDraftHash: error.currentDraftHash };
          throw error;
        }
      },
    ),
    tool(
      "widget_preview",
      "Optionally show a read-only preview of a committed source revision. Builds it, but build success does not validate runtime behavior. widget_inspect already builds and mounts the exact revision, so a separate preview call is not required.",
      { id: idSchema, revisionHash: hashSchema },
      ["id"],
      async (args, sessionID) => {
        const { w, hash } = await read(args);
        if (!hash) return uncommitted(w);
        const result = await build(w.id, hash);
        if (!result.ok) return diagnostics(result);
        const mount = await openStudioItem(token, sessionID, w.id);
        await invalidateStudioItems(client);
        showWidgetPreview({ sessionID, id: w.id, mountID: mount.id, revisionHash: hash });
        requestStudioReveal(sessionID, mount.id, { revisionHash: hash });
        return diagnostics(result);
      },
    ),
    tool(
      "widget_inspect",
      "Build, mount and inspect a committed revision: screenshot, text, controls, overflow, runtime errors and request statuses. No separate open/preview is needed; works in background conversations. Initialization failure returns its cause; capture failure preserves text diagnostics. Fix errors before activation and do not claim visual verification without a screenshot.",
      { id: idSchema, revisionHash: hashSchema },
      ["id"],
      async (args, sessionID) => {
        const { w, hash, source } = await read(args);
        if (!source) return uncommitted(w);
        const result = await build(w.id, hash);
        if (!result.ok) return diagnostics(result);
        const mount = await openStudioItem(token, sessionID, w.id);
        await invalidateStudioItems(client);
        let runtime;
        try {
          runtime = await withWidgetPreviewInspection(
            { sessionID, id: w.id, mountID: mount.id, revisionHash: hash },
            () => inspectWidget(w.id, hash, 10000, sessionID),
          );
        } catch (error) {
          const page = listWidgetRuntimes().find(p => p.itemID === w.id && p.revisionHash === hash && p.sessionID === sessionID);
          return { ok: false, code: "widget_inspection_failed", widget: w, revisionHash: hash, build: diagnostics(result), page,
            message: error instanceof Error ? error.message : String(error),
            nextStep: page?.status === "failed"
              ? "Fix the reported page initialization failure, then widget_reload this exact revision and inspect again. Do not recreate the widget."
              : "Inspection did not complete. Check widget_targets for page status, then retry widget_inspect for this exact revision; use widget_reload if the runtime is unresponsive.",
          };
        }
        if (!runtime.screenshot?.startsWith("data:image/png;base64,"))
          return { ok: false, code: "widget_screenshot_unavailable", widget: w, revisionHash: hash, build: diagnostics(result), runtime,
            message: runtime.screenshotError || "Widget inspection returned no screenshot",
            nextStep: "Text, runtime errors and request diagnostics are still available. Visual verification is incomplete; restore desktop capture and retry inspection. Do not recreate the widget or claim it was visually verified.",
          };
        return {
          widget: w,
          revision: source.revision,
          build: diagnostics(result),
          runtime,
          activation: hash === w.activeRevision
            ? { required: false }
            : {
              required: true,
              condition: "Review runtime errors, requests, screenshot and layout before activating. A new widget is not complete until activation succeeds.",
              tool: "widget_activate",
              input: { id: w.id, revisionHash: hash, expectedRevision: w.revision },
            },
        };
      },
    ),
    tool(
      "widget_activate",
      "Activate the inspected revision and select/open it for this conversation. Use the returned ready target directly; no extra open/reload is needed. Before changing versions, warn that page state is not carried over; shared storage remains. Returns readiness and warnings. Retry uncertain outcomes with the SAME revisionHash and expectedRevision; review conflicts before retrying. Other pages retain their versions. Never resumes participants or executes business actions.",
      {
        id: idSchema,
        revisionHash: hashSchema,
        expectedRevision: { type: "integer", description: "widget.revision from the inspected item's metadata, not page stateVersion. Preserve it for an uncertain activation retry; review a conflict before choosing a newer value." },
      },
      ["id", "revisionHash", "expectedRevision"],
      async (args, sessionID) => {
        const id = z.string().parse(args.id);
        const revisionHash = z.string().parse(args.revisionHash);
        const expectedRevision = z.number().int().parse(args.expectedRevision);
        let latest: StudioItem | undefined;
        let previousRevision: string | undefined;
        try {
          previousRevision = (await selectWidgetPage(token, id, sessionID)).revisionHash;
          const selection = await recoverWidgetActivation(token,
            { itemID: id, scope: sessionID, revisionHash, expectedRevision },
            item => { latest = item; client.setQueryData(["studio", id], item); },
            () => true,
          );
          client.setQueryData(widgetPageSelectionKey(id, sessionID), selection!);
          return { widget: latest!, ...await present(latest!, revisionHash, sessionID, true), ...revisionWarning(previousRevision, revisionHash) };
        } catch (error) {
          return { ok: false, code: error instanceof WidgetActivationConflict ? "widget_activation_conflict" : "widget_activation_failed",
            ...revisionWarning(previousRevision, revisionHash),
            ...(latest ? { widget: latest } : {}), message: error instanceof Error ? error.message : String(error),
            nextStep: error instanceof WidgetActivationConflict
              ? "Read the current widget and review the concurrent change before activating again."
              : "Activation may already have succeeded. Retry widget_activate with the same id, revisionHash and expectedRevision to finish page selection; do not create another widget or renew expectedRevision blindly.",
          };
        }
      },
    ),
  ];
}
