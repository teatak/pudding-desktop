import assert from "node:assert/strict";
import { test } from "node:test";
import React from "react";
import { renderToString } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createTestViteServer } from "./vite-test-server.ts";

const server = await createTestViteServer();
const { ComposerApprovalBar } = await server.ssrLoadModule("/src/components/ComposerApprovalBar.tsx");
const { setLocale } = await server.ssrLoadModule("/src/i18n/index.ts");
setLocale("zh-CN");

function approvalHTML(scope: string, operation: "create" | "update" | "delete") {
  const approval = {
    type: "approval", approvalID: "approval", approvalKind: "tool_call", sessionID: "session",
    reason: "Delete one widget draft source file.",
    payload: {
      toolName: "builtin_file_patch", operation: "file_patch", scope,
      diff: "--- a/src/css.d.ts\n+++ /dev/null\n@@ -1 +0,0 @@\n-old\n",
      fileCount: 1, additions: 0, deletions: 1,
      files: [{ path: "src/css.d.ts", operation, additions: 0, deletions: 1 }],
    },
  };
  return renderToString(React.createElement(QueryClientProvider, { client: new QueryClient() },
    React.createElement(ComposerApprovalBar, { approval, preview: true, token: "" })));
}

test("widget file deletion approval identifies the operation, scope, and path", () => {
  const html = approvalHTML("widget", "delete");
  assert.match(html, /将删除小组件草稿文件/);
  assert.match(html, /删除<\/span><code[^>]*>src\/css\.d\.ts/);
  assert.match(html, /确认删除/);
  assert.match(html, /不删除/);
  assert.doesNotMatch(html, /将修改项目中的一个或多个文件/);
});

test("project file updates retain an update-specific approval", () => {
  const html = approvalHTML("project", "update");
  assert.match(html, /将修改项目文件/);
  assert.match(html, /应用修改/);
  assert.doesNotMatch(html, /确认删除/);
});
