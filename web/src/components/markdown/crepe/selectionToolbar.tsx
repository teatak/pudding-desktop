import { createRoot, type Root } from "react-dom/client";
import { flip, offset, shift, size } from "@floating-ui/dom";
import { commandsCtx } from "@milkdown/kit/core";
import type { Ctx } from "@milkdown/kit/ctx";
import { toggleLinkCommand } from "@milkdown/kit/component/link-tooltip";
import { TooltipProvider } from "@milkdown/kit/plugin/tooltip";
import {
  emphasisSchema, inlineCodeSchema, isMarkSelectedCommand, linkSchema, strongSchema,
  toggleEmphasisCommand, toggleInlineCodeCommand, toggleStrongCommand,
} from "@milkdown/kit/preset/commonmark";
import { strikethroughSchema, toggleStrikethroughCommand } from "@milkdown/kit/preset/gfm";
import { TextSelection, type EditorState, type PluginView, type Selection } from "@milkdown/kit/prose/state";
import type { Node as ProseMirrorNode } from "@milkdown/kit/prose/model";
import type { EditorView } from "@milkdown/kit/prose/view";
import {
  Bold, Italic, Strikethrough, Code2, Link, MessageSquarePlus, ChevronDown, Check,
  FileText, Heading1, Heading2, Heading3, Heading4, Heading5, Heading6,
  List, ListOrdered, ListChecks, Quote, Braces, type LucideIcon,
} from "@/components/icons";
import { DropdownMenu, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { AppDropdownMenuContent, AppDropdownMenuItem, AppDropdownMenuLabel, AppDropdownMenuSeparator } from "@/components/AppMenu";
import { floatingSurfaceClassName } from "@/lib/floatingStyles";
import { referenceSelectionShortcut, shortcutKeycapClassName } from "@/lib/keyboardShortcuts";
import { blockFormats, currentBlockFormat, blockFormatLabel, blockFormatTransaction, type BlockFormat } from "./blockFormatting";

const blockIcons: Record<BlockFormat, LucideIcon> = {
  paragraph: FileText, h1: Heading1, h2: Heading2, h3: Heading3, h4: Heading4, h5: Heading5, h6: Heading6,
  bulletList: List, orderedList: ListOrdered, taskList: ListChecks, blockquote: Quote, codeBlock: Braces,
};
const inlineActions = [
  { key: "bold", Icon: Bold, run: (ctx: Ctx) => ctx.get(commandsCtx).call(toggleStrongCommand.key), schema: strongSchema },
  { key: "italic", Icon: Italic, run: (ctx: Ctx) => ctx.get(commandsCtx).call(toggleEmphasisCommand.key), schema: emphasisSchema },
  { key: "strike", Icon: Strikethrough, run: (ctx: Ctx) => ctx.get(commandsCtx).call(toggleStrikethroughCommand.key), schema: strikethroughSchema },
  { key: "code", Icon: Code2, run: (ctx: Ctx) => ctx.get(commandsCtx).call(toggleInlineCodeCommand.key), schema: inlineCodeSchema },
  { key: "link", Icon: Link, run: (ctx: Ctx) => ctx.get(commandsCtx).call(toggleLinkCommand.key), schema: linkSchema },
] as const;

type Options = {
  t: (key: string) => string;
  visible: () => boolean;
  hasReference: () => boolean;
  canReference: () => boolean;
  reference: () => void;
  cancelled: () => void;
};

/** Milkdown still owns selection/positioning and editing. Only its default
 * toolbar UI is replaced, so Pudding can reuse its text action and AppMenu. */
export class SelectionToolbarView implements PluginView {
  readonly element = document.createElement("div");
  private readonly react: Root;
  private readonly provider: TooltipProvider;
  private readonly popup = { current: null as HTMLDivElement | null };
  private open = false;
  private disposed = false;
  private restoreFocus = false;
  private captured?: { doc: ProseMirrorNode; selection: Selection };
  private available = new Set<BlockFormat>();
  private hiddenAt?: { doc: ProseMirrorNode; selection: Selection };

  constructor(private ctx: Ctx, private view: EditorView, private options: Options) {
    this.element.className = `milkdown-toolbar pudding-crepe-selection-toolbar ${floatingSurfaceClassName}`;
    this.element.setAttribute("data-project-selection-actions", "");
    this.react = createRoot(this.element);
    const root = view.dom.closest<HTMLElement>(".pudding-crepe-editor") ?? view.dom.parentElement!;
    const boundary = root.querySelector<HTMLElement>(".pudding-editor-viewport") ?? root;
    const overflow = { boundary, padding: 8 };
    this.provider = new TooltipProvider({
      content: this.element, debounce: 20,
      // Outside the page's CSS zoom, so the toolbar and its portaled menu share
      // viewport coordinates at every Page zoom level.
      root,
      floatingUIOptions: {
        strategy: "fixed",
        // Keep selection actions within their pane, clear of adjacent chat UI.
        middleware: [offset(8), flip(overflow), shift({ ...overflow, crossAxis: true }), size({
          ...overflow,
          apply: ({ availableWidth, elements }) => {
            elements.floating.style.maxWidth = `${Math.max(0, availableWidth)}px`;
          },
        })],
      },
      shouldShow: (view) => {
        const { doc, selection } = view.state;
        if (this.hiddenAt?.doc === doc && this.hiddenAt.selection.eq(selection)) return false;
        if (!options.visible() || !view.editable || !(selection instanceof TextSelection)
          || selection.empty || !doc.textBetween(selection.from, selection.to)) return false;
        const active = (view.dom.getRootNode() as Document | ShadowRoot).activeElement;
        return view.hasFocus() || (active !== null && (this.contains(active) || view.dom.contains(active)));
      },
    });
    this.provider.onShow = () => this.render();
    this.provider.onHide = () => {
      this.open = false; this.captured = undefined; this.restoreFocus = false;
      this.render();
    };
    this.update(view);
  }

  contains = (target: Node) => this.element.contains(target) || !!this.popup.current?.contains(target);

  private focusEditor = () => {
    if (!this.disposed && this.options.visible() && this.view.editable) this.view.focus();
  };

  private setOpen = (open: boolean) => {
    if (this.disposed) return;
    this.open = open;
    if (open) {
      this.restoreFocus = false;
      this.captured = { doc: this.view.state.doc, selection: this.view.state.selection };
      this.available = new Set(blockFormats.filter((format) => blockFormatTransaction(this.view.state, format) !== undefined));
    } else this.captured = undefined;
    this.render();
  };

  private changeBlock = (format: BlockFormat) => {
    const { state } = this.view;
    const captured = this.captured;
    if (!captured || captured.doc !== state.doc || !captured.selection.eq(state.selection)
      || !this.options.visible() || !this.view.editable) {
      this.hide(); this.options.cancelled(); return;
    }
    const tr = blockFormatTransaction(state, format);
    // Close before dispatch: the doc update must not close a newly opened menu
    // or reset its focus flag in a reentrant plugin update.
    this.open = false; this.captured = undefined;
    if (tr?.docChanged) this.view.dispatch(tr);
    this.restoreFocus = true;
    this.render();
    this.focusEditor();
  };

  private render() {
    if (this.disposed) return;
    const { t } = this.options;
    const current = currentBlockFormat(this.view.state);
    const commands = this.ctx.get(commandsCtx);
    this.react.render(<div className="pudding-crepe-toolbar-items" role="toolbar" aria-label={t("editor.formatting")}>
      {this.options.hasReference() && <>
        <button type="button" data-toolbar-item="reference" data-project-selection-action
          className="pudding-round-action pudding-crepe-reference" aria-keyshortcuts={referenceSelectionShortcut().aria} aria-label={t("project.browserReferenceSelectionShort")}
          disabled={!this.options.canReference()} onMouseDown={(event) => event.preventDefault()}
          onClick={() => this.options.reference()}>
          <MessageSquarePlus aria-hidden="true" className="size-4" />
          <span>{t("project.browserReferenceSelectionShort")}</span>
          <kbd className={`${shortcutKeycapClassName} ml-1`}>{referenceSelectionShortcut().label}</kbd>
        </button>
        <span className="divider" role="separator" aria-orientation="vertical" />
      </>}
      <DropdownMenu modal={false} open={this.open} onOpenChange={this.setOpen}>
        <DropdownMenuTrigger asChild>
          <button type="button" data-toolbar-item="block-type" className="pudding-round-action pudding-crepe-block-type" aria-label={t("editor.blockType")}>
            <span>{blockFormatLabel(current, t)}</span><ChevronDown aria-hidden="true" className="size-3.5" />
          </button>
        </DropdownMenuTrigger>
        <AppDropdownMenuContent ref={this.popup} align="start" sideOffset={6} data-crepe-block-format-menu
          onCloseAutoFocus={(event) => { event.preventDefault(); if (this.restoreFocus) this.focusEditor(); this.restoreFocus = false; }}
          onEscapeKeyDown={() => { this.restoreFocus = true; }}>
          <AppDropdownMenuLabel>{t("editor.blockType")}</AppDropdownMenuLabel>
          {blockFormats.map((format) => {
            const Icon = blockIcons[format];
            return <span key={format} className="contents">
              {(format === "bulletList" || format === "blockquote") && <AppDropdownMenuSeparator />}
              <AppDropdownMenuItem disabled={!this.available.has(format)} data-block-format={format}
                data-active={current === format || undefined} onSelect={() => this.changeBlock(format)}>
                <Icon aria-hidden="true" className="size-3.5" /><span className="flex-1">{blockFormatLabel(format, t)}</span>
                {current === format && <Check aria-hidden="true" className="size-3.5" />}
              </AppDropdownMenuItem>
            </span>;
          })}
        </AppDropdownMenuContent>
      </DropdownMenu>
      <span className="divider" role="separator" aria-orientation="vertical" />
      {inlineActions.map(({ key, Icon, run, schema }) => <button key={key} type="button" className="pudding-round-action" data-toolbar-item={key === "strike" ? "strikethrough" : key}
        aria-label={t(`editor.${key}`)} aria-pressed={commands.call(isMarkSelectedCommand.key, schema.type(this.ctx))}
        onMouseDown={(event) => event.preventDefault()} onClick={() => {
          if (!this.options.visible() || !this.view.editable) return;
          run(this.ctx);
          if (key !== "link") this.focusEditor();
        }}><Icon aria-hidden="true" className="size-4" /></button>)}
    </div>);
  }

  update = (view: EditorView, previous?: EditorState) => {
    this.view = view;
    if (this.disposed) return;
    if (!this.options.visible() || !view.editable) { this.hide(); return; }
    if (this.captured && (this.captured.doc !== view.state.doc || !this.captured.selection.eq(view.state.selection))) {
      this.open = false; this.captured = undefined; this.restoreFocus = false;
    }
    const changed = !previous || !previous.doc.eq(view.state.doc) || !previous.selection.eq(view.state.selection);
    if (changed && (this.element.dataset.show === "true" || this.open)) this.render();
    this.provider.update(view, previous);
  };

  hide = () => {
    if (this.disposed) return;
    this.hiddenAt = { doc: this.view.state.doc, selection: this.view.state.selection };
    if (!this.open && this.element.dataset.show === "false") return;
    this.open = false; this.captured = undefined; this.restoreFocus = false;
    this.provider.hide();
    this.render();
  };

  destroy = () => {
    if (this.disposed) return;
    this.disposed = true;
    this.provider.destroy();
    this.element.dataset.show = "false";
    // A host React effect can dispose Milkdown. Unmount this independent React
    // root after that effect finishes, rather than during another root's commit.
    queueMicrotask(() => { this.react.unmount(); this.element.remove(); });
  };
}
