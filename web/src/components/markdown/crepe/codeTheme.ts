import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { tags } from "@lezer/highlight";

// CSS variables follow the host's theme without rebuilding the editor or its
// history when Pudding switches between light and dark mode.
export const codeTheme = syntaxHighlighting(HighlightStyle.define([
  { tag: tags.keyword, color: "var(--pudding-code-keyword)" },
  { tag: [tags.string, tags.regexp], color: "var(--pudding-code-string)" },
  { tag: [tags.number, tags.bool, tags.null], color: "var(--pudding-code-number)" },
  { tag: [tags.function(tags.variableName), tags.labelName], color: "var(--pudding-code-function)" },
  { tag: [tags.typeName, tags.className], color: "var(--pudding-code-type)" },
  { tag: [tags.tagName, tags.attributeName], color: "var(--pudding-code-tag)" },
  { tag: tags.comment, color: "var(--pudding-code-comment)", fontStyle: "italic" },
  { tag: tags.invalid, color: "var(--destructive)" },
]));
