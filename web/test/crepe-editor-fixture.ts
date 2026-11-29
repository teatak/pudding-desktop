// Browser-only fixture: real Studio bridge, disposable in-memory host state.
import { StudioEditor } from "../src/components/markdown/crepe/studioEditor";
import { TextSelection } from "@milkdown/kit/prose/state";
import { EditorView as CodeMirrorView } from "@codemirror/view";
import { translate } from "../src/i18n";
import { applyTheme } from "../src/theme/theme";
import { exportStudioMarkdown } from "../src/studio/page/exportMarkdown";
import type { MarkdownEditorProps } from "../src/components/markdown/MarkdownEditor";
import "@milkdown/crepe/theme/common/style.css";
import "../src/styles.css";
import "../src/components/markdown/crepe/crepe.css";

const initial = "---\ntitle: Keep frontmatter\n---\n\n# Writing with Pudding\n\nEditable 中文🙂 paragraph.\n\n\nKeep **bold**, _italic_, and [a link](https://example.test).\n\n![Original alt](assets/original.png \"Original title\")\n\n- first\n- [x] second\n\n| Column | Value |\n| --- | --- |\n| A | B |\n\n```go\npackage main\nfunc main() {}\n```\n\n<!-- keep this comment -->\n";
const title = "Crepe Studio Page";
const pixel = '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="150"><rect width="640" height="150" rx="14" fill="#dbeafe"/><circle cx="65" cy="75" r="34" fill="#2563eb"/><text x="125" y="88" fill="#172554" font-size="28" font-family="sans-serif">Canonical Markdown image</text></svg>';
const errorMessages: string[] = [];
const notifications: { message: string; locked?: boolean }[] = [];
const selectionTrace: unknown[] = [];
const docs: Record<string, { editor: StudioEditor; props: MarkdownEditorProps; root: HTMLElement; shell: HTMLElement; changes: number; uploads: number; matches: number }> = {};
let active = "a";
let lastSave: { body: string; title: string; exported: string } | undefined;
let lastReference: unknown;
let pickerCount = 0;

document.body.innerHTML = '<header class="fixture-header"><strong>Pudding / Studio</strong><nav><button data-page="a">Page A</button><button data-page="b">Page B</button><button data-save>Save</button><button data-other-surface>Other surface</button></nav></header><main id="pages"></main>';
const style = document.createElement("style");
style.textContent = `html,body{margin:0;height:100%;overflow:hidden}body{font-family:Inter,system-ui,sans-serif}.fixture-header{height:58px;border-bottom:1px solid var(--border,#ddd);display:flex;align-items:center;justify-content:space-between;padding:0 24px;background:var(--background,white)}.fixture-header nav{display:flex;gap:12px}.fixture-header button{padding:5px 10px;border:1px solid var(--border,#ddd);border-radius:6px}.fixture-page{height:calc(100vh - 58px);overflow:hidden}.fixture-page[hidden]{display:none}.fixture-page>.pudding-editor-viewport{height:100%;overflow:auto}`;
document.head.append(style);

async function createDocument(id: string, value: string, name: string) {
  const shell = document.createElement("section");
  shell.className = "fixture-page pudding-crepe-editor";
  shell.dataset.page = id;
  shell.dataset.visible = String(id === active);
  shell.hidden = id !== active;
  const viewport = document.createElement("div");
  viewport.className = "pudding-editor-viewport";
  const page = document.createElement("div");
  page.className = "pudding-crepe-page";
  const root = document.createElement("div");
  root.className = "pudding-crepe-root";
  page.append(root); viewport.append(page); shell.append(viewport);
  document.querySelector("#pages")!.append(shell);
  const props: MarkdownEditorProps = {
    path: "studio/" + id, value, documentTitle: name, visible: id === active,
    onChange(body, nextTitle) { props.value = body; if (nextTitle !== undefined) props.documentTitle = nextTitle; docs[id]!.changes++; },
    onSave() { lastSave = { body: props.value, title: props.documentTitle ?? "", exported: exportStudioMarkdown(props.documentTitle ?? "", props.value) }; },
    onOpenLink() {},
    onReferenceSelection(range) { lastReference = range; },
    pageControls: { zoom: 1, query: "", index: 0, print: { current: null }, reportMatches(count) { docs[id]!.matches = count; } },
    imageSource: async () => URL.createObjectURL(new Blob([pixel], { type: "image/svg+xml" })),
    onUploadImages: async (files) => { docs[id]!.uploads += files.length; return files.map(() => "assets/uploaded.png"); },
  };
  const editor = new StudioEditor({
    root, props: () => props, t: (key) => translate(key, "en"), changed() {},
    failed(error) { errorMessages.push(String(error)); console.error(error); },
    notify(message, locked) { notifications.push({ message, locked }); }, pickImages() { pickerCount++; },
  });
  docs[id] = { root, shell, editor, props, changes: 0, uploads: 0, matches: 0 };
  viewport.addEventListener("scroll", () => editor.hideMenus());
  await editor.create();
  const dispatch = editor.view.dispatch.bind(editor.view);
  editor.view.dispatch = (transaction) => {
    if (id === active && transaction.selectionSet) {
      selectionTrace.push({ selection: transaction.selection.toJSON(), parent: transaction.selection.$from.parent.type.name, focus: document.activeElement?.className, stack: new Error().stack });
      if (selectionTrace.length > 40) selectionTrace.shift();
    }
    dispatch(transaction);
  };
}

