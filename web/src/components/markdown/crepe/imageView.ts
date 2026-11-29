import type { Node as ProseMirrorNode } from "@milkdown/kit/prose/model";
import type { NodeView } from "@milkdown/kit/prose/view";

// Keep the canonical Markdown path separate from the authenticated display URL.
// Crepe's image-block feature uses alt as an aspect ratio, so Studio retains
// the commonmark inline image schema and supplies only this node view.
export function imageView(initial: ProseMirrorNode, resolve: (path: string) => Promise<string | undefined>): NodeView {
  let node = initial, disposed = false, generation = 0, blob: string | undefined;
  const dom = document.createElement("img");
  dom.className = "pudding-markdown-image";
  const updateImage = () => {
    const version = ++generation;
    if (blob) URL.revokeObjectURL(blob);
    blob = undefined;
    dom.removeAttribute("src");
    dom.alt = node.attrs.alt || "";
    dom.title = node.attrs.title || "";
    dom.dataset.docSrc = node.attrs.src;
    void resolve(node.attrs.src).then((url) => {
      if (disposed || generation !== version) { if (url?.startsWith("blob:")) URL.revokeObjectURL(url); return; }
      if (url) { if (url.startsWith("blob:")) blob = url; dom.src = url; }
    }).catch(() => undefined);
  };
  updateImage();
  return {
    dom,
    update(next) {
      if (next.type !== node.type) return false;
      const changed = next.attrs.src !== node.attrs.src || next.attrs.alt !== node.attrs.alt || next.attrs.title !== node.attrs.title;
      node = next;
      if (changed) updateImage();
      return true;
    },
    ignoreMutation: () => true,
    destroy() { disposed = true; if (blob) URL.revokeObjectURL(blob); },
  };
}
