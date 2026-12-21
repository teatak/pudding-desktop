import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";

import { listBrowserMCPSessions, listBuiltinTools, type BrowserMCPSession, type BuiltinTool } from "@/api/client";
import { queryKeys } from "@/api/queryKeys";
import { Spinner } from "@/components/Spinner";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/i18n";
import { SETTINGS_CONTENT_CLASS } from "./shared";

export function ToolsSettings({ token }: { token: string }) {
  const builtinToolsQuery = useQuery({
    queryKey: queryKeys.builtinTools(),
    queryFn: () => listBuiltinTools(token),
    enabled: Boolean(token),
    staleTime: Infinity,
  });
  const browserMCPQuery = useQuery({
    queryKey: queryKeys.browserMCPSessions(),
    queryFn: () => listBrowserMCPSessions(token),
    enabled: Boolean(token),
    refetchInterval: 2000,
  });
  const runtimeBuiltinTools = useMemo(
    () => uniqueBrowserTools(browserMCPQuery.data?.sessions || [], (name, pluginID) => !pluginID && name === "builtin_request_user_input"),
    [browserMCPQuery.data?.sessions],
  );
  const builtinTools = useMemo(
    () => mergeTools(builtinToolsQuery.data?.tools || [], runtimeBuiltinTools),
    [builtinToolsQuery.data?.tools, runtimeBuiltinTools],
  );
  return (
    <div className={SETTINGS_CONTENT_CLASS}>
      <BuiltinToolsPanel
        loading={builtinToolsQuery.isFetching || browserMCPQuery.isLoading}
        error={builtinToolsQuery.isError}
        tools={builtinTools}
        onRetry={() => void builtinToolsQuery.refetch()}
      />
    </div>
  );
}

function BuiltinToolsPanel({
  error,
  loading,
  onRetry,
  tools,
}: {
  error: boolean;
  loading: boolean;
  onRetry: () => void;
  tools: ToolInfo[];
}) {
  const { t } = useI18n();

  return (
    <section className="min-w-0">
      <h2 className="flex h-9 items-center gap-2 px-1 text-xs font-normal text-muted-foreground">
        <span>{`${t("settings.tools.builtin.title")} (${tools.length})`}</span>
        {loading ? <Spinner className="mr-2 size-4 text-muted-foreground" /> : null}
      </h2>
      <div className="mt-2 rounded-xl border bg-card">
        {error ? (
          <div className="p-3">
            <Alert variant="destructive">
              <AlertDescription className="grid gap-2">
                <span>{t("settings.tools.builtin.loadFailed")}</span>
                <Button size="sm" type="button" variant="outline" disabled={loading} aria-busy={loading} onClick={onRetry}>
                  {loading ? <Spinner /> : null}
                  {t("common.refresh")}
                </Button>
              </AlertDescription>
            </Alert>
          </div>
        ) : (
          <ToolList tools={tools} />
        )}
      </div>
    </section>
  );
}

function ToolList({ tools }: { tools: ToolInfo[] }) {
  const { t } = useI18n();
  if (tools.length === 0) {
    return <div className="px-3 py-3 text-sm text-muted-foreground">{t("settings.tools.builtin.empty")}</div>;
  }
  return (
    <div className="divide-y divide-border/70">
      {tools.map((tool) => (
        <ToolInfoRow key={tool.id} tool={tool} />
      ))}
    </div>
  );
}

type ToolInfo = {
  id: string;
  description?: string;
  capability?: "chat" | "work" | "code";
};

function uniqueBrowserTools(
  sessions: BrowserMCPSession[],
  matches: (name: string, pluginID: string | undefined) => boolean,
): ToolInfo[] {
  const seen = new Set<string>();
  const tools: ToolInfo[] = [];
  for (const session of sessions) {
    for (const tool of session.tools) {
      if (!matches(tool.name, tool.pluginID) || seen.has(tool.name)) {
        continue;
      }
      seen.add(tool.name);
      tools.push({
        id: tool.name,
        description: tool.description,
        capability: tool.capability,
      });
    }
  }
  return tools;
}

function mergeTools(staticTools: BuiltinTool[], runtimeTools: ToolInfo[]): ToolInfo[] {
  const merged = new Map<string, ToolInfo>();
  for (const tool of [...staticTools, ...runtimeTools]) {
    merged.set(tool.id, tool);
  }
  return Array.from(merged.values());
}

function ToolInfoRow({ tool }: { tool: ToolInfo }) {
  const { t } = useI18n();
  const capabilityLabel = tool.capability ? t(`mode.${tool.capability}`) : "";
  return (
    <div className="grid gap-1 px-3 py-3">
      <div className="flex min-w-0 items-center gap-2">
        <div className="min-w-0 break-all text-xs text-foreground">{tool.id}</div>
        {capabilityLabel ? (
          <span className="shrink-0 rounded-full border border-border/70 px-1.5 py-0.5 text-[10px] leading-none text-muted-foreground">
            {capabilityLabel}
          </span>
        ) : null}
      </div>
      <div className="line-clamp-2 text-xs leading-5 text-muted-foreground">
        {tool.description || t("settings.tools.builtin.noDescription")}
      </div>
    </div>
  );
}
