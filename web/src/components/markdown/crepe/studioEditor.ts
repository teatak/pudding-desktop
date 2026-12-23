import { languages } from "@codemirror/language-data";
import { EditorView as CodeView } from "@codemirror/view";
import { CrepeBuilder } from "@milkdown/crepe/builder";
import { blockEdit } from "@milkdown/crepe/feature/block-edit";
import { codeMirror } from "@milkdown/crepe/feature/code-mirror";
import { cursor } from "@milkdown/crepe/feature/cursor";
import { linkTooltip } from "@milkdown/crepe/feature/link-tooltip";
import { listItem } from "@milkdown/crepe/feature/list-item";
import { table } from "@milkdown/crepe/feature/table";
import { crepeIcons } from "./crepeIcons";
import { SelectionToolbarView } from "./selectionToolbar";
import { EditorStatus, EditorViewReady, editorViewCtx, editorViewOptionsCtx, remarkCtx, schemaCtx, serializerCtx } from "@milkdown/kit/core";
import { imageSchema } from "@milkdown/kit/preset/commonmark";
import { DOMSerializer, Fragment, Slice, type Mark, type Node as ProseMirrorNode } from "@milkdown/kit/prose/model";
import { undo, redo } from "@milkdown/kit/prose/history";
import { EditorState, Plugin, Selection, TextSelection } from "@milkdown/kit/prose/state";
import { Decoration, DecorationSet, type EditorView } from "@milkdown/kit/prose/view";
import { $prose, $view } from "@milkdown/kit/utils";
import type { MarkdownEditorProps } from "../MarkdownEditor";
import { renderDiagram } from "../renderDiagram";
import { createCodeMirrorExtensions, outerCodeBlock } from "./codeMirror";
import { codeTheme } from "./codeTheme";
import { createEditingOperationsPlugin, documentEditDecorations, externalDocumentUpdate } from "./editOperations";
import { dropSelection } from "./dropSelection";
import { imageView } from "./imageView";
import { codeFindExtension, createFindPlugin, StudioFind } from "./find";
import { createCrepeKeyboard } from "./keyboard";
import { guardListSelection } from "./listSelection";
import { resolveMarkdownLink } from "@/lib/markdownLinks";
import { MarkdownSource, markdownSourcePlugins, selectionOffset } from "./markdownSource";

type Options = {
  root: HTMLElement;
  props: () => MarkdownEditorProps;
  t: (key: string) => string;
  changed: () => void;
  failed: (error: unknown) => void;
  notify: (message: string, locked?: boolean) => void;
  pickImages: () => void;
};


// The editor clears native file URLs from navigable hrefs. Only a recognized
// local destination is passed to the app's permission-aware click handler.
function localLinkDestination(raw: unknown) {
  if (typeof raw !== "string") return "";
  const link = resolveMarkdownLink(raw);
  return link.kind === "browser-file" || link.kind === "file" ? raw : "";
}

function sameBlock(a: ProseMirrorNode, b: ProseMirrorNode) {
  if (a.type !== b.type || a.childCount !== b.childCount) return false;
  const attrs = Object.hasOwn(a.attrs, "sourceID") ? { ...b.attrs, sourceID: a.attrs.sourceID } : b.attrs;
  if (!a.hasMarkup(b.type, attrs, b.marks)) return false;
  if (a.isText) return a.text === b.text;
  for (let i = 0; i < a.childCount; i++) if (!sameBlock(a.child(i), b.child(i))) return false;
  return true;
}

function textInsertionMarks(doc: ProseMirrorNode, from: number, to: number, storedMarks?: readonly Mark[] | null) {
  const $from = doc.resolve(from), $to = doc.resolve(to);
  if (from === to) return storedMarks ?? $from.marks();
  // marksAcross describes marks after deletion, so a code span's closed end
  // drops inlineCode. Replacing code must instead inspect the selected text.
  const marks = ($from.marksAcross($to) ?? []).filter(mark => mark.type.name !== "inlineCode");
  if (!$from.sameParent($to)) return marks;
  let code: Mark | undefined, entirelyCode = true;
  doc.nodesBetween(from, to, node => {
    if (!node.isInline) return;
    const mark = node.marks.find(mark => mark.type.name === "inlineCode");
    if (!node.isText || !mark || (code && !code.eq(mark))) entirelyCode = false;
    else code = mark;
  });
  return entirelyCode && code ? code.addToSet(marks) : marks;
}

