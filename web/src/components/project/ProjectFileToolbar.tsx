import type { ReactNode } from "react";
import { EditorToolbar } from "@/components/editor/EditorToolbar";

export function ProjectFileToolbar({ path, editingActions, actions }: {
  path: string;
  editingActions?: ReactNode;
  actions?: ReactNode;
}) {
  return <EditorToolbar className="pudding-project-file-toolbar" leading={editingActions} actions={actions}>
    <code title={path} className="min-w-0 cursor-text select-text truncate font-mono text-xs text-muted-foreground">{path}</code>
  </EditorToolbar>;
}
