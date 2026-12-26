import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { StrictMode, useRef, useState } from "react";
import { createRoot } from "react-dom/client";

import { type AudioBindings, type AudioInputMode, type ProviderProfile, type Session } from "@/api/client";
import { queryKeys } from "@/api/queryKeys";
import { ModelReasoningPicker } from "@/components/ModelReasoningPicker";
import { SessionAudioControls } from "@/components/SessionAudioControls";
import { SteppedSlider } from "@/components/SteppedSlider";
import { TooltipProvider } from "@/components/ui/tooltip";
import { setLocale } from "@/i18n";
import { useSessionModelSettings } from "@/hooks/useSessionModelSettings";
import { writeACPCatalogCache } from "@/lib/acpCatalogCache";
import type { ResolvedModelSelection } from "@/lib/modelSelection";
import { useReasoningEffortPreferenceStore } from "@/state/reasoningEffortPreferenceStore";
import { applyTheme } from "@/theme/theme";
import "@/styles.css";

const mode = new URLSearchParams(window.location.search).get("mode") || "draft";
const localAgentMode = mode.startsWith("local-agent");
// Each fixture supplies its own login state and model capabilities on the same origin.
if (localAgentMode) {
  writeACPCatalogCache("local_agent:qoder");
  writeACPCatalogCache("local_agent:qoder-cn");
}
const offlineBuzzHive = mode.startsWith("deepseek-offline-");
const deepSeekPair = mode === "deepseek-pair";
const qoderExecutor = mode === "local-agent-qoder-executor";
const orchestration = mode === "orchestration" || mode === "local-agent-pair" || qoderExecutor || deepSeekPair;
const sessionMode = mode === "session" || mode === "session-slow-usage" || mode === "deepseek-offline-session" || mode === "local-agent-session" || orchestration;
const effortTestModel: Record<string, string> = {
  mimo: "mimo-v2.6-pro",
  "mimo-chat": "mimo-v2.6-flash",
  kimi: "kimi-k3",
  glm: "glm-5.2",
  gpt: "gpt-5.5",
  deepseek: "deepseek-flash",
  "deepseek-pair": "deepseek-flash",
  "deepseek-chat": "deepseek-flash",
  "deepseek-anthropic": "deepseek-flash",
  "deepseek-offline-draft": "deepseek-v4-pro",
  "deepseek-offline-session": "deepseek-v4-pro",
};
const providers: ProviderProfile[] = [
  {
    id: "anthropic-smoke",
    displayName: "Anthropic smoke",
    protocol: "anthropic",
    brand: "anthropic",
    apiKeySet: false,
    baseURL: "https://example.invalid",
    models: [
      { id: "claude-opus-4-6", displayName: "Opus smoke" },
      { id: "claude-haiku-4-5", displayName: "Haiku smoke" },
    ],
  },
  {
    id: "buzzhive-smoke",
    displayName: "BuzzHive smoke",
    protocol: mode.endsWith("-chat") ? "openai-compatible" : mode === "deepseek-anthropic" || offlineBuzzHive ? "anthropic" : "openai-responses",
    brand: "buzzhive",
    apiKeySet: false,
    baseURL: "https://example.invalid",
    models: [
      { id: "mimo-v2.6-flash", displayName: "MiMo Flash smoke" },
      { id: "mimo-v2.6-pro", displayName: "MiMo Pro smoke" },
      { id: "kimi-k3", displayName: "Kimi smoke" },
      { id: "glm-5.2", displayName: "GLM smoke" },
      { id: "gpt-5.5", displayName: "GPT smoke", costMultiplier: 2.4 },
      { id: "deepseek-flash", displayName: deepSeekPair ? "DeepSeek Flash" : "DeepSeek smoke" },
      // Exercise resizing above the shared minimum and scrolling past the catalog's maximum.
      ...(mode === "catalog-height" ? Array.from({ length: 5 }, (_, i) => ({ id: `extra-${i}` })) : []),
      ...(deepSeekPair ? [{ id: "deepseek-v4-pro", displayName: "DeepSeek-V4-Pro" }] : []),
      ...(offlineBuzzHive ? [
        { id: "deepseek-v4-flash", displayName: "DeepSeek V4 Flash smoke" },
        { id: "deepseek-v4-pro", displayName: "DeepSeek V4 Pro smoke" },
      ] : []),
    ],
  },
  {
    id: "google-smoke",
    displayName: "Google smoke",
    protocol: "google",
    brand: mode === "sync" ? "openrouter" : "google",
    apiKeySet: false,
    baseURL: "https://example.invalid",
    models: [{ id: "gemini-3.1-pro-preview", displayName: "Gemini smoke" }],
  },
];