/** The Studio editor contains only Markdown body blocks. Crepe owns editing;
 * this bridge owns synchronous snapshots, source fidelity, and host actions. */
export class StudioEditor {
  readonly crepe: CrepeBuilder;
  view!: EditorView;
  source!: MarkdownSource;
  private text = "";
  private blockHints: MarkdownEditorProps["blockHints"];
  private ready = false;
  private disposed = false;
  private suppress = false;
  private creating?: Promise<this>;
  private syncTimer?: ReturnType<typeof setTimeout>;
  private previewSerial = 0;
  private previewTimers = new Set<ReturnType<typeof setTimeout>>();
  private imageInsertion?: { doc: ProseMirrorNode; from: number; to: number };
  private finder?: StudioFind;
  private toolbarView?: SelectionToolbarView;

  constructor(private options: Options) {
    const { root, t } = options;
    const guard = createEditingOperationsPlugin(() => ({
      source: this.source, edits: options.props().editing, visible: options.props().visible,
      renderPreview: (text) => this.crepe.editor.action(ctx => {
        const source = new MarkdownSource(ctx.get(schemaCtx), ctx.get(serializerCtx), ctx.get(remarkCtx));
        const doc = source.parse(text);
        const serializer = DOMSerializer.fromSchema(source.schema);
        // Preview never loads URLs or mounts interactive code/image node views.
        const safe = new DOMSerializer({ ...serializer.nodes,
          image: node => ["span", {}, node.attrs.alt || "[image]"],
          "image-block": node => ["span", {}, node.attrs.alt || "[image]"],
        }, { ...serializer.marks, link: () => ["span", 0] });
        return safe.serializeFragment(doc.content) as DocumentFragment;
      }),
      blocked: () => options.notify(t("editor.rangeLocked"), true),
    }));
    this.crepe = new CrepeBuilder({ root })
      .addFeature(cursor, { virtual: false })
      .addFeature(listItem, {
        bulletIcon: crepeIcons.bullet,
        checkBoxCheckedIcon: crepeIcons.checkBoxChecked, checkBoxUncheckedIcon: crepeIcons.checkBoxUnchecked,
      })
      .addFeature(linkTooltip, {
        linkIcon: crepeIcons.copy, editButton: crepeIcons.edit,
        removeButton: crepeIcons.remove, confirmButton: crepeIcons.confirm,
        inputPlaceholder: t("editor.linkURL"),
        onCopyLink: (link) => { void navigator.clipboard.writeText(link).catch(() => undefined); },
      })
      .addFeature(table, {
        addRowIcon: crepeIcons.addRow, addColIcon: crepeIcons.addColumn,
        deleteRowIcon: crepeIcons.deleteRow, deleteColIcon: crepeIcons.deleteColumn,
        alignLeftIcon: crepeIcons.alignLeft, alignCenterIcon: crepeIcons.alignCenter, alignRightIcon: crepeIcons.alignRight,
        colDragHandleIcon: crepeIcons.colDrag, rowDragHandleIcon: crepeIcons.rowDrag,
      })
      .addFeature(codeMirror, {
        expandIcon: crepeIcons.chevron, searchIcon: crepeIcons.search,
        clearSearchIcon: crepeIcons.clear, copyIcon: crepeIcons.copy,
        previewToggleIcon: (previewOnly) => previewOnly ? crepeIcons.editCode : crepeIcons.hideCode,
        languages, theme: codeTheme,
        extensions: [codeFindExtension, ...createCodeMirrorExtensions({
          getProseView: () => this.ready ? this.view : undefined,
          allowChange: (tr, state) => guard.spec.filterTransaction!.call(guard, tr, state),
        })],
        searchPlaceholder: t("editor.searchLanguage"), noResultText: t("editor.noLanguage"),
        copyText: t("common.copy"), previewLabel: t("editor.preview"),
        previewLoading: t("editor.loading"), previewOnlyByDefault: false,
        previewToggleText: (previewOnly) => t(previewOnly ? "editor.editCode" : "editor.hideCode"),
        renderPreview: (language, content, apply) => this.preview(language, content, apply),
      })
      .addFeature(blockEdit, {
        handleAddIcon: crepeIcons.add, handleDragIcon: crepeIcons.drag,
        blockHandle: { getOffset: () => 8 },
        textGroup: {
          label: t("editor.blockType"), text: { label: t("editor.paragraph"), icon: crepeIcons.text },
          h1: { label: `${t("editor.heading")} 1`, icon: crepeIcons.h1 }, h2: { label: `${t("editor.heading")} 2`, icon: crepeIcons.h2 },
          h3: { label: `${t("editor.heading")} 3`, icon: crepeIcons.h3 }, h4: { label: `${t("editor.heading")} 4`, icon: crepeIcons.h4 },
          h5: { label: `${t("editor.heading")} 5`, icon: crepeIcons.h5 }, h6: { label: `${t("editor.heading")} 6`, icon: crepeIcons.h6 },
          quote: { label: t("editor.blockquote"), icon: crepeIcons.quote }, divider: { label: t("editor.divider"), icon: crepeIcons.divider },
        },
        listGroup: {
          label: t("editor.lists"), bulletList: { label: t("editor.bulletList"), icon: crepeIcons.bulletList },
          orderedList: { label: t("editor.orderedList"), icon: crepeIcons.orderedList }, taskList: { label: t("editor.taskList"), icon: crepeIcons.taskList },
        },
        advancedGroup: {
          label: t("editor.insertBlock"), image: null, math: null,
          codeBlock: { label: t("editor.codeBlock"), icon: crepeIcons.codeBlock }, table: { label: t("editor.table"), icon: crepeIcons.table },
        },
        buildMenu: (builder) => {
          if (options.props().onUploadImages) builder.getGroup("advanced").addItem("pudding-image", {
            label: t("editor.image"), icon: crepeIcons.image,
            onRun: () => {
              const { $from } = this.view.state.selection;
              if ($from.parent.textContent.startsWith("/")) this.view.dispatch(this.view.state.tr.delete($from.start(), $from.end()));
              this.pickImages();
            },
          });
        },
      });

    this.crepe.editor
      .config((ctx) => {
        ctx.update(editorViewOptionsCtx, (config) => ({
          ...config,
          attributes: { class: "pudding-crepe-content pudding-page-typography", "aria-label": t("project.browserMarkdownEditor"), spellcheck: "false" },
          dragCopies: (event) => event.altKey || event.ctrlKey,
          handlePaste: (_view, event) => {
            event.preventDefault();
            this.syncSelection();
            const files = Array.from(event.clipboardData?.files ?? []).filter((file) => file.type.startsWith("image/"));
            if (files.length) { if (options.props().onUploadImages) void this.uploadImages(files); }
            else this.insert(event.clipboardData?.getData("text/plain") ?? "");
            return true;
          },
          handleDrop: (view, event) => {
            const pos = view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos;
            event.preventDefault();
            if (pos === undefined) return true;
            if (view.dragging) return dropSelection(view, this.source, pos, event.altKey || event.ctrlKey);
            const files = Array.from(event.dataTransfer?.files ?? []).filter((file) => file.type.startsWith("image/"));
            if (files.length) { if (options.props().onUploadImages) void this.uploadImages(files, pos); }
            else this.insert(event.dataTransfer?.getData("text/plain") ?? "", pos);
            return true;
          },
          handleClick: (view, _pos, event) => {
            const anchor = (event.target as Element)?.closest("a");
            if (!anchor) return false;
            event.preventDefault();
            const href = anchor.getAttribute("href") || localLinkDestination(
              view.state.doc.nodeAt(view.posAtDOM(anchor, 0))?.marks.find(mark => mark.type.name === "link")?.attrs.href,
            );
            if (href) options.props().onOpenLink(href);
            return true;
          },
          handleDOMEvents: {
            dragstart: () => {
              this.syncSelection();
              return false;
            },
            dragover: (view, event) => {
              if (view.dragging && event.dataTransfer) event.dataTransfer.dropEffect = event.altKey || event.ctrlKey ? "copy" : "move";
              return false;
            },
            copy: (_view, event) => this.copy(event, false),
            cut: (_view, event) => this.copy(event, true),
          },
        }));
      })
      .use([
        $prose((ctx) => new Plugin({
          view: (view) => (this.toolbarView = new SelectionToolbarView(ctx, view, {
            t, visible: () => options.props().visible !== false,
            hasReference: () => !!options.props().onReferenceSelection,
            canReference: () => !!this.referenceRange(), reference: () => this.referenceSelection(),
            cancelled: () => options.notify(t("editor.insertCanceled")),
          })),
        })),
        ...markdownSourcePlugins,
        $view(imageSchema.node, () => (node) => imageView(node, async (path) => options.props().imageSource?.(path))),
        $prose(() => guard),
        $prose(createFindPlugin),
        $prose(() => new Plugin({
          props: {
            decorations: (state) => {
              const decorations: Decoration[] = [];
              const { selection } = state;
              const { $from } = selection;
              if (selection.empty && $from.depth === 1 && $from.parent.type.name === "paragraph" && !$from.parent.content.size)
                decorations.push(Decoration.node($from.before(), $from.after(), { "data-placeholder": t("editor.placeholder"), class: "crepe-placeholder" }));
              return DecorationSet.create(state.doc, decorations);
            },
          },
          view: () => ({ update: (view, previous) => {
            if (!this.ready || this.disposed) return;
            if (!view.state.doc.eq(previous.doc)) this.flush();
            this.finder?.update();
            if (!view.state.doc.eq(previous.doc) || !view.state.selection.eq(previous.selection)) options.changed();
          } }),
        })),
      ]);
  }

