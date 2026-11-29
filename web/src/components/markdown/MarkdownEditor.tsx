import type { PageBlockHint, PageEditOperation } from "@/contracts/studio";
import type { ReactNode } from "react";
import type { NativePageContent } from "@/studio/NativePageControls";
import type { ProjectEditorSelection } from "../project/ProjectEditor";
import type { ProjectEditorReveal } from "../project/projectReveal";
import type { PageEditPreviews } from "@/studio/page/editPreview";

export type EditorEditState = { body: string; operations: PageEditOperation[]; previews?: PageEditPreviews; authorNames?: Record<string, string> };

export type MarkdownEditorProps = {
  visible?: boolean;
  title?: ReactNode;
  documentTitle?: string;
  toolbarLeading?: ReactNode;
  toolbarActions?: ReactNode;
  renderToolbar?: (editingActions: ReactNode) => ReactNode;
  editing?: EditorEditState;
  pageControls?: NativePageContent;
  path: string;
  reveal?: ProjectEditorReveal;
  value: string;
  blockHints?: PageBlockHint[];
  onChange: (value: string, title?: string, blockHints?: PageBlockHint[]) => void;
  onSave: () => void;
  onReferenceSelection?: (selection: ProjectEditorSelection) => void;
  onOpenLink: (href: string) => void;
  imageSource?: (path: string) => Promise<string | undefined>;
  onUploadImages?: (files: File[]) => Promise<string[]>;
};

// Project files and Studio Pages share editing, while each host owns persistence.
export { CrepeMarkdownEditor as MarkdownEditor } from "./CrepeMarkdownEditor";