const initialModel = {
  provider: effortTestModel[mode] ? "buzzhive-smoke" : "anthropic-smoke",
  model: effortTestModel[mode] || (mode === "haiku" ? "claude-haiku-4-5" : "claude-opus-4-6"),
};
const originalKey = "anthropic-smoke:claude-opus-4-6";
const targetKey = "google-smoke:gemini-3.1-pro-preview";
const initialSession: Session = {
  id: "reasoning-smoke",
  title: "Reasoning smoke",
  ...initialModel,
  reasoningEffort: offlineBuzzHive ? "high" : "max",
  reasoningModelKey: `${initialModel.provider}:${initialModel.model}`,
  activeMode: orchestration ? "code" : "chat",
  modeLease: orchestration ? "session" : "none",
  projectID: orchestration ? "smoke-project" : undefined,
  executionModel: qoderExecutor ? { provider: "local_agent:qoder-cn", model: "quick" } : undefined,
  pinned: false,
  pinnedOrder: 0,
  createdAt: "2026-01-01T00:00:00Z",
  updatedAt: "2026-01-01T00:00:00Z",
  lastActivityAt: "2026-01-01T00:00:00Z",
  running: false,
  approvalMode: "auto", backgroundProcessCount: 0,
};
const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: Infinity, retry: false }, mutations: { retry: false } },
});
queryClient.setQueryData(queryKeys.providers(), { providers: mode === "local-agent-empty" ? [] : providers });
queryClient.setQueryData(queryKeys.sessions(), { sessions: [initialSession] });
queryClient.setQueryData(queryKeys.session(initialSession.id), initialSession);
const initialAudioBindings: AudioBindings = {
  inputOwner: mode === "audio-active" ? initialSession.id : "",
  inputMode: mode === "audio-active" ? "transcribe" : "",
  inputLevel: 0,
};
queryClient.setQueryData(queryKeys.audioBindings(), { bindings: initialAudioBindings });
setLocale(mode === "local-agent-codex" || deepSeekPair ? "zh-CN" : "en");
useReasoningEffortPreferenceStore.setState({ byModel: {
  [originalKey]: "max",
  [targetKey]: "low",
  "buzzhive-smoke:mimo-v2.6-flash": "xhigh",
  "buzzhive-smoke:mimo-v2.6-pro": "xhigh",
  "buzzhive-smoke:kimi-k3": "xhigh",
  "buzzhive-smoke:glm-5.2": "medium",
  "buzzhive-smoke:gpt-5.5": "max",
  "buzzhive-smoke:deepseek-flash": "xhigh",
} });

type Patch = { provider?: string; model?: string; reasoningEffort?: string; executionModel?: Session["executionModel"] };
const patches: Patch[] = [];
const reasoningChanges: { modelKey: string; effort: string }[] = [];
const audioRequests: { enabled: boolean; mode?: AudioInputMode }[] = [];
let serverSession = initialSession;
let serverAudioBindings = initialAudioBindings;
let holdResponses = false;
let failNextResponse = false;
let lastError = "";
let releaseUsage: () => void;
const slowUsage = new Promise<number>((resolve) => { releaseUsage = () => resolve(1); });
const heldResponses: (() => void)[] = [];
const heldSyncResponses: (() => void)[] = [];
let syncRequests = 0;
const quotaRequests: boolean[] = [];
let serverProviders = providers;
const codexAccounts = [
  { id: "fixture", email: "codex@example.test", signedIn: true, planEnabled: true },
  { id: "work", email: "work@example.test", signedIn: true, planEnabled: true },
];
let activeCodexAccount = "fixture";