  create() {
    this.creating = (async () => {
      await this.crepe.create();
      if (this.disposed) return this;
      this.crepe.editor.action((ctx) => {
        this.view = ctx.get(editorViewCtx);
        guardListSelection(this.view);
        this.source = new MarkdownSource(ctx.get(schemaCtx), ctx.get(serializerCtx), ctx.get(remarkCtx));
      });
      const props = this.options.props();
      this.text = props.value;
      const doc = this.source.parse(this.text, props.blockHints);
      // Initialization has no undo item and must not publish a normalized body.
      this.view.updateState(EditorState.create({ schema: doc.type.schema, doc,
        plugins: [createCrepeKeyboard(), ...this.view.state.plugins],
      }));
      this.source.bind(this.view.state.doc);
      this.blockHints=this.source.identities(this.view.state.doc);
      this.ready = true;
      this.finder = new StudioFind(this.view, () => this.options.props().pageControls);
      this.refresh();
      this.options.root.addEventListener("keydown", this.keydown, true);
      this.options.root.addEventListener("paste", this.codePaste, true);
      this.options.root.addEventListener("drop", this.codeDrop, true);
      this.options.root.addEventListener("dragstart", this.codeDragStart, true);
      this.options.root.addEventListener("click", this.previewLinkClick, true);
      this.options.root.addEventListener("auxclick", this.previewLinkClick, true);
      document.addEventListener("focusin", this.focusin);
      return this;
    })();
    return this.creating;
  }

