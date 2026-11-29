import assert from "node:assert/strict";
import { test } from "node:test";

import { createTestViteServer } from "./vite-test-server.ts";

const server = await createTestViteServer();
const appDialog = await server.ssrLoadModule("/src/components/AppDialog.tsx");
const confirmation = await server.ssrLoadModule("/src/components/ConfirmationDialog.tsx");
const baseDialog = await server.ssrLoadModule("/src/components/ui/dialog.tsx");
const baseAlert = await server.ssrLoadModule("/src/components/ui/alert-dialog.tsx");

test("app dialog forwards content props, refs and custom close controls", () => {
  const onEscapeKeyDown = () => {};
  const ref = { current: null };
  const content = appDialog.DialogContent({
    className: "test-content", children: "body", ref, showCloseButton: false, onEscapeKeyDown,
  });
  assert.equal(content.type, baseDialog.DialogContent);
  assert.ok(content.props.className.split(/\s+/).includes("test-content"));
  assert.equal(content.props.children, "body");
  assert.equal(content.props.ref, ref);
  assert.equal(content.props.showCloseButton, false);
  assert.equal(content.props.onEscapeKeyDown, onEscapeKeyDown);
  assert.equal(appDialog.DialogClose, baseDialog.DialogClose);
});

test("command dialog forwards open state and callbacks", () => {
  const onOpenChange = () => {};
  const content = appDialog.CommandDialog({
    className: "sm:max-w-md", open: true, showCloseButton: true, onOpenChange,
  });
  assert.ok(content.props.className.split(/\s+/).includes("sm:max-w-md"));
  assert.equal(content.props.open, true);
  assert.equal(content.props.showCloseButton, true);
  assert.equal(content.props.onOpenChange, onOpenChange);
});

test("ordinary cancellation does not submit or lose handlers", () => {
  const ref = { current: null };
  const onClick = () => {};
  const cancel = appDialog.DialogCancelButton({ children: "Cancel", disabled: true, ref, onClick });
  assert.equal(cancel.props.type, "button");
  assert.equal(cancel.props["data-dialog-cancel"], true);
  assert.equal(cancel.props.disabled, true);
  assert.equal(cancel.props.ref, ref);
  assert.equal(cancel.props.onClick, onClick);
  assert.equal(cancel.props.children, "Cancel");
});

test("dialog footer forwards content and caller styles", () => {
  const footer = appDialog.DialogFooter({ children: "actions", className: "custom-footer" });
  assert.equal(footer.type, baseDialog.DialogFooter);
  assert.equal(footer.props.children, "actions");
  assert.ok(footer.props.className.split(/\s+/).includes("custom-footer"));
});

test("confirmation cancellation preserves Radix semantics and handlers", () => {
  const onClick = () => {};
  const ref = { current: null };
  const cancel = confirmation.AlertDialogCancel({ children: "Cancel", disabled: true, onClick, ref });
  assert.equal(cancel.type, baseAlert.AlertDialogCancel);
  const content = baseAlert.AlertDialogCancel(cancel.props);
  assert.equal(content.props.asChild, true);
  assert.equal(content.props.children.props.disabled, true);
  assert.equal(content.props.children.props.onClick, onClick);
  assert.equal(content.props.children.props.ref, ref);
  assert.equal(content.props.children.props["data-dialog-cancel"], true);
  assert.equal(content.props.children.props.children, "Cancel");
});

test("explicit safety-action emphasis is preserved", () => {
  const content = confirmation.AlertDialogCancel({ variant: "default", children: "Keep editing" });
  assert.equal(content.props.variant, "default");
});

test("confirmation header dismiss remains an accessible cancel action", () => {
  const onEscapeKeyDown = () => {};
  const content = confirmation.AlertDialogContent({ children: "body", className: "test-content", onEscapeKeyDown });
  assert.match(content.props.className, /\btest-content\b/);
  assert.equal(content.props.onEscapeKeyDown, onEscapeKeyDown);
  const dismiss = content.props.children[1];
  assert.equal(dismiss.type, confirmation.AlertDialogCancel);
  assert.equal(dismiss.props["data-dialog-dismiss"], true);
  assert.ok(dismiss.props["aria-label"].trim());
});