// Intercept only the fixture API. The picker still uses the real API payload
// schema, mutation, Query cache and preference store.
const qoderRequests: string[] = [];
window.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input), window.location.href);
  if (url.pathname === "/desktop/codex/account") {
    const hasAccounts = mode === "local-agent-codex" || mode === "local-agent-pair";
    return Response.json({ installed: mode !== "local-agent-missing", active: hasAccounts ? activeCodexAccount : "", pending: false, accounts: hasAccounts ? codexAccounts : [] });
  }
  const isCodexLogin = url.pathname === "/desktop/codex/account/login";
  const isCodexSelect = url.pathname === "/desktop/codex/account/select";
  if ((isCodexSelect || isCodexLogin || url.pathname === "/desktop/codex/account/logout") && init?.method === "POST") {
    const { id } = JSON.parse(String(init.body));
    const account = codexAccounts.find(item => item.id === id);
    if (!account) return Response.json({ error: "invalid_account" }, { status: 400 });
    if (isCodexSelect) {
      if (!account.signedIn || !account.planEnabled) return Response.json({ error: "codex_signed_out" }, { status: 409 });
      activeCodexAccount = account.id;
      return Response.json({});
    }
    account.signedIn = isCodexLogin;
    account.planEnabled = isCodexLogin;
    // Successful authorization selects the account. Logout retains its registration.
    if (isCodexLogin) activeCodexAccount = account.id;
    return Response.json({});
  }
  if (url.pathname === "/desktop/codex/models") {
    const selected = codexAccounts.find(item => item.id === url.searchParams.get("account"));
    if (!selected?.signedIn) return Response.json({ error: "codex_signed_out" }, { status: 409 });
    return Response.json({ models: [{ id: selected.id + "-model", displayName: "Codex fixture model", canPlan: true, canExecute: true,
      reasoningOptions: [{ value: "low", name: "low" }, { value: "ultra", name: "ultra" }], defaultReasoning: "low" }] });
  }
  if (url.pathname === "/desktop/local-agent-quota") {
    // StrictMode unmounts the first observer before fetch can reach the server.
    await Promise.resolve();
    init?.signal?.throwIfAborted();
    const refresh = url.searchParams.get("refresh") === "1";
    quotaRequests.push(refresh);
    const resetIn = (hours: number) => new Date(Date.now() + hours * 3_600_000).toISOString();
    return Response.json({ groups: [
      { name: "Gemini Models", windows: [
        { window: "weekly", remainingFraction: 0.071, resetAt: resetIn(5 * 24 + 4.5) },
        { window: "5h", remainingFraction: refresh ? 0.75 : 0.5, resetAt: resetIn(2.5) },
      ] },
      { name: "Claude and GPT models", windows: [
        { window: "5h", remainingFraction: 0.01646759919822216, disabled: true },
        { window: "weekly", remainingFraction: 0, resetAt: "1970-01-01T00:00:00Z" },
      ] },
    ] });
  }
  if (url.pathname === "/desktop/agents") return Response.json({ agents: [
    { id: "local_agent:antigravity", command: "agy", args: ["acp"], displayName: "Antigravity", enabled: true },
    { id: "local_agent:qoder", command: "qodercli", args: ["--acp"], displayName: "Qoder", enabled: true },
    { id: "local_agent:qoder-cn", command: "qoderclicn", args: ["--acp"], displayName: "Qoder CN", enabled: true },
  ] });
  const acpProvider = url.searchParams.get("provider");
  if (url.pathname === "/desktop/acp-quota" && (acpProvider === "local_agent:qoder" || acpProvider === "local_agent:qoder-cn")) {
    return Response.json({ credits: [
      { kind: "plan", remaining: acpProvider === "local_agent:qoder" ? 80 : 35, total: 100 },
      { kind: "addon", remaining: 2991, total: 3000 },
      { kind: "organization", remaining: 5285 },
    ] });
  }
  if (url.pathname === "/desktop/acp-catalog" && (acpProvider === "local_agent:qoder" || acpProvider === "local_agent:qoder-cn")) {
    const first = !qoderRequests.includes(acpProvider);
    qoderRequests.push(acpProvider);
    if (first && !qoderExecutor && mode !== "local-agent-pair") return Response.json({ error: "local_agent_auth_required" }, { status: 400 });
    const cn = acpProvider === "local_agent:qoder-cn";
    return Response.json({ status: "ready", image: true, audio: false, embeddedContext: true, sessionRestore: "resume", currentModelId: "quick",
      models: [{ id: "quick", displayName: "Quick", costMultiplier: 0.18, canPlan: cn && !qoderExecutor, canExecute: cn, reasoningOptions: [], defaultReasoning: "" }] });
  }
  if (url.pathname === "/desktop/acp-catalog" && acpProvider === "local_agent:antigravity") {
    if (mode === "local-agent-error") return Response.json({ error: "local_agent_unavailable", detail: "Authentication required: run agy to sign in" }, { status: 400 });
    return Response.json({ status: mode === "local-agent-missing" ? "not_installed" : "ready", image: true, audio: false, embeddedContext: true,
      models: mode === "local-agent-missing" ? [] : [
        { id: "flash", displayName: "ACP Flash", canPlan: true, canExecute: true, defaultReasoning: "high", reasoningOptions: [{value:"low",name:"Low"},{value:"high",name:"High"}] },
        { id: "pro", displayName: "ACP Pro", canExecute: true, defaultReasoning: "", reasoningOptions: [{value:"low",name:"Low"},{value:"high",name:"High"},{value:"max",name:"Maximum"}] },
        ...(mode === "local-agent-empty" ? [] : [
          { id: "orchestrator", displayName: "ACP Orchestrator", defaultReasoning: "", reasoningOptions: [] },
        ]),
      ] });
  }
  if (offlineBuzzHive && url.pathname === "/providers/buzzhive-smoke/sync" && init?.method === "POST") {
    syncRequests++;
    await new Promise<void>((resolve) => heldSyncResponses.push(resolve));
    return new Response(JSON.stringify({ error: "connect: connection refused" }), { status: 502 });
  }
  if (url.pathname === "/providers/google-smoke/sync" && init?.method === "POST") {
    const count = ++syncRequests;
    await new Promise<void>((resolve) => heldSyncResponses.push(resolve));
    serverProviders = serverProviders.map((profile) => profile.id === "google-smoke"
      ? { ...profile, models: profile.models.map((model) => ({ ...model, costMultiplier: count / 10 })) }
      : profile);
    return new Response(JSON.stringify(serverProviders.find((profile) => profile.id === "google-smoke")));
  }
  if (url.pathname === "/providers") {
    return new Response(JSON.stringify({ providers: serverProviders }));
  }
  if (url.pathname === `/sessions/${initialSession.id}` && init?.method === "PATCH") {
    const patch = JSON.parse(String(init.body)) as Patch;
    patches.push(patch);
    const shouldFail = failNextResponse;
    failNextResponse = false;
    if (holdResponses) {
      await new Promise<void>((resolve) => heldResponses.push(resolve));
    }
    if (shouldFail) {
      return new Response(JSON.stringify({ error: "smoke-failure" }), { status: 500 });
    }
    serverSession = {
      ...serverSession,
      ...patch,
      reasoningModelKey: patch.executionModel ? serverSession.reasoningModelKey : patch.reasoningEffort
        ? `${patch.provider || serverSession.provider}:${patch.model || serverSession.model}`
        : "",
    };
    return new Response(JSON.stringify(serverSession), { headers: { "Content-Type": "application/json" } });
  }
  if (url.pathname === `/sessions/${initialSession.id}/audio/bindings` && (!init?.method || init.method === "GET")) {
    return Response.json({ bindings: serverAudioBindings });
  }
  if (url.pathname === `/sessions/${initialSession.id}/audio/input` && init?.method === "POST") {
    const body = JSON.parse(String(init.body)) as { enabled: boolean; mode?: AudioInputMode };
    audioRequests.push(body);
    serverAudioBindings = {
      inputOwner: body.enabled ? initialSession.id : "",
      inputMode: body.enabled ? body.mode || "transcribe" : "",
      inputLevel: 0,
    };
    return new Response(JSON.stringify({ ok: true, bindings: serverAudioBindings }), {
      headers: { "Content-Type": "application/json" },
    });
  }
  throw new Error(`Unexpected fixture request: ${url.pathname}`);
};