  flush() {
    if (!this.ready || this.disposed || this.suppress) return;
    try {
      const value = this.source.serialize(this.view.state.doc);
      const hints=this.source.identities(this.view.state.doc);
      const identitiesChanged=this.blockHints?.length!==hints.length || hints.some((h,i)=>h.id!==this.blockHints?.[i].id || h.from!==this.blockHints?.[i].from || h.to!==this.blockHints?.[i].to);
      if (value !== this.text || identitiesChanged) {
        this.text = value;this.blockHints=hints;
        this.options.props().onChange(value, undefined, hints);
      }
    } catch (error) { this.options.failed(error); }
  }

  sync() {
    if (!this.ready || this.disposed) return;
    clearTimeout(this.syncTimer);
    const props = this.options.props();
    if (props.value === this.text) {
      if(props.blockHints) {
        const transaction=this.source.alignIdentities(this.view.state,props.blockHints);
        if(transaction) {this.suppress=true;try {this.view.dispatch(transaction);} finally {this.suppress=false;}}
      }
      this.blockHints=this.source.identities(this.view.state.doc);
      return;
    }
    if (this.view.composing) { this.syncTimer = setTimeout(() => this.sync(), 50); return; }
    try {
      const next = this.crepe.editor.action((ctx) => new MarkdownSource(ctx.get(schemaCtx), ctx.get(serializerCtx), ctx.get(remarkCtx)));
      const doc = next.parse(props.value, props.blockHints);
      const current = this.view.state.doc;
      let first = 0, last = 0, start = 0, oldEnd = current.content.size;
      while (first < Math.min(doc.childCount, current.childCount) && sameBlock(current.child(first), doc.child(first))) {
        next.retain(doc.child(first), current.child(first));
        start += current.child(first).nodeSize; first++;
      }
      while (last < Math.min(doc.childCount, current.childCount) - first
        && sameBlock(current.child(current.childCount - last - 1), doc.child(doc.childCount - last - 1))) {
        next.retain(doc.child(doc.childCount - last - 1), current.child(current.childCount - last - 1));
        oldEnd -= current.child(current.childCount - last - 1).nodeSize; last++;
      }
      const middle: ProseMirrorNode[] = [];
      for (let i = first; i < doc.childCount - last; i++) middle.push(doc.child(i));
      this.suppress = true;
      this.text = props.value; this.source = next;
      if (start !== oldEnd || middle.length) this.view.dispatch(this.view.state.tr
        .replaceWith(start, oldEnd, Fragment.fromArray(middle)).setMeta("addToHistory", false).setMeta(externalDocumentUpdate, true));
      next.bind(this.view.state.doc);
      if(props.blockHints) {const transaction=next.alignIdentities(this.view.state,props.blockHints);if(transaction)this.view.dispatch(transaction);}
      this.blockHints=next.identities(this.view.state.doc);
    } catch (error) { this.options.failed(error); }
    finally { this.suppress = false; }
  }