const fixture = {
  initial, title, docs, notifications, errorMessages, selectionTrace,
  get active() { return active; }, get lastSave() { return lastSave; }, get lastReference() { return lastReference; }, get pickerCount() { return pickerCount; },
  reset(value = initial, name = title, id = active) {
    const entry = docs[id]!;
    entry.props.value = value; entry.props.documentTitle = name; entry.props.editing = undefined;
    entry.editor.hideMenus(); entry.editor.sync(); entry.editor.refresh(); lastSave = undefined; lastReference = undefined;
  },
  switchTo(id: string) {
    active = id;
    for (const [key, entry] of Object.entries(docs)) {
      entry.props.visible = key === id;
      entry.shell.hidden = key !== id;
      entry.shell.dataset.visible = String(key === id);
      entry.editor.refresh();
    }
  },
  select(type: string, anchor = 0, head = anchor, occurrence = 0) {
    const editor = docs[active]!.editor;
    let pos = -1;
    let seen = 0;
    editor.view.state.doc.descendants((node, offset) => {
      if (node.type.name === type && seen++ === occurrence && pos === -1) pos = offset;
      return pos === -1;
    });
    if (pos < 0) throw new Error("Missing node " + type);
    const selection = TextSelection.create(editor.view.state.doc, pos + 1 + anchor, pos + 1 + head);
    editor.view.dispatch(editor.view.state.tr.setSelection(selection).scrollIntoView());
    editor.view.focus();
    return pos;
  },
  selectText(text: string, anchor = 0, head = anchor) {
    const editor = docs[active]!.editor;
    let pos = -1;
    editor.view.state.doc.descendants((node, offset) => {
      if (node.isTextblock && node.textContent.includes(text) && pos === -1) pos = offset + 1 + node.textContent.indexOf(text);
      return pos === -1;
    });
    if (pos < 0) throw new Error("Missing text " + text);
    editor.view.dispatch(editor.view.state.tr.setSelection(TextSelection.create(editor.view.state.doc, pos + anchor, pos + head)).scrollIntoView());
    editor.view.focus();
  },
  codeMirror() {
    const element = docs[active]!.root.querySelector<HTMLElement>(".cm-editor");
    return element ? CodeMirrorView.findFromDOM(element) : null;
  },
  lockCode() {
    const entry = docs[active]!;
    const segment = entry.editor.source.segments(entry.editor.view.state.doc).find((part) => part.node.type.spec.code && part.node.type.name === "code_block");
    if (!segment) throw new Error("Missing code block");
    const bytes = (offset: number) => new TextEncoder().encode(entry.props.value.slice(0, offset)).length;
    entry.props.editing = { body: entry.props.value, operations: [{ operationID: "smoke-lock", state: "active", from: bytes(segment.from), to: bytes(segment.to) } as any] };
    entry.editor.refresh();
  },
  clearLock() { docs[active]!.props.editing = undefined; docs[active]!.editor.refresh(); },
  copySelectionToCode() {
    const entry = docs[active]!;
    const cm = fixture.codeMirror();
    if (!cm) throw new Error("Missing code editor");
    const selected = entry.editor.view.state.selection;
    const source = entry.editor.view.domAtPos(selected.from).node.parentElement!;
    const target = cm.contentDOM.querySelector(".cm-line")!;
    const start = entry.editor.view.coordsAtPos(selected.from + 1);
    const end = cm.coordsAtPos(0)!;
    const data = new DataTransfer();
    const common = { dataTransfer: data, bubbles: true, cancelable: true, altKey: true };
    source.dispatchEvent(new DragEvent("dragstart", { ...common, clientX: start.left, clientY: (start.top + start.bottom) / 2 }));
    if (!entry.editor.view.dragging) throw new Error("ProseMirror did not capture the rich drag slice");
    const destination = { ...common, clientX: end.left + 1, clientY: (end.top + end.bottom) / 2 };
    target.dispatchEvent(new DragEvent("dragover", destination));
    target.dispatchEvent(new DragEvent("drop", destination));
    source.dispatchEvent(new DragEvent("dragend", destination));
  },
  find(query: string, index = 0) {
    const entry = docs[active]!;
    entry.props.pageControls!.query = query; entry.props.pageControls!.index = index;
    entry.editor.find(query, index, entry.shell.querySelector<HTMLElement>(".pudding-editor-viewport")!);
  },
  upload() { return docs[active]!.editor.uploadImages([new File([pixel], "upload.svg", { type: "image/svg+xml" })]); },
  async print() { return (await docs[active]!.editor.print()).outerHTML; },
  theme: applyTheme,
};

(window as any).fixture = fixture;
window.addEventListener("error", (event) => errorMessages.push(String(event.error ?? event.message)));
window.addEventListener("unhandledrejection", (event) => errorMessages.push(String(event.reason)));
document.querySelectorAll<HTMLButtonElement>(".fixture-header [data-page]").forEach((button) => button.onclick = () => fixture.switchTo(button.dataset.page!));
document.querySelector<HTMLButtonElement>("[data-save]")!.onclick = () => { docs[active]!.editor.flush(); docs[active]!.props.onSave(); };
await createDocument("a", initial, title);
await createDocument("b", "Second page body.\n", "Second Studio Page");
(window as any).fixtureReady = true;
