import { Component, lazy, Suspense, type ReactNode } from "react";
import { useI18n } from "@/i18n";
import type { MarkdownEditorProps } from "./MarkdownEditor";

const StudioMarkdownEditor = lazy(() => import("./crepe/StudioMarkdownEditor"));

class EditorBoundary extends Component<{ children: ReactNode; fallback: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(error: unknown) { console.error("Markdown editor module failed", error); }
  render() { return this.state.failed ? this.props.fallback : this.props.children; }
}

// The host provides Markdown snapshots and save/reference/resource callbacks.
export function CrepeMarkdownEditor(props: MarkdownEditorProps) {
  const { t } = useI18n();
  return <EditorBoundary key={props.path} fallback={<div role="alert" className="p-6 text-sm">{t("editor.loadFailed")}</div>}>
    <Suspense fallback={<div role="status" className="p-6 text-sm text-muted-foreground">{t("editor.loading")}</div>}>
      <StudioMarkdownEditor key={props.path} {...props} />
    </Suspense>
  </EditorBoundary>;
}