  refresh() {
    if (!this.ready || this.disposed) return;
    this.crepe.setReadonly(this.options.props().visible === false);
    if (this.options.props().visible === false) {
      this.hideMenus();
      if (this.options.root.contains(document.activeElement)) (document.activeElement as HTMLElement)?.blur();
    }
    this.view.dispatch(this.view.state.tr.setMeta(documentEditDecorations, true).setMeta("addToHistory", false));
  }

  private syncSelection() {
    const selected = document.getSelection();
    if (!selected?.anchorNode || !selected.focusNode || !this.view.dom.contains(selected.anchorNode) || !this.view.dom.contains(selected.focusNode)) return;
    // The embedded CodeMirror view already forwards its exact source offsets.
    const element = selected.anchorNode instanceof Element ? selected.anchorNode : selected.anchorNode.parentElement;
    if (element?.closest(".cm-editor")) return;
    const anchor = this.view.posAtDOM(selected.anchorNode, selected.anchorOffset);
    const head = this.view.posAtDOM(selected.focusNode, selected.focusOffset);
    const selection = TextSelection.between(this.view.state.doc.resolve(anchor), this.view.state.doc.resolve(head));
    if (!selection.eq(this.view.state.selection)) this.view.dispatch(this.view.state.tr.setSelection(selection));
  }

  insert(value: string, from?: number) {
    if (!value || !this.ready || this.disposed) return;
    const { state } = this.view;
    const target = from ?? state.selection.from, end = from ?? state.selection.to;
    const $target = state.doc.resolve(target);
    const marks = textInsertionMarks(state.doc, target, end, from === undefined ? state.storedMarks : undefined);
    if ($target.parent.type.spec.code || marks.some((mark) => mark.type.name === "inlineCode") || /^[\t ]+$/.test(value)) {
      this.view.dispatch(state.tr.setStoredMarks(marks).insertText(value, target, end).scrollIntoView());
    } else {
      const parsed = this.crepe.editor.action((ctx) => new MarkdownSource(ctx.get(schemaCtx), ctx.get(serializerCtx), ctx.get(remarkCtx)).parse(value));
      let body = parsed.content;
      const trailing = value.match(/[\t ]+$/)?.[0], last = body.lastChild;
      // Markdown ignores whitespace at a paragraph's end. In an inline paste
      // it still separates the fragment from the unselected destination text.
      if (trailing && last?.type.name === "paragraph") body = body.replaceChild(body.childCount - 1,
        last.copy(last.content.append(Fragment.from(state.schema.text(trailing)))));
      // Paragraph edges may merge with the destination. Opening a code/raw
      // edge would absorb unselected text into that block during paste.
      const slice = new Slice(body, body.firstChild?.type.name === "paragraph" ? 1 : 0,
        body.lastChild?.type.name === "paragraph" ? 1 : 0);
      this.view.dispatch(state.tr.replaceRange(target, end, slice).scrollIntoView());
    }
  }

  private copy(event: ClipboardEvent, cut: boolean) {
    if (!event.clipboardData || this.view.state.selection.empty) return false;
    this.flush();
    const { state } = this.view;
    const { from, to } = state.selection;
    const range = this.source.selection(state.doc, from, to);
    let text = range ? this.text.slice(selectionOffset(this.text, range), selectionOffset(this.text, range, true) + 1)
      : state.doc.textBetween(from, to, "\n");
    event.preventDefault();
    event.clipboardData.setData("text/plain", text);
    if (cut) this.view.dispatch(state.tr.deleteSelection().scrollIntoView());
    return true;
  }

