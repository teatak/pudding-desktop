import { lazy, Suspense, useState, type ComponentProps } from "react";
import { Columns2 } from "@/components/icons";
import { Spinner } from "@/components/Spinner";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/i18n";

const MonacoDiffEditor = lazy(() => import("./MonacoDiffEditor").then(module => ({ default: module.MonacoDiffEditor })));

export function DiffViewer(props: ComponentProps<typeof MonacoDiffEditor>) {
  const { t } = useI18n();
  return <Suspense fallback={<div role="status" className="flex h-full items-center justify-center gap-2 text-sm text-muted-foreground"><Spinner />{t("common.loading")}</div>}>
    <MonacoDiffEditor {...props} />
  </Suspense>;
}

export function DiffViewToggle({ splitView, onToggle }: { splitView: boolean; onToggle: () => void }) {
  const { t } = useI18n();
  const label = t(splitView ? "project.gitDiffInline" : "project.gitDiffSplit");
  return <Button className="pudding-round-action" aria-label={label} aria-pressed={splitView} title={label} size="icon-sm" type="button" variant="ghost" onClick={onToggle}><Columns2 /></Button>;
}

export function DiffPanel(props: Omit<ComponentProps<typeof DiffViewer>, "splitView">) {
  const [splitView, setSplitView] = useState(false);
  return <div className="flex h-full min-h-0 min-w-0 flex-col overflow-hidden">
    <div className="flex h-8 shrink-0 justify-end border-b px-1"><DiffViewToggle splitView={splitView} onToggle={() => setSplitView(value => !value)} /></div>
    <div className="relative min-h-0 flex-1"><DiffViewer {...props} splitView={splitView} /></div>
  </div>;
}
