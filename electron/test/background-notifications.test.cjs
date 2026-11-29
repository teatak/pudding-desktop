const assert = require("node:assert/strict");
const test = require("node:test");
const { shouldNotifyBackground, deliverNotification, createBackgroundNotifier, notificationPlainText } = require("../background-notifications.cjs");

test("notification text removes Markdown and abbreviates by Unicode characters", () => {
  assert.equal(notificationPlainText('## 第 12 手\n- **白棋**落 `I10`，看[棋盘](https://example.com/board)。'), '第 12 手 白棋落 I10，看棋盘。');
  assert.equal(notificationPlainText('> __重点__：*继续*，~~旧方案~~\n```js\nprivateCode()\n```\n<img src="x">完成 &amp; 保存'), '重点：继续，旧方案 完成 & 保存');
  assert.equal(notificationPlainText('😀'.repeat(90)), '😀'.repeat(79) + '…');
});

test("one native delivery boundary deduplicates live events, recovered approvals and scheduled runs", async () => {
  const shown = [], clicked = [];
  let focused = true;
  const window = { isFocused: () => focused, isVisible: () => true, isMinimized: () => false };
  class Notification {
    static isSupported() { return true; }
    constructor(options) { this.options = options; this.listeners = {}; }
    on(kind, fn) { this.listeners[kind] = fn; }
  }
  const notify = createBackgroundNotifier({ Notification, app: null, getWindow: () => window,
    getLocale: () => 'zh-CN', open: request => clicked.push(request), deliver: ({notification}) => shown.push(notification) });
  const approval = { kind: 'approval', id: 'approval', sessionID: 'session', title: '每日新闻搜索任务', body: '**执行** `git status`' };
  assert.equal(notify(approval), false);
  const foregroundCompletion = { kind: 'completed', id: 'foreground-turn', sessionID: 'session', title: approval.title, body: 'Done' };
  assert.equal(notify(foregroundCompletion), false);
  focused = false;
  assert.equal(notify(foregroundCompletion), false, 'foreground completions must not become delayed background reminders');
  assert.equal(notify(approval), true, 'being observed in the foreground does not consume an undelivered approval');
  assert.equal(notify({...approval, runID: 'run'}), false);
  assert.equal(notify({...approval}), false);
  assert.equal(shown.length, 1);
  assert.deepEqual(shown[0].options, { title: '需要审批 · 每日新闻搜索任务', body: '执行 git status', silent: false });
  shown[0].listeners.click();
  await Promise.resolve();
  assert.equal(clicked[0].sessionID, 'session');
  const completed = { kind: 'completed', id: 'turn', sessionID: 'session', title: approval.title, body: '**白棋**落 `I10`' };
  assert.equal(notify(completed), true);
  assert.equal(notify({...completed, runID: 'run'}), false);
  assert.equal(shown[1].options.title, '回复已完成 · 每日新闻搜索任务');
  assert.equal(shown[1].options.body, '白棋落 I10');
  assert.equal(notify({...completed, id: 'old'}, {baseline: true}), false);
  assert.equal(notify({...completed, id: 'old'}), false, 'startup snapshots do not replay historical completion');
  assert.equal(notify({...approval, id: 'pending-at-startup'}, {baseline: true}), true, 'startup waiting approvals still need attention');
});

test("shouldNotifyBackground returns false only when window is focused, not minimized, and visible", () => {
  // Foreground active window: do not notify
  assert.equal(
    shouldNotifyBackground({
      isFocused: () => true,
      isMinimized: () => false,
      isVisible: () => true,
    }),
    false,
  );

  // Unfocused window (user switched to another app): should notify
  assert.equal(
    shouldNotifyBackground({
      isFocused: () => false,
      isMinimized: () => false,
      isVisible: () => true,
    }),
    true,
  );

  // Minimized window: should notify
  assert.equal(
    shouldNotifyBackground({
      isFocused: () => true,
      isMinimized: () => true,
      isVisible: () => true,
    }),
    true,
  );

  // Hidden window: should notify
  assert.equal(
    shouldNotifyBackground({
      isFocused: () => true,
      isMinimized: () => false,
      isVisible: () => false,
    }),
    true,
  );

  // No window: should notify
  assert.equal(shouldNotifyBackground(null), true);
  assert.equal(shouldNotifyBackground(undefined), true);
});

test("deliverNotification shows native notification and bounces dock on darwin", () => {
  let shown = false;
  const fakeNotification = {
    show: () => { shown = true; },
  };
  let bounced = false;
  const fakeApp = {
    dock: {
      bounce: (type) => { bounced = type; },
    },
  };

  deliverNotification({
    notification: fakeNotification,
    app: fakeApp,
  });

  assert.equal(shown, true);
  if (process.platform === "darwin") {
    assert.equal(bounced, "informational");
  }
});

test("deliverNotification keeps notification in active set until close or failed", () => {
  const { _activeNotifications } = require("../background-notifications.cjs");
  let closeCallback = null;
  const fakeNotification = {
    show: () => {},
    once: (event, cb) => {
      if (event === "close") {
        closeCallback = cb;
      }
    },
  };

  deliverNotification({ notification: fakeNotification, app: null });
  assert.equal(_activeNotifications.has(fakeNotification), true);

  closeCallback();
  assert.equal(_activeNotifications.has(fakeNotification), false);
});
