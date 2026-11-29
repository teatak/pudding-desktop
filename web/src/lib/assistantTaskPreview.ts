import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkGfm from "remark-gfm";

const parser = unified().use(remarkParse).use(remarkGfm);

type MarkdownNode = {
  type: string;
  value?: string;
  alt?: string | null;
  children?: MarkdownNode[];
};

function plainText(node: MarkdownNode): string {
  switch (node.type) {
    case "html":
    case "definition":
    case "footnoteDefinition":
    case "footnoteReference":
      return "";
    case "image":
    case "imageReference":
      return node.alt ?? "";
    case "break":
      return " ";
    case "root":
    case "blockquote":
    case "list":
    case "listItem":
    case "table":
      return node.children!.map(plainText).join(" ");
    case "tableRow":
      return node.children!.map(plainText).join(" · ");
    default:
      return node.value ?? node.children?.map(plainText).join("") ?? "";
  }
}

/** A short display excerpt; never changes the result sent back to the assistant. */
export function assistantTaskPreview(summary: string): string {
  const text = plainText(parser.parse(summary)).replace(/\s+/g, " ").trim();
  const characters = Array.from(text);
  return characters.length > 120 ? characters.slice(0, 119).join("").trimEnd() + "…" : text;
}
