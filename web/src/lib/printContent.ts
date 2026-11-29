import typography from "@/components/markdown/pageTypography.css?raw";

// Print an isolated, inert snapshot. Window.print works in Electron and in the
// paired browser without printing the shell or depending on virtualized DOM.
export async function preparePrintHTML(title: string, content: HTMLElement) {
  const frame = createPrintFrame(title, content);
  try {
    await Promise.all([...frame.contentDocument!.images].map(image => image.decode()));
    await frame.contentDocument!.fonts.ready;
    return "<!doctype html>" + frame.contentDocument!.documentElement.outerHTML;
  } finally { frame.remove(); }
}

function createPrintFrame(title: string, content: HTMLElement) {
  const frame = document.createElement("iframe");
  frame.dataset.contentPrint = "";
  frame.title = title;
  frame.setAttribute("sandbox", "allow-same-origin allow-modals");
  frame.style.cssText = "position:fixed;left:-10000px;top:0;width:800px;height:600px;border:0";
  document.body.append(frame);
  const target = frame.contentDocument!;
  const charset = target.createElement("meta");
  charset.setAttribute("charset", "utf-8");
  target.head.append(charset);
  target.title = title;
  const style = target.createElement("style");
  style.textContent = `
    @page { size: A4 portrait; margin: 16mm; }
    * { box-sizing: border-box; }
    body { margin: 0; color: #111; background: white; font: 14px/1.65 system-ui, sans-serif; overflow-wrap: anywhere; print-color-adjust: exact; }
    ${typography}
    h1,h2,h3,h4,h5,h6 { break-after: avoid; }
    img,svg { max-width: 100%; height: auto; }
    pre { white-space: pre-wrap; padding: 10px; border: 1px solid #ddd; }
    code { font-family: ui-monospace, monospace; }
    blockquote { margin-left: 0; padding-left: 12px; border-left: 3px solid #bbb; }
    table { width: 100%; border-collapse: collapse; table-layout: fixed; font-size: 10pt; }
    th,td { border: 1px solid #ccc; padding: 5px 7px; white-space: pre-wrap; vertical-align: top; }
    thead { display: table-header-group; } tr { break-inside: avoid; }
    input[type=checkbox] { appearance: auto; }
    /* The model snapshot has semantic nodes instead of Crepe's editing wrappers. */
    .pudding-page-typography { display: flow-root; max-width: var(--pudding-page-content-width); }
    .pudding-page-typography :is(ul,ol) { padding-left: 26px; margin: 0 0 8px; }
    .pudding-page-typography :is(ul,ol) :is(ul,ol) { padding-left: 20px; margin: 3px 0 0; }
    .pudding-page-typography li { margin-bottom: 3px; }
    .pudding-page-typography li::marker { color: #737373; }
    .pudding-page-typography input[type=checkbox] { accent-color: #737373; }
    .pudding-page-typography li > p, .pudding-page-typography li > div > p { margin-bottom: 3px; }
    .pudding-page-typography pre { white-space: pre-wrap; font: 12px/1.6 var(--crepe-font-code, ui-monospace, monospace); tab-size: 2; border: 1px solid #ddd; border-radius: 8px; background: #f5f5f5; margin: 12px 0; padding: 8px 12px 12px; }
    .pudding-page-typography pre code { display: block; font: inherit; padding: 0; background: transparent; color: inherit; }
    .pudding-page-typography table { font-size: inherit; margin: 4px 0; }
    .pudding-page-typography :is(th,td) { padding: 4px 16px; }
    .pudding-page-typography img { vertical-align: bottom; }
    .pudding-page-typography hr { border: 0; height: 13px; padding: 6px 0; background: #ddd; background-clip: content-box; }
  `;
  target.head.append(style);
  target.body.append(target.importNode(content, true));
  return frame;
}

export async function printContent(title: string, content: HTMLElement) {
  const frame = createPrintFrame(title, content);
  const target = frame.contentDocument!;
  const cleanup = () => frame.remove();
  frame.contentWindow!.addEventListener("afterprint", cleanup, { once: true });
  try {
    await Promise.all([...target.images].map((image) => image.decode()));
    await target.fonts.ready;
    frame.contentWindow!.focus();
    frame.contentWindow!.print();
  } catch (error) {
    cleanup();
    throw error;
  }
}
