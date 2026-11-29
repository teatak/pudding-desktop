import type { Parent, Root } from "mdast";
import type { Plugin } from "unified";

// Try completing the destination on paper. The Markdown parser still decides
// whether the brackets actually introduce a link (e.g. prose versus code).
function completionForDestination(tail: string): string {
  const destination = tail.trimStart();
  let depth = 1;
  let delimiter = destination.startsWith("<") ? ">" : "";
  let afterSpace = false;
  for (let i = 0; i < destination.length; i++) {
    const ch = destination[i];
    if (ch === "\\") {
      if (++i === destination.length) return "x" + delimiter + ")".repeat(depth);
      continue;
    }
    if (delimiter) {
      if (ch === delimiter) delimiter = "";
    } else if (/\s/.test(ch)) {
      afterSpace = true;
    } else if (afterSpace && (ch === "'" || ch === '"' || ch === "(")) {
      delimiter = ch === "(" ? ")" : ch;
      afterSpace = false;
    } else if (ch === "(") {
      depth++;
      afterSpace = false;
    } else if (ch === ")") {
      if (--depth === 0) return "";
    } else if (afterSpace) {
      // Ordinary prose after a space cannot continue a bare destination.
      return "";
    }
  }
  return delimiter + ")".repeat(depth);
}

export const remarkStreamingLink: Plugin<[], Root> = function () {
  const parse = this.parser!;
  this.parser = (source, file) => {
    const marker = source.lastIndexOf("](");
    if (marker !== -1) {
      const suffix = completionForDestination(source.slice(marker + 2));
      if (suffix) {
        const tree = parse(source + suffix, file) as Root;
        let parent: Parent = tree;
        // Only a link consuming the synthetic ending may be unwrapped.
        // Its formatted label survives, but no partial href reaches the DOM.
        while (parent.children.length) {
          const node = parent.children[parent.children.length - 1];
          const start = node.position?.start.offset;
          if (node.type === "link" && start !== undefined && start < marker && source[start] === "["
            && node.position?.end.offset === source.length + suffix.length) {
            parent.children.splice(-1, 1, ...node.children);
            return tree;
          }
          if (!("children" in node)) break;
          parent = node;
        }
      }
    }
    return parse(source, file);
  };
};