  pickImages() {
    if (!this.ready) return;
    const { doc, selection } = this.view.state;
    this.imageInsertion = { doc, from: selection.from, to: selection.to };
    this.options.pickImages();
  }

  async uploadImages(files: File[], from?: number, fromPicker = false) {
    if (!this.ready || this.disposed || !files.length) return;
    const { doc, selection } = this.view.state;
    const range = fromPicker && this.imageInsertion ? this.imageInsertion : { doc, from: from ?? selection.from, to: from ?? selection.to };
    this.imageInsertion = undefined;
    const upload = this.options.props().onUploadImages;
    if (!upload) return;
    if (!range.doc.eq(doc)) { this.options.notify(this.options.t("editor.insertCanceled")); return; }
    const $from = doc.resolve(range.from);
    const marks = textInsertionMarks(doc, range.from, range.to);
    const literal = $from.parent.type.spec.code || marks.some((mark) => mark.type.name === "inlineCode");
    try {
      const paths = await upload(files);
      if (this.disposed || !this.view.state.doc.eq(doc)) { this.options.notify(this.options.t("editor.insertCanceled")); return; }
      if (!paths.length) return;
      const tr = this.view.state.tr;
      if (literal) tr.setStoredMarks(marks).insertText(paths.map((src) => `![image](${src})`).join("\n"), range.from, range.to);
      else tr.replaceRange(range.from, range.to, new Slice(Fragment.fromArray(paths.map((src) =>
        this.view.state.schema.nodes.image.create({ src, alt: "image", title: "" }, null, marks))), 0, 0));
      // replaceRange maps the old selection across the inserted content. Use
      // the fitted replacement's end, including any new paragraph wrappers,
      // so continued typing follows the upload instead of replacing it.
      let end: number | undefined;
      tr.mapping.maps.at(-1)?.forEach((_from, _to, _newFrom, newTo) => { end ??= newTo; });
      if (end !== undefined) tr.setSelection(Selection.near(tr.doc.resolve(end), -1)).ensureMarks(marks);
      this.view.dispatch(tr.scrollIntoView());
      const { $from, $to } = this.view.state.selection;
      if (this.view.state.doc.eq(tr.doc) && $from.sameParent($to) && $from.parent.type.spec.code) {
        // ProseMirror leaves DOM selection to a focused nested CodeMirror.
        // Sync that caret explicitly without focusing a background document.
        const host = this.view.nodeDOM($from.before());
        const element = host instanceof Element ? host.querySelector<HTMLElement>(".cm-editor") : null;
        const code = element && CodeView.findFromDOM(element);
        code?.dispatch({ selection: { anchor: $from.parentOffset, head: $to.parentOffset } });
      }
    } catch (error) { if (!this.disposed) this.options.notify(String(error)); }
  }

  referenceSelection() {
    if (!this.ready || this.disposed) return;
    this.flush();
    const range = this.referenceRange();
    if (range) this.options.props().onReferenceSelection?.(range);
  }

  referenceRange() {
    if (!this.ready || this.disposed) return;
    const { doc, selection } = this.view.state;
    return this.source.selection(doc, selection.from, selection.to);
  }

  history(action: "undo" | "redo") {
    if (!this.ready || this.disposed) return;
    (action === "undo" ? undo : redo)(this.view.state, this.view.dispatch);
    this.view.focus();
  }

  canHistory(action: "undo" | "redo") { return this.ready && !this.disposed && (action === "undo" ? undo : redo)(this.view.state); }

  find(query: string, index: number, viewport: HTMLElement) { this.finder?.set(query, index, viewport); }

  hideMenus = () => {
    if (!this.ready || this.disposed) return;
    this.toolbarView?.hide();
    // Crepe keeps its slash menu's capture key handler while shown. Close the
    // API as well as the DOM when a retained Page loses focus or visibility.
    try {
      this.crepe.editor.action((ctx) => {
        try {
          (ctx.get("menuAPICtx") as { hide?: () => void } | undefined)?.hide?.();
        } catch {}
      });
    } catch {}
    this.options.root.querySelectorAll<HTMLElement>("[data-show='true']").forEach((element) => { element.dataset.show = "false"; });
  };

