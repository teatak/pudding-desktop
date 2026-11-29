import type { StudioItem } from "@/contracts/studio";
import type { WidgetBuildResult } from "@/contracts/widget";
import type { LocalWidgetSource } from "@/lib/desktopBridge";

type Draft = { draftHash: string; files: string[] };
export type WidgetDevelopmentOperations = {
  prepare: (source: LocalWidgetSource) => Promise<StudioItem>;
  draft: (id: string) => Promise<Draft>;
  write: (id: string, path: string, content: string | null, hash: string) => Promise<Draft>;
  commit: (id: string, hash: string) => Promise<StudioItem>;
  build: (id: string, hash: string) => Promise<WidgetBuildResult>;
  activate: (item: StudioItem) => Promise<StudioItem>;
  select: (id: string, hash: string) => Promise<unknown>;
  applied: (item: StudioItem, build: WidgetBuildResult, selection: unknown) => void;
};

// One complete source snapshot is committed at a time. Obsolete builds never
// activate. Each retry rewrites the full draft, including removals, so partial
// writes from a superseded save cannot leak into the next source revision.
export async function synchronizeLocalWidget(source: LocalWidgetSource, api: WidgetDevelopmentOperations, current: () => boolean) {
  let item = await api.prepare(source);
  if (!current()) return;
  let draft = await api.draft(item.id);
  for (const name of [...draft.files.filter(name => !Object.hasOwn(source.files, name)), ...Object.keys(source.files).sort()]) {
    if (!current()) return;
    draft = await api.write(item.id, name, source.files[name] ?? null, draft.draftHash);
  }
  if (!current()) return;
  item = await api.commit(item.id, draft.draftHash);
  if (!current()) return;
  const built = await api.build(item.id, item.headRevision);
  if (!current()) return;
  if (!built.ok) throw new Error(built.diagnostics.map(d => `${d.file || ""}${d.line ? `:${d.line}` : ""} ${d.message}`.trim()).join("\n"));
  if (item.activeRevision !== item.headRevision) item = await api.activate(item);
  // Once activation commits, finish selecting that valid revision even if a
  // newer save arrives. It remains the last working view if the next build fails.
  const selection = await api.select(item.id, item.activeRevision);
  api.applied(item, built, selection);
}
