import type { Transaction } from "@milkdown/kit/prose/state";
import type { EditorView } from "@milkdown/kit/prose/view";

const guardedViews = new WeakMap<EditorView, EditorView>();

/** Milkdown 7.22.3 restores a list item's mount-time selection one frame
 * later. Keep its DOM repair when that selection is still current, but do
 * not let a stale restore overwrite a subsequent user or document selection.
 * Only dispatches originating from this node view pass through the guard. */
export function guardListSelection(view: EditorView): void {
  const nodeViews = view.props.nodeViews;
  const createListItem = nodeViews?.list_item;
  if (!createListItem || guardedViews.has(view)) return;
  const methods = new WeakMap<Function, Function>();
  const dispatch = (transaction: Transaction) => {
    if (!transaction.docChanged && transaction.selectionSet && !transaction.selection.eq(view.state.selection)) return;
    view.dispatch(transaction);
  };
  // One proxy per real view also preserves Milkdown's WeakMap batching:
  // mounting a thousand items must schedule only one restore per frame.
  const guarded = new Proxy(view, {
    get(target, property) {
      if (property === "dispatch") return dispatch;
      const value = Reflect.get(target, property, target);
      if (typeof value !== "function") return value;
      let method = methods.get(value);
      if (!method) { method = value.bind(target); methods.set(value, method!); }
      return method;
    },
  });
  guardedViews.set(view, guarded);
  view.setProps({ nodeViews: { ...nodeViews,
    list_item: (node, _view, getPos, decorations, innerDecorations) =>
      createListItem(node, guarded, getPos, decorations, innerDecorations),
  } });
}
