import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  AlignLeft, AlignCenter, AlignRight, Braces, Check, ChevronDown, Circle, Code2,
  Copy, EyeOff, FileText, GripHorizontal, GripVertical, Heading1,
  Heading2, Heading3, Heading4, Heading5, Heading6, ImagePlus, List, ListChecks,
  ListOrdered, Minus, Pencil, Plus, Quote, Search, Square, SquareCheck,
  Table2, Trash2, X, type LucideIcon,
} from "@/components/icons";

// Crepe's Vue components accept SVG strings, not React nodes. Render the same
// Pudding exports used by React instead of maintaining a second set of SVG paths.
const iconProps = { width: 16, height: 16, "aria-hidden": true, "data-pudding-icon": "" };
const svg = (Icon: LucideIcon) => renderToStaticMarkup(createElement(Icon, iconProps));

export const crepeIcons = {
  text: svg(FileText), h1: svg(Heading1), h2: svg(Heading2), h3: svg(Heading3),
  h4: svg(Heading4), h5: svg(Heading5), h6: svg(Heading6),
  bulletList: svg(List), orderedList: svg(ListOrdered), taskList: svg(ListChecks),
  quote: svg(Quote), divider: svg(Minus), codeBlock: svg(Braces), image: svg(ImagePlus), table: svg(Table2),
  add: svg(Plus), drag: svg(GripVertical), colDrag: svg(GripHorizontal), rowDrag: svg(GripVertical),
  checkBoxChecked: svg(SquareCheck), checkBoxUnchecked: svg(Square),
  bullet: renderToStaticMarkup(createElement(Circle, {
    ...iconProps, width: 6, height: 6, fill: "currentColor",
  })),
  chevron: svg(ChevronDown), copy: svg(Copy), edit: svg(Pencil), remove: svg(Trash2), confirm: svg(Check),
  search: svg(Search), clear: svg(X), editCode: svg(Code2), hideCode: svg(EyeOff),
  addRow: svg(Plus), addColumn: svg(Plus), deleteRow: svg(Trash2), deleteColumn: svg(Trash2),
  alignLeft: svg(AlignLeft), alignCenter: svg(AlignCenter), alignRight: svg(AlignRight),
};
