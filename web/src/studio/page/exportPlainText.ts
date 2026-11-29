import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkGfm from "remark-gfm";
import { exportStudioMarkdown } from "./exportMarkdown";

// Use the same Markdown/GFM parser as Milkdown without mounting an editor.
// Parsed text already decodes entities; code and HTML remain literal data.
const markdown = unified().use(remarkParse).use(remarkGfm);
type MarkdownNode = ReturnType<typeof markdown.parse>["children"][number];

export function exportStudioPlainText(title: string, body: string): string {
  const source = exportStudioMarkdown(title, body).replace(/\r\n/g, "\n");
  const frontmatter = source.match(/^---\n([\s\S]*?)\n(?:---|\.\.\.)(?:\n|$)/);
  const tree = markdown.parse(source.slice(frontmatter?.[0].length ?? 0));
  const definitions = new Map<string, string>();
  const collect = (node: MarkdownNode) => {
    if (node.type === "definition" && !definitions.has(node.identifier)) definitions.set(node.identifier, node.url);
    if ("children" in node) node.children.forEach(collect);
  };
  tree.children.forEach(collect);
  const link = (label: string, url: string) => url && label !== url ? `${label} (${url})` : label || url;
  const inline = (nodes: MarkdownNode[]): string => nodes.map(render).join("");
  const blocks = (nodes: MarkdownNode[], separator = "\n\n"): string => nodes
    .filter((node) => node.type !== "definition" && node.type !== "thematicBreak")
    .map(render).join(separator);
  function render(node: MarkdownNode): string {
    switch (node.type) {
      case "break": return "\n";
      case "text":
      case "inlineCode":
      case "code":
      case "html": return node.value;
      case "image":
      case "imageReference": return node.alt ?? "";
      case "link": return link(inline(node.children), node.url);
      case "linkReference": return link(inline(node.children), definitions.get(node.identifier) ?? "");
      case "blockquote": return blocks(node.children);
      case "list": return node.children.map((item, index) => {
        const task = typeof item.checked === "boolean";
        const prefix = task ? (item.checked ? "☑ " : "☐ ") : node.ordered ? `${(node.start ?? 1) + index}. ` : "• ";
        const text = blocks(item.children, task ? "\n" : "\n\n");
        return prefix + text.replace(/\n/g, `\n${" ".repeat(prefix.length)}`);
      }).join("\n");
      case "table": return node.children.map((row) => row.children.map((cell) => inline(cell.children)).join("\t")).join("\n");
      default: return "children" in node ? inline(node.children) : "";
    }
  }
  // Export never changes the saved Page, name, revision or editing buffer.
  return [frontmatter?.[1], blocks(tree.children)].filter((part) => part !== undefined && part !== "").join("\n\n");
}