type Snapshot = {
  selection: { provider: string; model: string };
  preferences: Record<string, string>;
  patches: Patch[];
  reasoningChanges: { modelKey: string; effort: string }[];
  pending: boolean;
  usageFetching: boolean;
  heldResponses: number;
  lastError: string;
  session: Session;
  audioRequests: { enabled: boolean; mode?: AudioInputMode }[];
  audioBindings: AudioBindings;
  syncRequests: number;
  quotaRequests: boolean[];
  qoderRequests: string[];
  providers: ProviderProfile[];
};
declare global {
  interface Window {
    modelReasoningSmoke: {
      snapshot: () => Snapshot;
      respond: (options: { hold?: boolean; failNext?: boolean }) => void;
      release: () => void;
      releaseUsage: () => void;
      releaseSync: () => void;
      removeProfile: (id: string) => Promise<void>;
      setTheme: (theme: "light" | "dark") => void;
      update: (patch: { provider: string; model: string; reasoningEffort: string }) => Promise<Session | null>;
    };
  }
}

function Fixture() {
  const [draftModel, setDraftModel] = useState(initialModel);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const sessionQuery = useQuery<Session>({
    queryKey: queryKeys.session(initialSession.id),
    queryFn: async () => serverSession,
    enabled: false,
  });
  const settings = useSessionModelSettings("fixture-token", initialSession.id);
  const usageQuery = useQuery({
    queryKey: queryKeys.sessionUsage(initialSession.id),
    initialData: 0,
    enabled: mode === "session-slow-usage",
    queryFn: () => slowUsage,
  });
  const audioBindingsQuery = useQuery<{ bindings: AudioBindings }>({
    queryKey: queryKeys.audioBindings(),
    queryFn: async () => ({ bindings: serverAudioBindings }),
    enabled: false,
  });
  const update = (patch: { provider: string; model: string; reasoningEffort: string }) =>
    settings.update(patch).catch((error) => {
      lastError = String(error);
      return null;
    });
  const currentSession = sessionQuery.data || initialSession;
  const currentModel = sessionMode ? currentSession : draftModel;
  const modelKey = `${currentModel.provider}:${currentModel.model}`;
  const preferences = useReasoningEffortPreferenceStore((state) => state.byModel);
  const reasoningValue = sessionMode
    ? currentSession.reasoningModelKey === modelKey ? currentSession.reasoningEffort || "" : ""
    : preferences[modelKey] || "";

  window.modelReasoningSmoke = {
    snapshot: () => ({
      selection: { provider: currentModel.provider, model: currentModel.model },
      preferences: useReasoningEffortPreferenceStore.getState().byModel,
      patches,
      reasoningChanges,
      pending: settings.pending,
      usageFetching: usageQuery.isFetching,
      heldResponses: heldResponses.length,
      lastError,
      session: queryClient.getQueryData<Session>(queryKeys.session(initialSession.id))!,
      audioRequests,
      audioBindings: queryClient.getQueryData<{ bindings: AudioBindings }>(queryKeys.audioBindings())!.bindings,
      syncRequests,
      quotaRequests: [...quotaRequests],
      qoderRequests: [...qoderRequests],
      providers: queryClient.getQueryData<{ providers: ProviderProfile[] }>(queryKeys.providers())!.providers,
    }),
    respond: (options) => {
      holdResponses = options.hold || false;
      failNextResponse = options.failNext || false;
    },
    release: () => heldResponses.shift()?.(),
    releaseUsage,
    releaseSync: () => heldSyncResponses.shift()?.(),
    removeProfile: async (id) => {
      serverProviders = serverProviders.filter((profile) => profile.id !== id);
      await queryClient.invalidateQueries({ queryKey: queryKeys.providers() });
    },
    update,
    setTheme: applyTheme,
  };

  const onReasoningChange = (selection: ResolvedModelSelection, effort: string) => {
    const selectedKey = `${selection.provider}:${selection.model}`;
    reasoningChanges.push({ modelKey: selectedKey, effort });
    if (sessionMode) {
      void update({
        provider: selection.provider,
        model: selection.model,
        reasoningEffort: effort,
      });
    } else {
      useReasoningEffortPreferenceStore.getState().setForModel(selectedKey, effort);
    }
  };

  return (
    <>
      {mode === "palette" ? (
        <div className="grid grid-cols-3 gap-5 p-6">
          {[
            ["low", "medium", "high"],
            ["low", "medium", "high", "max"],
            ["low", "medium", "high", "xhigh", "max"],
          ].map((options) => (
            <section key={options.length} className="space-y-3">
              <h2>{options.length} levels</h2>
              {options.map((value) => (
                <div key={value} data-effort-example={`${options.length}-${value}`} className="rounded-xl border bg-popover p-4">
                  <SteppedSlider options={options} value={value} onChange={() => {}} />
                </div>
              ))}
            </section>
          ))}
        </div>
      ) : null}
      <div style={{ display: "flex", gap: 48, padding: 24, paddingTop: mode === "palette" ? 0 : 360 }}>
        <div style={{ width: 340 }} className={orchestration ? "flex flex-col items-end" : undefined}>
          <textarea id="composer-a" ref={textareaRef} aria-label="Composer A" style={{ border: "1px solid", width: "100%" }} />
          <ModelReasoningPicker
            allowExecution={orchestration}
            allowLocalAgents={localAgentMode}
            token="fixture-token"
            session={sessionMode ? currentSession : undefined}
            value={sessionMode ? undefined : draftModel}
            reasoningValue={reasoningValue}
            onChange={setDraftModel}
            onReasoningChange={onReasoningChange}
            onAfterClose={() => requestAnimationFrame(() => textareaRef.current?.focus())}
          />
          {mode.startsWith("audio-") ? (
            <div id="audio-controls">
              <SessionAudioControls
                audioInputSupported={false}
                inputDisabled
                bindings={audioBindingsQuery.data?.bindings}
                token="fixture-token"
                sessionID={initialSession.id}
              />
            </div>
          ) : null}
        </div>
        <textarea id="composer-b" aria-label="Composer B" style={{ border: "1px solid", width: 260, height: 72 }} />
      </div>
    </>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <Fixture />
      </TooltipProvider>
    </QueryClientProvider>
  </StrictMode>,
);
