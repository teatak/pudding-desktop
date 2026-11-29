import { useMemo, useState } from "react";
import { FileCode2 } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useI18n } from "@/i18n";
import { unifiedDiffExcerpts } from "@/lib/unifiedDiff";
import { DiffViewer, DiffViewToggle } from "./DiffViewer";

export function UnifiedDiffViewer({ patch, truncated = false }: { patch: string; truncated?: boolean }) {
  const { t } = useI18n();
  const excerpts = useMemo(() => truncated ? [] : unifiedDiffExcerpts(patch), [patch, truncated]);
  const [index, setIndex] = useState(0);
  const [source, setSource] = useState(false);
  const [splitView, setSplitView] = useState(false);
  const selected = excerpts[index] ?? excerpts[0];
  const showSource = source || !selected;
  return <div className="flex h-full min-h-0 min-w-0 flex-col overflow-hidden">
    <div className="flex min-h-8 shrink-0 items-center gap-1 border-b px-1">
      {selected && !showSource ? <Select value={String(Math.min(index, excerpts.length - 1))} onValueChange={value => setIndex(Number(value))}>
        <SelectTrigger aria-label={t("diff.patchExcerpt")} className="h-7 min-w-0 flex-1 border-0 shadow-none"><SelectValue /></SelectTrigger>
        <SelectContent>{excerpts.map((excerpt, i) => <SelectItem key={i} value={String(i)}><span className="truncate font-mono text-xs">{excerpt.path} · {excerpt.range}</span></SelectItem>)}</SelectContent>
      </Select> : <span className="min-w-0 flex-1 truncate px-2 text-xs text-muted-foreground">{t("diff.patchSource")}</span>}
      {selected && <Button aria-label={t("diff.patchSource")} title={t("diff.patchSource")} aria-pressed={source} size="icon-sm" type="button" variant="ghost" onClick={() => setSource(value => !value)}><FileCode2 /></Button>}
      {!showSource && <DiffViewToggle splitView={splitView} onToggle={() => setSplitView(value => !value)} />}
    </div>
    <div className="relative min-h-0 flex-1">
      {showSource
        ? <DiffViewer path="changes.diff" oldValue={patch} newValue={patch} hideUnchangedRegions={false} />
        : <DiffViewer {...selected} splitView={splitView} hideUnchangedRegions={false} />}
    </div>
    <p className="shrink-0 border-t px-2 py-1 text-[11px] text-muted-foreground">{t(truncated ? "transcript.codeTruncated" : showSource ? "diff.patchSource" : "diff.patchExcerpt")}</p>
  </div>;
}
