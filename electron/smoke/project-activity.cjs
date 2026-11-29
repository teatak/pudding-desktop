const assert = require("node:assert/strict");

module.exports = async ({ api, js, waitFor, click, clickText, check, screenshot, projectID, sessionID, reload, window }) => {
  const ui = await require('./ui-text.cjs')(js, {"actions": "session.actions", "archive": "session.archive"});
  const rows = `Array.from(document.querySelectorAll('[data-project-group-key]')).filter(el => el.getBoundingClientRect().width > 0).map(el => el.dataset.projectGroupKey)`;
  const refresh = () => js(`import('/src/main.tsx').then(({router}) => Promise.all([
    router.options.context.queryClient.invalidateQueries({queryKey:['sessions']}),
    router.options.context.queryClient.invalidateQueries({queryKey:['projects']})
  ]))`);
  const select = id => js(`import('/src/main.tsx').then(({router}) => router.navigate({to:'/',search:{session:${JSON.stringify(id)}}}))`);
  const expectOrder = async expected => {
    await waitFor(async () => JSON.stringify(await js(rows)) === JSON.stringify(expected), `project order ${expected}`);
    assert.deepEqual(await js(rows), expected);
  };
  const activity = async id => (await api("/projects")).projects.find(project => project.id === id).lastActivityAt;

  await js(`import('/src/state/railStore.ts').then(m => m.setRailCollapsed(false))`);
  const other = await api("/projects", "POST", { name: "Newer project", rootDirs: [] });
  await refresh();
  await expectOrder([other.id, projectID]);
  const newest = await api("/sessions", "POST", { title: "Latest activity", provider: "mock", model: "mock", projectID });
  await refresh();
  await select(newest.id);
  await expectOrder([projectID, other.id]);
  window.setContentSize(1400, 950);
  await waitFor(() => js(`innerWidth > 1000`), "wide sidebar layout");
  const owningProject = `[data-project-group-key="${projectID}"]`;
  if (await js(`document.querySelector('${owningProject}').dataset.state === 'closed'`)) {
    await click(`${owningProject} [data-slot=sidebar-group-label] > button:first-child`);
  }
  const headerMenu = `[data-toolbar-session-menu="${newest.id}"]`;
  const sidebarMenu = `[data-sidebar-session-menu="${sessionID}"]`;
  const menuItems = () => js(`Array.from(document.querySelectorAll('[role=menu][data-state=open] [data-session-menu-action]'), item => item.dataset.sessionMenuAction)`);
  const shared = ["rename", "toggle-pin", "move-project", "remove-project", "directories", "command-approvals", "app-grants", "archive"];
  await waitFor(() => js(`!!document.querySelector('[data-session-item-id="${sessionID}"]')`), "existing project session is visible in the sidebar");
  const openMenu = async (trigger, first) => {
    await click(trigger);
    await waitFor(async () => (await menuItems())[0] === first, `menu opens with ${first}`);
  };
  await openMenu(sidebarMenu, "open-split");
  assert.deepEqual(await menuItems(), ["open-split", ...shared]);
  assert.ok(await js(`!!document.querySelector('[data-session-menu-action="open-split"] svg.lucide-rows-2')`));
  window.webContents.sendInputEvent({ type: "keyDown", keyCode: "Escape" });
  window.webContents.sendInputEvent({ type: "keyUp", keyCode: "Escape" });
  await waitFor(() => js(`!document.querySelector('[role=menu]')`), "sidebar menu closes");
  await openMenu(headerMenu, "search");
  assert.deepEqual(await menuItems(), ["search", ...shared]);
  await click('[data-session-menu-action="toggle-pin"]');
  await waitFor(async () => (await api(`/sessions/${newest.id}`)).pinned, "toolbar pins the current conversation");
  await openMenu(headerMenu, "search");
  await click('[data-session-menu-action="toggle-pin"]');
  await waitFor(async () => !(await api(`/sessions/${newest.id}`)).pinned, "toolbar unpins the current conversation");
  check("conversation menus share actions while search stays in the toolbar and split stays in the sidebar");
  const before = await activity(projectID);
  await js(`window.__projectOrders = [];
    window.__projectOrderObserver = new MutationObserver(() => window.__projectOrders.push(${rows}));
    window.__projectOrderObserver.observe(document.querySelector('[data-project-group-key]').parentElement, {childList:true,subtree:true});`);
  await openMenu(headerMenu, "search");
  await clickText(ui.text.archive, '[role="menuitem"]');
  await waitFor(() => js(`import('/src/main.tsx').then(({router}) => router.state.location.search.draft === '1')`), "archive finishes");
  await refresh();
  await expectOrder([projectID, other.id]);
  assert.equal(await activity(projectID), before);
  const snapshots = await js(`window.__projectOrderObserver.disconnect(); window.__projectOrders`);
  for (const snapshot of snapshots.filter(order => order.length === 2)) {
    assert.deepEqual(snapshot, [projectID, other.id], "archive never transiently reorders projects");
  }
  check("archiving the latest session preserves stored activity and sidebar order without transient jumps");

  await api(`/sessions/${newest.id}`, "DELETE");
  await api(`/projects/${other.id}`, "PATCH", { name: "Renamed project" });
  await refresh();
  await expectOrder([projectID, other.id]);
  assert.equal(await activity(projectID), before);
  reload();
  await expectOrder([projectID, other.id]);
  check("permanent deletion, project rename and renderer reload preserve recent project order");

  await api("/sessions", "POST", { title: "Other activity", provider: "mock", model: "mock", projectID: other.id });
  await refresh();
  await expectOrder([other.id, projectID]);
  await select(sessionID);
  await waitFor(() => js(`Boolean(document.querySelector('textarea'))`), "existing conversation ready");
  await api(`/sessions/${sessionID}/submit`, "POST", { clientMessageID: "project-activity-smoke", parts: [{ type: "text", text: "Activity sorting regression" }] });
  // No manual cache refresh: real SSE must fetch the authoritative project clock.
  await expectOrder([projectID, other.id]);
  await waitFor(async () => !(await api(`/sessions/${sessionID}`)).running, "mock turn completes");
  assert.ok(Date.parse(await activity(projectID)) > Date.parse(before));
  await screenshot("project-activity");
  check("new sessions and real turn activity still advance project order through REST and SSE");
  const placementSession = await api("/sessions", "POST", { title: "Menu placement fixture", provider: "mock", model: "mock", projectID });
  await refresh();
  await select(placementSession.id);
  const placementMenu = `[data-toolbar-session-menu="${placementSession.id}"]`;
  await openMenu(placementMenu, "search");
  await click('[data-session-menu-action="move-project"]');
  await waitFor(() => js(`!!document.querySelector('[role=dialog] [cmdk-item]')`), "project picker opens from toolbar");
  await click(`[role=dialog] [cmdk-item][data-value$="${other.id}"]`);
  await waitFor(async () => (await api(`/sessions/${placementSession.id}`)).projectID === other.id, "toolbar moves the current conversation");
  await waitFor(() => js(`!document.querySelector('[role=dialog] [cmdk-item]')`), "project picker closes");
  check("the toolbar project picker moves the current conversation");
};
