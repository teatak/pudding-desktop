import assert from "node:assert/strict";
import { test } from "node:test";
import { isCollapsedNotificationTurn, projectWidgetNotifications, widgetNotificationDisclosureKey } from "../src/components/transcript/widgetNotifications.ts";
import type { TranscriptTurnVM, TurnDisclosureState } from "../src/components/transcript/types.ts";

function notice(delivery = "request-action"): TranscriptTurnVM {
  return {
    key: "notice",
    kind: "canonical",
    header: { status: "completed" },
    user: {
      messageID: "source",
      text: "Full model context",
      metadata: {
        widgetNotification: {
          runID: "run",
          itemID: "widget",
          title: "Review",
          notificationID: "result",
          participantID: "reviewer",
          audience: { kind: "all" },
          delivery,
          message: "Acknowledge the outcome",
          summary: "评审已完成",
        },
      },
    },
  };
}
function action(
  status: "running" | "completed" | "failed" | "cancelled",
): TranscriptTurnVM {
  return {
    key: "action",
    kind: "canonical",
    header: { status },
    user: {
      text: "Host-generated action input",
      metadata: { widgetAction: { sourceMessageID: "source" } },
    },
    assistant: { kind: "canonical", messages: [] },
  };
}

test("widget cards show delivered content without duplicating linked turn status or user input", () => {
  for (const status of [
    "running",
    "completed",
    "failed",
    "cancelled",
  ] as const) {
    const input = [notice(), action(status)];
    const before = structuredClone(input);
    const result = projectWidgetNotifications(input);
    assert.equal(result[0].widgetNotification?.notice.summary, "评审已完成");
    assert.deepEqual(Object.keys(result[0].widgetNotification!), ["notice"]);
    assert.equal(result[0].user, undefined);
    assert.equal(result[0].header, undefined);
    assert.equal(result[1].user, undefined);
    assert.equal(result[1].assistant, input[1].assistant);
    assert.equal(result[1].header, input[1].header);
    assert.deepEqual(input, before, "canonical model context is never mutated");
  }
});

test("inform broadcasts stay notifications and unrelated user turns remain untouched", () => {
  const ordinary: TranscriptTurnVM = {
    key: "ordinary",
    kind: "canonical",
    user: { text: "Host-generated action input" },
  };
  const result = projectWidgetNotifications([notice("inform"), ordinary]);
  assert.equal(result[0].widgetNotification?.notice.delivery, "inform");
  assert.equal(result[1], ordinary);
});

test("retries leave notifications unchanged; paginated action turns still hide host inputs", () => {
  const result = projectWidgetNotifications([
    notice(),
    action("failed"),
    action("running"),
  ]);
  assert.deepEqual(
    result[0].widgetNotification,
    projectWidgetNotifications([notice()])[0].widgetNotification,
  );
  assert.equal(
    projectWidgetNotifications([action("completed")])[0].user,
    undefined,
  );
});

test("notification projection retains the envelope's text declaration and canonical fields", () => {
  const spec = { version: 1, textFields: [{ path: "/data/board/text", title: "Board", overflow: "whole" }] };
  for (const modelOutput of [spec, { version: 99 }, null]) {
    const input = notice();
    const metadata = input.user!.metadata as { widgetNotification: Record<string, unknown>; modelOutput?: unknown };
    metadata.widgetNotification.data = { board: { text: "A B\n. X" } };
    metadata.widgetNotification.topic = "turn";
    metadata.modelOutput = modelOutput;
    const before = structuredClone(input);
    const projected = projectWidgetNotifications([input])[0].widgetNotification!;
    assert.deepEqual(projected.modelOutput, modelOutput ?? undefined);
    assert.deepEqual(projected.notice.data, metadata.widgetNotification.data);
    assert.equal(projected.notice.topic, "turn");
    assert.deepEqual(input, before);
  }
});

test("only projected standalone notifications qualify for the compact height estimate", () => {
  for (const delivery of ["inform", "request-action"]) {
    const source = notice(delivery);
    const [notification, response] = projectWidgetNotifications([source, action("completed")]);
    assert.equal(isCollapsedNotificationTurn(source), false, "unprojected input is not a notification row");
    assert.equal(isCollapsedNotificationTurn(notification), true);
    assert.equal(isCollapsedNotificationTurn(response), false, "hiding a wake-up input does not make its answer a notification");
    assert.equal(isCollapsedNotificationTurn({ ...notification, sequence: [], fileChanges: [], previousAttempts: [] }), true);
  }
  assert.equal(isCollapsedNotificationTurn({ key: "ordinary", kind: "canonical", user: { text: "Short input" } }), false);
});

test("notification estimates respect saved expansion and isolate notification identities", () => {
  const [turn] = projectWidgetNotifications([notice()]);
  const notification = turn.widgetNotification!;
  const states = new Map<string, boolean>();
  const disclosure: TurnDisclosureState = {
    hasState: (key) => states.has(key),
    isOpen: (key) => states.get(key) ?? false,
    setOpen: (key, open) => { states.set(key, open); },
  };
  const key = widgetNotificationDisclosureKey(notification.notice);
  assert.equal(isCollapsedNotificationTurn(turn, disclosure), true);
  disclosure.setOpen(key, true);
  assert.equal(isCollapsedNotificationTurn(turn, disclosure), false, "restored open details must not use the summary height");
  for (const identity of [{ runID: "other-run" }, { notificationID: "other-notification" }, { participantID: "other-participant" }]) {
    const other = { ...turn, widgetNotification: { ...notification, notice: { ...notification.notice, ...identity } } };
    assert.equal(isCollapsedNotificationTurn(other, disclosure), true, "another notification retains its own collapsed state");
  }
  disclosure.setOpen(key, false);
  assert.equal(isCollapsedNotificationTurn(turn, disclosure), true);
});

test("notifications with other turn content keep the ordinary height estimate", () => {
  const [turn] = projectWidgetNotifications([notice()]);
  const additions: Partial<TranscriptTurnVM>[] = [
    { user: { text: "Additional input" } },
    { header: { status: "completed" } },
    { assistant: { kind: "canonical", messages: [] } },
    { sequence: [{ kind: "guide", key: "guide", user: { text: "Additional guide" } }] },
    // This classifier only needs to know whether file changes are present.
    { fileChanges: [{} as NonNullable<TranscriptTurnVM["fileChanges"]>[number]] },
    { compact: { sessionID: "session", clientMessageID: "compact", startedAt: "2026-01-01T00:00:00Z" } },
    { contextReset: { messageID: "reset" } },
    { previousAttempts: [{ key: "previous", kind: "canonical" }] },
  ];
  for (const additional of additions) {
    assert.equal(isCollapsedNotificationTurn({ ...turn, ...additional }), false, Object.keys(additional).join(", "));
  }
  const combined = notice();
  combined.assistant = { kind: "canonical", messages: [] };
  assert.equal(isCollapsedNotificationTurn(projectWidgetNotifications([combined])[0]), false, "projection preserves assistant content beside a notification");
});