  private keydown = (event: KeyboardEvent) => {
    if (!event.isComposing && (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
      event.preventDefault(); this.flush(); this.options.props().onSave();
    }
  };

  private previewLinkClick = (event: MouseEvent) => {
    if (event.type === "auxclick" && event.button !== 1) return;
    const anchor = event.target instanceof Element
      ? event.target.closest<HTMLAnchorElement>(".milkdown-link-preview a.link-display")
      : null;
    if (!anchor) return;
    event.preventDefault();
    event.stopPropagation();
    this.hideMenus();
    const href = anchor.getAttribute("href") || localLinkDestination(anchor.textContent);
    if (href) this.options.props().onOpenLink(href);
  };

  private codeTarget(event: Event) {
    const element = event.target instanceof Element ? event.target.closest<HTMLElement>(".cm-editor") : null;
    const cm = element && CodeView.findFromDOM(element);
    const block = cm && outerCodeBlock(cm, () => this.view);
    return cm && block ? { cm, ...block } : undefined;
  }

  private codePaste = (event: ClipboardEvent) => {
    const block = this.codeTarget(event);
    if (!block || !event.clipboardData) return;
    event.preventDefault(); event.stopPropagation();
    const { main } = block.cm.state.selection;
    this.view.dispatch(this.view.state.tr.setSelection(TextSelection.create(this.view.state.doc, block.start + main.anchor, block.start + main.head)));
    const files = Array.from(event.clipboardData.files).filter((file) => file.type.startsWith("image/"));
    if (files.length) { if (this.options.props().onUploadImages) void this.uploadImages(files); }
    else this.insert(event.clipboardData.getData("text/plain"));
  };

  private codeDrop = (event: DragEvent) => {
    const block = this.codeTarget(event);
    if (!block) return;
    event.preventDefault(); event.stopPropagation();
    const position = block.cm.posAtCoords({ x: event.clientX, y: event.clientY });
    if (position === null) return;
    const target = block.start + position;
    if (this.view.dragging) {
      dropSelection(this.view, this.source, target, event.altKey || event.ctrlKey);
      this.view.dragging = null;
    } else {
      const files = Array.from(event.dataTransfer?.files ?? []).filter((file) => file.type.startsWith("image/"));
      if (files.length) { if (this.options.props().onUploadImages) void this.uploadImages(files, target); }
      else this.insert(event.dataTransfer?.getData("text/plain") ?? "", target);
    }
  };

  private codeDragStart = (event: DragEvent) => {
    const block = this.codeTarget(event);
    if (!block || block.cm.state.selection.main.empty) return;
    const { main } = block.cm.state.selection;
    this.view.dispatch(this.view.state.tr.setSelection(TextSelection.create(this.view.state.doc, block.start + main.anchor, block.start + main.head)));
    this.view.dragging = { slice: this.view.state.selection.content(), move: !event.altKey && !event.ctrlKey };
  };

  private focusin = (event: FocusEvent) => {
    if (event.target instanceof Node && !this.options.root.contains(event.target)
      && !this.toolbarView?.contains(event.target)) this.hideMenus();
  };

  private preview(language: string, content: string, apply: (value: HTMLElement | null) => void) {
    if (language.toLowerCase() !== "mermaid") return null;
    const target = document.createElement("div");
    target.className = "pudding-mermaid-preview";
    const token = String(++this.previewSerial);
    target.dataset.puddingPreview = token;
    target.textContent = this.options.t("editor.loading");
    // Crepe clones/sanitizes previews. The token ensures a slow old render
    // cannot replace the current code or another block's preview.
    const current = () => !this.disposed && !!this.options.root.querySelector(`[data-pudding-preview="${token}"]`);
    const timer = setTimeout(() => {
      this.previewTimers.delete(timer);
      if (!current()) return;
      const rendered = document.createElement("div");
      rendered.className = "pudding-mermaid-preview";
      void renderDiagram(content, rendered).then(() => { if (current()) apply(rendered); })
        .catch(() => { if (current()) { rendered.textContent = this.options.t("editor.diagramError"); apply(rendered); } });
    }, 300);
    this.previewTimers.add(timer);
    return target;
  }

  async print() {
    this.flush();
    const { doc, schema } = this.view.state;
    const article = document.createElement("article");
    // Serialize the model, including offscreen code blocks. CodeMirror's
    // virtualized DOM is not a complete or inert document snapshot.
    const serializer = DOMSerializer.fromSchema(schema);
    const nodes = { ...serializer.nodes,
      image: (node: ProseMirrorNode) => ["img", { "data-doc-src": node.attrs.src, alt: node.attrs.alt, title: node.attrs.title }] as const,
      list_item: (node: ProseMirrorNode) => node.attrs.checked == null ? serializer.nodes.list_item(node)
        : ["li", { style: "list-style:none" },
          ["input", { type: "checkbox", ...(node.attrs.checked ? { checked: "" } : {}), style: "float:left;margin:6px 0 0 -20px" }],
          ["div", {}, 0]] as const,
    };
    article.className = "pudding-page-typography";
    const style = getComputedStyle(this.view.dom);
    article.style.fontFamily = style.fontFamily;
    article.style.setProperty("--crepe-font-code", style.getPropertyValue("--crepe-font-code"));
    article.append(new DOMSerializer(nodes, serializer.marks).serializeFragment(doc.content));
    await Promise.all([...article.querySelectorAll<HTMLImageElement>("img")].map(async (image) => {
      const url = await this.options.props().imageSource?.(image.dataset.docSrc ?? "").catch(() => undefined);
      if (!url) { image.replaceWith(document.createTextNode(image.alt)); return; }
      try {
        const blob = await fetch(url).then((response) => response.blob());
        image.src = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.onerror = reject; reader.readAsDataURL(blob);
        });
      } catch { image.replaceWith(document.createTextNode(image.alt)); }
      finally { if (url.startsWith("blob:")) URL.revokeObjectURL(url); }
    }));
    await Promise.all([...article.querySelectorAll<HTMLElement>('pre[data-language="mermaid" i] > code')].map(async (code) => {
      const preview = document.createElement("div");
      await renderDiagram(code.textContent ?? "", preview).then(() => code.parentElement?.replaceWith(preview)).catch(() => undefined);
    }));
    article.querySelectorAll("[sourceid]").forEach((element) => element.removeAttribute("sourceid"));
    return article;
  }

  reveal(reveal: NonNullable<MarkdownEditorProps["reveal"]>, viewport: HTMLElement) {
    if (!this.ready) return;
    if (reveal.focus) this.view.focus();
    if (reveal.anchor !== undefined) {
      if (!reveal.anchor) { viewport.scrollTo({ top: 0 }); return; }
      const used = new Set<string>();
      const heading = [...this.view.dom.querySelectorAll("h1,h2,h3,h4,h5,h6")].find((element) => {
        const base = (element.textContent ?? "").trim().toLowerCase().replace(/[^\p{L}\p{N}\p{M}\s_-]/gu, "").replace(/\s/g, "-");
        let slug = base;
        for (let n = 1; used.has(slug); n++) slug = `${base}-${n}`;
        used.add(slug); return slug === reveal.anchor;
      });
      if (heading) heading.scrollIntoView({ block: "start" });
      else this.options.notify(this.options.t("project.browserAnchorNotFound"));
      return;
    }
    const offset = selectionOffset(this.text, { startLine: reveal.line, startColumn: reveal.column ?? 1, endLine: reveal.line, endColumn: reveal.column ?? 1 });
    const segment = this.source.segments(this.view.state.doc).find((part) => offset < part.to);
    if (segment) this.view.dispatch(this.view.state.tr.setSelection(Selection.near(this.view.state.doc.resolve(segment.pos + 1))).scrollIntoView());
  }

  async destroy() {
    this.flush();
    this.disposed = true;
    clearTimeout(this.syncTimer);
    this.previewTimers.forEach(clearTimeout);
    this.finder?.destroy();
    this.options.root.removeEventListener("keydown", this.keydown, true);
    this.options.root.removeEventListener("paste", this.codePaste, true);
    this.options.root.removeEventListener("drop", this.codeDrop, true);
    this.options.root.removeEventListener("dragstart", this.codeDragStart, true);
    this.options.root.removeEventListener("click", this.previewLinkClick, true);
    this.options.root.removeEventListener("auxclick", this.previewLinkClick, true);
    document.removeEventListener("focusin", this.focusin);
    const creationFailed = await this.creating?.then(() => false, () => true);
    if (creationFailed && this.crepe.editor.status === EditorStatus.OnCreate) {
      // Milkdown 7.22.3 leaves rejected initialization in OnCreate; its
      // destroy() would poll forever. Let any pending view finish, then tear
      // down its native plugins and DOM without entering that retry loop.
      await this.crepe.editor.ctx.wait(EditorViewReady).catch(() => undefined);
      let partial: EditorView | undefined;
      try { partial = this.crepe.editor.ctx.get(editorViewCtx); } catch { /* No view was initialized. */ }
      if (typeof partial?.destroy === "function" && !partial.isDestroyed) partial.destroy();
      return;
    }
    await this.crepe.destroy();
  }
}
