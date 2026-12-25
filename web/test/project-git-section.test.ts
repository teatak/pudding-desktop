import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { JSDOM } from 'jsdom';
import { act, createElement, useState } from 'react';
import { createTestViteServer } from './vite-test-server.ts';

const dom = new JSDOM('<!doctype html><body></body>', { url: 'http://localhost', pretendToBeVisual: true });
for (const name of ['window', 'self', 'document', 'localStorage', 'navigator', 'HTMLElement', 'HTMLInputElement', 'HTMLTextAreaElement', 'HTMLButtonElement', 'Event', 'Element', 'Node', 'NodeFilter', 'DocumentFragment', 'DOMRect', 'CustomEvent', 'MutationObserver', 'getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame'] as const) {
  Object.defineProperty(globalThis, name, { configurable: true, value: dom.window[name] });
}
dom.window.HTMLElement.prototype.scrollIntoView = () => {};
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, ResizeObserver: class { observe() {} unobserve() {} disconnect() {} } });
Object.defineProperty(dom.window, 'ResizeObserver', { configurable: true, value: globalThis.ResizeObserver });
const { createRoot } = await import('react-dom/client');
const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query');
const server = await createTestViteServer({ plugins: [{
  name: 'git-surface-editor-boundary', enforce: 'pre',
  // These tests exercise the real project surface, sidebar and Git controls.
  // File content rendering (Monaco and previews) is outside their interaction.
  load(id: string) {
    if (id.endsWith('/components/project/ProjectFileViewer.tsx')) return `
      import { createElement } from 'react';
      export function ProjectFileViewer({ selection, onSaveAs }) {
        if (!selection) return null;
        return createElement('button', { 'data-test-document': selection.path, onClick: () => onSaveAs(selection) }, selection.path);
      }`;
  },
}] });
const { AppTooltipProvider } = await server.ssrLoadModule('/src/components/AppTooltip.tsx');
const { ProjectGitSection } = await server.ssrLoadModule('/src/components/project/git/ProjectGitSection.tsx');
const { emptyProjectGitUIState } = await server.ssrLoadModule('/src/components/project/git/types.ts');
const { setLocale, translate } = await server.ssrLoadModule('/src/i18n/index.ts');
const { ProjectBrowserSurface } = await server.ssrLoadModule('/src/components/project/ProjectBrowserSurface.tsx');
const { ClientCapabilitiesContext, desktopCapabilities, remoteCapabilities } = await server.ssrLoadModule('/src/lib/clientCapabilities.tsx');
const { queryKeys } = await server.ssrLoadModule('/src/api/queryKeys.ts');
const { toast } = await server.ssrLoadModule('/src/lib/notifications.ts');
const fileDrafts = await server.ssrLoadModule('/src/state/projectFileDrafts.ts');
after(() => dom.window.close());
const status = { rootID: 'root', available: true, revision: 'a'.repeat(64), head: 'head', branch: 'main', detached: false, ahead: 0, behind: 0, clean: false, fileCount: 1, stagedCount: 0, unstagedCount: 1, untrackedCount: 0, conflictedCount: 0, files: [{ path: 'new.ts', kind: 'added', indexStatus: 'A', worktreeStatus: 'M' }] };

function GitFixture(props: Record<string, unknown>) {
  const [uiState, onUIStateChange] = useState(emptyProjectGitUIState);
  return createElement(ProjectGitSection, { ...props, uiState, onUIStateChange });
}

test('temporary folders enter version control only when Git is present, without hiding inspection failures', async () => {
  const { showProjectGitRepository } = await server.ssrLoadModule('/src/components/project/git/gitStatus.ts');
  const temporary = { root: { id: 'tmp', name: 'Temporary files', temporary: true }, loading: false };
  assert.equal(showProjectGitRepository(temporary), false);
  assert.equal(showProjectGitRepository({ ...temporary, status: { ...status, available: false } }), false);
  assert.equal(showProjectGitRepository({ ...temporary, status }), true);
  assert.equal(showProjectGitRepository({ ...temporary, status: { ...status, clean: true, files: [], fileCount: 0 } }), true, 'a clean repository still belongs in version control');
  assert.equal(showProjectGitRepository({ ...temporary, error: new Error('cannot inspect') }), true);
  assert.equal(showProjectGitRepository({ ...temporary, root: { id: 'folder', name: 'Folder' }, status: { ...status, available: false } }), true, 'ordinary folders retain their initialization action');
});

async function setup(t: any, stagedCount = 0, repositoryCount = 1, projectID?: string, sessionID = 'session') {
  setLocale('en');
  const requests: any[] = [], opened: any[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    if (String(url).includes('/project/git/log?')) return Response.json({ rootID: 'root', commits: [] });
    requests.push({ ...JSON.parse(String(init.body)), operation: String(url).split('/').at(-1) });
    assert.ok(String(url).endsWith('/project/git/commit'), `unexpected request ${url}`);
    return Response.json({ ...status, clean: true, fileCount: 0, files: [] });
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity, staleTime: Infinity }, mutations: { gcTime: Infinity } } });
  client.setQueryData(['settings'], { settings: {} });
  const container = document.body.appendChild(document.createElement('div'));
  const root = createRoot(container);
  await act(async () => root.render(createElement(QueryClientProvider, { client }, createElement(AppTooltipProvider, { delayDuration: 0 }, createElement(GitFixture, {
    dirtyRootIDs: new Set(), projectID, sessionID, token: 'token',
    repositories: Array.from({ length: repositoryCount }, (_, index) => ({
      root: { id: index ? `root${index + 1}` : 'root', name: index ? `repo${index + 1}` : 'repo' },
      status: { ...status, rootID: index ? `root${index + 1}` : 'root', stagedCount },
    })),
    onOpenDiff: (selection: unknown) => opened.push({ kind: 'diff', selection }),
    onOpenFile: (selection: unknown) => opened.push({ kind: 'file', selection }),
  })))));
  const textarea = container.querySelector('textarea')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(dom.window.HTMLTextAreaElement.prototype, 'value')!.set!.call(textarea, 'fix: 中文');
    textarea.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  });
  t.after(async () => { await act(async () => root.unmount()); client.clear(); container.remove(); });
  return { textarea, requests, opened, container, client };
}

test('Git panel sections remember independent states across projects and remounts', async t => {
  const sections = ['gitRepositories', 'gitChanges', 'gitRecentCommits'];
  t.after(() => {
    for (const section of ['repos', 'changes', 'commits']) localStorage.removeItem(`pudding.project.git.${section}Collapsed`);
  });
  const expanded = [true, true, true];
  for (const [step, index] of [0, 1, 2, 0, 1, 2, -1].entries()) {
    const { container } = await setup(t, 0, 2, 'project-' + step, 'session-' + step);
    const toggles = sections.map(section => Array.from(container.querySelectorAll<HTMLButtonElement>('button[aria-expanded]'))
      .find(button => button.textContent?.includes(translate('project.' + section)))!);
    assert.deepEqual(toggles.map(button => button.getAttribute('aria-expanded')), expanded.map(String));
    if (index < 0) break;
    await act(async () => toggles[index].click());
    expanded[index] = !expanded[index];
  }
});

for (const mode of ['native', 'legacy', 'composition', 'composition-end', 'shift', 'plain', 'control', 'meta']) {
  test(`commit keyboard handling: ${mode}`, async t => {
    const { textarea, requests, container } = await setup(t);
    const submit = container.querySelector('button[type=submit]')!;
    assert.equal(submit.textContent, translate('project.gitCommit'));
    assert.equal(submit.getAttribute('aria-label'), translate('project.gitCommitAll'));
    const shouldCommit = ['control', 'meta'].includes(mode);
    const event = new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, isComposing: mode === 'native', keyCode: mode === 'legacy' ? 229 : 13, shiftKey: mode === 'shift', ctrlKey: mode === 'control', metaKey: mode === 'meta' });
    await act(async () => {
      if (mode.startsWith('composition')) textarea.dispatchEvent(new dom.window.CompositionEvent('compositionstart', { bubbles: true }));
      if (mode === 'composition-end') textarea.dispatchEvent(new dom.window.CompositionEvent('compositionend', { bubbles: true, data: '文' }));
      textarea.dispatchEvent(event);
    });
    assert.equal(requests.length, shouldCommit ? 1 : 0, 'IME candidate confirmation must not submit');
    assert.equal(event.defaultPrevented, shouldCommit, 'IME and newline keys retain their default behavior');
    if (shouldCommit) {
      assert.equal(requests[0].operation, 'commit');
      assert.equal(requests[0].stageAll, true);
    }
  });
}

test('staged additions open the index diff; working additions open the file', async t => {
  const { container, opened, requests } = await setup(t, 1);
  const submit = container.querySelector('button[type=submit]')!;
  assert.equal(submit.textContent, translate('project.gitCommit'));
  assert.equal(submit.getAttribute('aria-label'), translate('project.gitCommitStaged'));
  const files = [...container.querySelectorAll('button')].filter(button => button.textContent === 'new.ts');
  assert.equal(files.length, 2);
  await act(async () => files[0].click());
  assert.equal(opened[0].kind, 'diff');
  assert.equal(opened[0].selection.staged, true);
  await act(async () => files[1].click());
  assert.equal(opened[1].kind, 'file');
  await act(async () => container.querySelector<HTMLButtonElement>('button[type=submit]')!.click());
  assert.equal(requests[0].stageAll, false);
});

for (const operation of ['stage', 'commit']) test(`each repository stays locked until its own ${operation} finishes`, async t => {
  const { container } = await setup(t, 0, 2);
  const pending = new Map<string, (response: Response) => void>();
  t.mock.method(globalThis, 'fetch', (url: string, init: RequestInit) => {
    assert.ok(String(url).endsWith(`/project/git/${operation}`));
    const { rootID } = JSON.parse(String(init.body));
    return new Promise<Response>(resolve => pending.set(rootID, resolve));
  });
  const choose = async (name: string) => act(async () => {
    [...container.querySelectorAll('span')].find(el => el.textContent === name)!.click();
  });
  const action = () => container.querySelector<HTMLButtonElement>(operation === 'stage' ? `[aria-label="${translate("project.gitStageAll")}"]` : 'button[type=submit]')!;
  const locked = () => operation === 'stage' ? action().disabled : container.querySelector('textarea')!.disabled;
  const settle = async (rootID: string) => {
    await act(async () => pending.get(rootID)!(Response.json({ ...status, rootID })));
    const deadline = Date.now() + 5000;
    while (locked() && Date.now() < deadline) {
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 25)); });
    }
    assert.equal(locked(), false, `repository ${rootID} unlocks after its mutation finishes`);
  };
  await act(async () => action().click());
  await choose('repo2');
  if (operation === 'commit') await act(async () => {
    const textarea = container.querySelector('textarea')!;
    Object.getOwnPropertyDescriptor(dom.window.HTMLTextAreaElement.prototype, 'value')!.set!.call(textarea, 'second commit');
    textarea.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  });
  assert.equal(action().disabled, false, 'another repository can operate independently');
  await act(async () => action().click());
  await settle('root2');
  await choose('repo');
  assert.equal(action().disabled, true, 'finishing repo2 must not unlock pending repo1');
  if (operation === 'commit') assert.equal(container.querySelector('textarea')!.disabled, true, 'a pending commit must protect its message');
  await settle('root');
});

test('a completed commit does not steal the selected repository or erase its message', async t => {
  const { container } = await setup(t, 0, 2);
  let resolve!: (response: Response) => void;
  t.mock.method(globalThis, 'fetch', (url: string) => {
    assert.ok(String(url).endsWith('/project/git/commit'));
    return new Promise<Response>(done => { resolve = done; });
  });
  await act(async () => container.querySelector<HTMLButtonElement>('button[type=submit]')!.click());
  const second = [...container.querySelectorAll<HTMLButtonElement>('button[aria-pressed]')].find(el => el.textContent === 'repo2')!;
  assert.ok(second, 'repository selection is keyboard accessible');
  await act(async () => second.click());
  const textarea = container.querySelector('textarea')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(dom.window.HTMLTextAreaElement.prototype, 'value')!.set!.call(textarea, 'next repository draft');
    textarea.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    resolve(Response.json({ ...status, clean: true, fileCount: 0, files: [] }));
    await new Promise(done => setTimeout(done, 10));
  });
  assert.equal(second.getAttribute('aria-pressed'), 'true');
  assert.equal(container.querySelector('textarea')!.value, 'next repository draft');
});

test('truncated branches in the picker reveal their full name in a tooltip on hover or focus', async t => {
  const { container } = await setup(t);
  const longBranch = 'origin/codex/code-safety-lifecycle-routing-regression-fix';
  const shortBranch = 'main';
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    assert.ok(String(url).includes('/project/git/branches'), `unexpected request ${url}`);
    return Response.json({
      rootID: 'root',
      branches: [
        { name: longBranch, remote: true, current: true },
        { name: shortBranch, remote: false, current: false },
      ],
    });
  });
  const trigger = [...container.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent?.startsWith('main'))!;
  await act(async () => {
    trigger.click();
    await new Promise(done => setTimeout(done, 20));
  });
  const findBranchButton = (name: string) => [...document.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent === name)!;
  const longButton = findBranchButton(longBranch);
  const shortButton = findBranchButton(shortBranch);
  assert.ok(longButton && shortButton, 'branch buttons render inside the popover');
  assert.equal(longButton.getAttribute('aria-disabled'), 'true');

  const longSpan = longButton.querySelector('span')!;
  const shortSpan = shortButton.querySelector('span')!;
  Object.defineProperty(longSpan, 'clientWidth', { configurable: true, value: 180 });
  Object.defineProperty(longSpan, 'scrollWidth', { configurable: true, value: 320 });
  Object.defineProperty(shortSpan, 'clientWidth', { configurable: true, value: 180 });
  Object.defineProperty(shortSpan, 'scrollWidth', { configurable: true, value: 60 });

  await act(async () => {
    longButton.focus();
    await new Promise(done => setTimeout(done, 20));
  });
  assert.equal(document.querySelector('[role="tooltip"]')?.textContent, longBranch);

  await act(async () => {
    longButton.blur();
    shortButton.focus();
    await new Promise(done => setTimeout(done, 20));
  });
  assert.equal(document.querySelector('[role="tooltip"]'), null);
});

function modelOption(provider: string, model: string, account?: string) {
  const value = JSON.stringify(account ? [provider, model, account] : [provider, model]);
  const option = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(el => el.dataset.value === value);
  assert.ok(option, `model option ${value} is available`);
  return option;
}

test('first-use selection generates once and follows the project across sessions and repositories', async t => {
  const ui = await setup(t, 0, 2, 'project-model', 'first');
  const provider = 'test-profile', model = 'draft-model';
  const drafts: Record<string, string>[] = [];
  const writes: Array<{ operation: string; message?: string }> = [];
  const catalog = { providers: [{ id: provider, displayName: 'Test profile', models: [{ id: model }, { id: 'other-model' }] }] };
  ui.client.setQueryData(['providers'], catalog);
  const serve = async (url: string, init: RequestInit) => {
    if (String(url).endsWith('/commit/draft')) {
      drafts.push(JSON.parse(String(init.body)));
      return Response.json({ message: 'feat: generated' });
    }
    if (String(url).endsWith('/git/commit') || String(url).endsWith('/git/publish')) {
      writes.push({ operation: String(url).split('/').at(-1)!, ...JSON.parse(String(init.body)) });
      return Response.json({ ...status, clean: true, fileCount: 0, files: [], head: 'generated-commit' });
    }
    if (String(url).includes('/project/git/log?')) return Response.json({ rootID: 'root', commits: [] });
    if (String(url).endsWith('/codex/account')) return Response.json({ installed: false, accounts: [] });
    if (String(url).endsWith('/desktop/agents')) return Response.json({ agents: [] });
    throw new Error('unexpected request ' + url);
  };
  t.mock.method(globalThis, 'fetch', serve);
  const pencil = (container: HTMLElement) => container.querySelector<HTMLButtonElement>(`[aria-label="${translate('project.gitGenerateCommitMessage')}"]`)!;
  const chooser = () => ui.container.querySelector<HTMLButtonElement>(`[aria-label="${translate('picker.selectModel')}"]`)!;
  const click = async (element: HTMLElement) => act(async () => element.click());
  const option = (id: string) => modelOption(provider, id);
  async function checkGenerateTooltip(container: HTMLElement, choice: string) {
    const button = pencil(container);
    await act(async () => button.focus());
    const tooltip = document.getElementById(button.getAttribute('aria-describedby')!);
    assert.equal(tooltip?.getAttribute('role'), 'tooltip');
    assert.equal(tooltip.textContent, [translate('project.gitGenerateCommitMessage'), choice].join(' · '));
    await act(async () => button.blur());
  }
  async function checkPickerOwner(opener: HTMLButtonElement, other: HTMLButtonElement) {
    const dialog = document.querySelector('[role="dialog"]')!;
    assert.equal(opener.getAttribute('aria-controls'), dialog.id);
    assert.equal(opener.getAttribute('aria-expanded'), 'true');
    assert.notEqual(other.getAttribute('aria-expanded'), 'true');
    assert.ok(document.activeElement === dialog.querySelector('[role=combobox]'), 'the picker focuses search even with an existing selection');
    await act(async () => dialog.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
    assert.ok(!document.querySelector('[role="dialog"]'), 'Escape closes the picker');
    assert.ok(document.activeElement === opener, 'focus returns to the opener');
  }
  await click(pencil(ui.container));
  await checkPickerOwner(pencil(ui.container), chooser());
  await click(pencil(ui.container));
  assert.equal(drafts.length, 0);
  await click(option(model));
  assert.deepEqual(drafts, [{ rootID: 'root', provider, model, language: 'en' }]);
  assert.equal(ui.textarea.value, 'feat: generated');
  const publish = [...ui.container.querySelectorAll('button')].find(el => el.textContent === translate('project.gitCommitAndPublish'));
  assert.equal(publish?.disabled, false);
  await checkGenerateTooltip(ui.container, 'Test profile · Draft Model');
  const { useModelDisplayNameStore } = await server.ssrLoadModule('/src/state/modelDisplayNameStore.ts');
  const { byKey } = useModelDisplayNameStore.getState();
  try {
    await act(() => useModelDisplayNameStore.setState({ byKey: { ...byKey, [provider + ':' + model]: 'Renamed model' } }));
    await checkGenerateTooltip(ui.container, 'Test profile · Renamed model');
  } finally {
    await act(() => useModelDisplayNameStore.setState({ byKey }));
  }
  assert.equal(writes.length, 0, 'generating a message never commits or publishes on its own');
  await click(publish!);
  assert.deepEqual(writes.map(request => request.operation), ['commit', 'publish']);
  assert.equal(writes[0].message, 'feat: generated');
  await click([...ui.container.querySelectorAll('span')].find(el => el.textContent === 'repo2')!);
  await click(pencil(ui.container));
  assert.deepEqual(drafts.at(-1), { rootID: 'root2', provider, model, language: 'en' });

  const another = await setup(t, 0, 1, 'project-model', 'second');
  t.mock.method(globalThis, 'fetch', serve);
  await click(pencil(another.container));
  assert.equal(drafts.length, 3);
  assert.equal(another.textarea.value, 'feat: generated');

  await click(chooser());
  await checkPickerOwner(chooser(), pencil(ui.container));
  await act(async () => chooser().dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true })));
  await click(option('other-model'));
  assert.equal(drafts.length, 3, 'changing an existing selection only updates the binding');
  await checkGenerateTooltip(another.container, 'Test profile · Other Model');

  const unbound = await setup(t, 0, 1, undefined, 'third');
  unbound.client.setQueryData(['providers'], { providers: [{ ...catalog.providers[0], displayName: 'Test profile · Team' }] });
  t.mock.method(globalThis, 'fetch', serve);
  await click(pencil(unbound.container));
  assert.equal(drafts.length, 3);
  assert.ok(option(model));
  await click(option(model));
  assert.equal(drafts.at(-1)?.model, model);
  await checkGenerateTooltip(ui.container, 'Test profile · Other Model');
  await click(chooser());
  const clear = document.querySelector<HTMLButtonElement>(`[role="dialog"] button[aria-label="${translate('project.gitClearModel')}"]`)!;
  await act(async () => clear.focus());
  const enter = new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
  await act(async () => clear.dispatchEvent(enter));
  assert.equal(enter.defaultPrevented, false, 'Enter on Clear must reach the native button activation');
  // JSDOM does not synthesize the button click for an uncancelled Enter.
  await click(clear);
  await checkGenerateTooltip(another.container, translate('picker.selectModel'));
  await checkGenerateTooltip(unbound.container, 'Test profile · Team · Draft Model');
  assert.equal(JSON.parse(localStorage.getItem('pudding.gitCommitModels')!).state.selections['project:project-model'], undefined);
  await click(pencil(another.container));
  assert.equal(drafts.length, 4, 'the first click after clearing opens the picker without generating');
});

test('Git drafts use the selected custom ACP profile and only refresh its unavailable model list', async t => {
  const ui = await setup(t, 0, 1, 'acp-draft');
  const provider = 'local_agent:acp_fixture';
  const agent = { id: provider, displayName: 'My CLI', command: 'my-cli', args: ['acp'], enabled: true };
  ui.client.setQueryData(queryKeys.agents(), { agents: [agent] });
  ui.client.setQueryData(queryKeys.providers(), { providers: [] });
  const catalog = (id: string) => ({
    status: 'ready', image: false, audio: false, embeddedContext: false,
    models: [{ id, displayName: id, reasoningOptions: [], defaultReasoning: '' }],
  });
  ui.client.setQueryData(queryKeys.acpCatalog(provider), catalog('old'));
  const requests: string[] = [];
  const attempts: unknown[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    const query = new URL(url, 'http://localhost');
    if (query.pathname === '/desktop/codex/account') return Response.json({ installed: false, accounts: [] });
    if (query.pathname === '/desktop/acp-catalog') {
      requests.push(query.searchParams.get('provider')!);
      return Response.json(catalog('new'));
    }
    assert.ok(query.pathname.endsWith('/commit/draft'));
    const body = JSON.parse(String(init.body));
    attempts.push([body.provider, body.model]);
    return body.model === 'old' ? Response.json({ error: 'no_model' }, { status: 400 }) : Response.json({ message: 'fix: ACP' });
  });
  await act(async () => ui.container.querySelector<HTMLButtonElement>(`[aria-label="${translate('project.gitGenerateCommitMessage')}"]`)!.click());
  await act(async () => modelOption(provider, 'old').click());
  await waitFor(() => document.querySelector('[role="option"][aria-label="new"]') != null, 'replacement ACP model is loaded');
  assert.deepEqual(requests, [provider]);
  assert.deepEqual(attempts, [[provider, 'old']]);
  await act(async () => modelOption(provider, 'new').click());
  assert.deepEqual(attempts, [[provider, 'old'], [provider, 'new']]);
  assert.equal(ui.textarea.value, 'fix: ACP');
});

test('Git stores the selected Codex registration even for matching model names and emails', async t => {
  const ui = await setup(t, 0, 1, 'codex-project');
  const provider = 'local_agent:codex', model = 'fixture';
  const accounts = ['personal', 'work'].map(id => ({ id, email: 'same@example.test', signedIn: true, planEnabled: true }));
  const requests: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    const query = new URL(url, 'http://localhost');
    if (query.pathname.endsWith('/codex/account')) return Response.json({ installed: true, accounts, active: 'personal', pending: false });
    if (query.pathname.endsWith('/codex/models')) {
      assert.ok(accounts.some(a => a.id === query.searchParams.get('account')));
      return Response.json({ models: [{ id: model, displayName: 'Fixture', reasoningOptions: [], defaultReasoning: '' }] });
    }
    if (query.pathname.endsWith('/desktop/agents')) return Response.json({ agents: [] });
    assert.ok(query.pathname.endsWith('/commit/draft'), query.pathname);
    const body = JSON.parse(String(init.body));
    assert.equal(body.provider, provider);
    assert.equal(body.model, model);
    requests.push(body.codexAccountID);
    return Response.json({ message: 'fix: draft' });
  });
  const generate = () => ui.container.querySelector<HTMLButtonElement>(`[aria-label="${translate('project.gitGenerateCommitMessage')}"]`)!;
  const click = async (element: HTMLElement) => act(async () => { element.click(); await new Promise(done => setTimeout(done, 0)); });
  await click(generate());
  for (let i = 0; i < 20 && ![...document.querySelectorAll<HTMLElement>('[role="option"]')].some(item => item.dataset.value === JSON.stringify([provider, model, 'work'])); i++) {
    await act(async () => new Promise(done => setTimeout(done, 5)));
  }
  await click(modelOption(provider, model, 'work'));
  await click(generate());
  assert.deepEqual(requests, ['work', 'work']);
  await click(ui.container.querySelector<HTMLButtonElement>(`[aria-label="${translate('picker.selectModel')}"]`)!);
  assert.equal(modelOption(provider, model, 'work').dataset.checked, 'true');
  assert.equal(modelOption(provider, model, 'personal').dataset.checked, 'false');
  await click(modelOption(provider, model, 'personal'));
  await click(generate());
  assert.deepEqual(requests, ['work', 'work', 'personal']);
});

test('a removed commit model opens the picker and waits for an explicit replacement', async t => {
  const ui = await setup(t, 0, 1, 'removed-model');
  ui.client.setQueryData(['providers'], { providers: [{ id: 'p', displayName: 'P', models: [{ id: 'gone' }, { id: 'replacement' }] }] });
  const attempts: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    if (String(url).endsWith('/codex/account')) return Response.json({ installed: false, accounts: [] });
    if (String(url).endsWith('/desktop/agents')) return Response.json({ agents: [] });
    if (String(url).endsWith('/providers')) return Response.json({ providers: [{ id: 'p', displayName: 'P', protocol: 'openai-compatible', baseURL: '', apiKeySet: true, models: [{ id: 'replacement' }] }] });
    assert.ok(String(url).endsWith('/commit/draft'));
    const { model } = JSON.parse(String(init.body));
    attempts.push(model);
    return model === 'gone' ? Response.json({ error: 'no_model' }, { status: 400 }) : Response.json({ message: 'fix: replacement' });
  });
  const select = async (id: string) => act(async () => modelOption('p', id).click());
  await act(async () => ui.container.querySelector<HTMLButtonElement>(`[aria-label="${translate('project.gitGenerateCommitMessage')}"]`)!.click());
  await select('gone');
  assert.deepEqual(attempts, ['gone']);
  await select('replacement');
  assert.deepEqual(attempts, ['gone', 'replacement']);
  assert.equal(ui.textarea.value, 'fix: replacement');
});

test('commit model picker shows loading only while empty and searches available provider groups during refresh', async t => {
  const ui = await setup(t, 0, 1, 'model-search');
  const catalog = { providers: [
    { id: 'p1', displayName: 'One', models: [{ id: 'engine-a', displayName: 'Flash' }] },
    { id: 'p2', displayName: 'Two', models: [{ id: 'engine-b', displayName: 'Flash' }, { id: 'other' }] },
  ] };
  ui.client.setQueryData(['providers'], { providers: [] });
  const accountRefresh = Promise.withResolvers<Response>();
  t.after(() => accountRefresh.resolve(Response.json({ installed: false, accounts: [] })));
  const requests: Record<string, string>[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    if (String(url).endsWith('/codex/account')) return accountRefresh.promise;
    if (String(url).endsWith('/desktop/agents')) return Response.json({ agents: [] });
    assert.ok(String(url).endsWith('/commit/draft'));
    requests.push(JSON.parse(String(init.body)));
    return Response.json({ message: 'fix: draft' });
  });
  const click = async (element: HTMLElement) => act(async () => element.click());
  const optionLabels = () => [...document.querySelectorAll<HTMLElement>('[role="option"]')].map(item => item.getAttribute('aria-label'));
  await click(ui.container.querySelector<HTMLButtonElement>(`[aria-label="${translate('project.gitGenerateCommitMessage')}"]`)!);
  const status = () => document.querySelector('[role="dialog"] [role="status"]');
  assert.equal(status()?.textContent, translate('common.loading'));
  await act(async () => {
    ui.client.setQueryData(['providers'], catalog);
    await new Promise(done => setTimeout(done, 0));
  });
  assert.equal(status(), null);
  assert.deepEqual(optionLabels(), ['Flash', 'Flash', 'Other']);
  const groups = [...document.querySelectorAll<HTMLElement>('[role="listbox"] [role="group"]')];
  assert.deepEqual(groups.map(group => group.querySelectorAll('[role="option"]').length), [1, 2]);
  const search = document.querySelector<HTMLInputElement>('input[role="combobox"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')!.set!.call(search, 'Two engine-b');
    search.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  });
  assert.deepEqual(optionLabels(), ['Flash']);
  await act(async () => search.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
  assert.deepEqual(requests, [{ rootID: 'root', provider: 'p2', model: 'engine-b', language: 'en' }]);
});

async function waitFor(check: () => boolean, message: string) {
  const deadline = Date.now() + 5000;
  while (!check() && Date.now() < deadline) await act(async () => { await new Promise(resolve => setTimeout(resolve, 15)); });
  assert.ok(check(), message);
}

async function setupSurface(t: any, options: { upstream?: string; remote?: boolean; active?: boolean; detached?: boolean; width?: number } = {}) {
  setLocale('en');
  t.mock.getter(dom.window.HTMLElement.prototype, 'clientWidth', () => options.width ?? 900);
  localStorage.removeItem('pudding.project.workspace.v1');
  await act(async () => fileDrafts.clearProjectFileDrafts());
  const roots = ['root', 'root2'].map((id, index) => ({ id, name: index ? 'repo2' : 'repo', path: `/workspace/${id}` }));
  const statuses: Record<string, any> = Object.fromEntries(roots.map(root => [root.id, {
    ...status, rootID: root.id, upstream: options.upstream,
    ...(options.detached ? { detached: true, branch: undefined } : {}),
  }]));
  const calls: Array<{ operation: string; sessionID: string; rootID: string; [key: string]: unknown }> = [];
  let serveOperation = async (request: typeof calls[number]) => {
    if (request.operation === 'commit') statuses[request.rootID] = { ...statuses[request.rootID], clean: true, fileCount: 0, stagedCount: 0, unstagedCount: 0, files: [] };
    return Response.json(statuses[request.rootID]);
  };
  t.mock.method(globalThis, 'fetch', async (url: string, init?: RequestInit) => {
    const address = new URL(String(url), 'http://localhost');
    const sessionID = decodeURIComponent(address.pathname.match(/\/sessions\/([^/]+)/)?.[1] || 'surface');
    if (address.pathname.endsWith('/project/file') && init?.method === 'POST') {
      const body = JSON.parse(String(init.body));
      calls.push({ ...body, operation: 'create', sessionID });
      return Response.json({ rootID: body.rootID, path: body.parentPath + '/' + body.name, name: body.name, type: 'file' });
    }
    if (address.pathname.endsWith('/project/tree')) {
      const rootID = address.searchParams.get('rootID');
      return Response.json(rootID ? { rootID, path: address.searchParams.get('path') || '.', entries: [], truncated: false } : { projectID: 'project', roots });
    }
    if (address.pathname.endsWith('/project/git/status')) return Response.json(statuses[address.searchParams.get('rootID')!]);
    if (address.pathname.endsWith('/project/git/log')) return Response.json({ rootID: address.searchParams.get('rootID'), commits: [] });
    if (address.pathname.endsWith('/project/git/branches') && !init?.method) return Response.json({ rootID: address.searchParams.get('rootID'), branches: [{ name: 'main', remote: false, current: false }, { name: 'origin/other', remote: true, current: false }] });
    const operation = address.pathname.match(/\/project\/git\/(fetch|pull|push|publish|commit|stage|unstage|branches\/switch)$/)?.[1];
    assert.ok(operation, `unexpected Git surface request ${url}`);
    const request = { ...JSON.parse(String(init?.body)), operation, sessionID };
    calls.push(request);
    return serveOperation(request);
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { gcTime: Infinity } } });
  client.setQueryData(queryKeys.settings(), { settings: {} });
  const seed = (sessionID: string) => {
    client.setQueryData(queryKeys.projectBrowserRoots(sessionID), { projectID: 'project', roots });
    roots.forEach(root => client.setQueryData(queryKeys.projectGitStatus(sessionID, root.id), statuses[root.id]));
  };
  seed('surface'); seed('other');
  const container = document.body.appendChild(document.createElement('div'));
  const root = createRoot(container);
  let current = { sessionID: 'surface', active: options.active ?? true };
  const render = async (changes: Partial<typeof current> = {}) => {
    current = { ...current, ...changes };
    await act(async () => root.render(createElement(QueryClientProvider, { client },
      createElement(ClientCapabilitiesContext.Provider, { value: options.remote ? remoteCapabilities : desktopCapabilities },
        createElement(AppTooltipProvider, { delayDuration: 0 }, createElement(ProjectBrowserSurface, {
          ...current, projectStateReady: true, token: 'token', previewTabs: [],
          onActivatePreview() {}, onClosePreviews() {}, onDeactivatePreview() {},
        }))))));
  };
  const button = (label: string) => [...container.querySelectorAll<HTMLButtonElement>('button')].find(element => element.getAttribute('aria-label') === label || element.textContent === label);
  const click = async (label: string) => {
    const target = button(label);
    assert.ok(target, `button ${label} is available`);
    await act(async () => target.click());
  };
  const git = async () => {
    await click(translate('project.git'));
    await waitFor(() => Boolean(container.querySelector('[data-project-git-list]')), 'Git panel is visible');
  };
  const files = async () => {
    await click(translate('project.browserFiles'));
    await waitFor(() => !container.querySelector('[data-project-git-list]'), 'File view unmounts the Git panel');
  };
  const writeMessage = async (text: string) => {
    const textarea = container.querySelector<HTMLTextAreaElement>(`textarea[aria-label="${translate('project.gitCommitMessage')}"]`)!;
    assert.ok(textarea);
    await act(async () => {
      Object.getOwnPropertyDescriptor(dom.window.HTMLTextAreaElement.prototype, 'value')!.set!.call(textarea, text);
      textarea.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    });
  };
  const refreshStatus = async () => {
    await act(async () => {
      await client.refetchQueries({ queryKey: ['session', current.sessionID, 'project', 'git', 'status'] });
      await new Promise(resolve => setTimeout(resolve, 0));
    });
  };
  t.after(async () => { await act(async () => { root.unmount(); fileDrafts.clearProjectFileDrafts(); }); client.clear(); localStorage.removeItem('pudding.project.workspace.v1'); container.remove(); });
  await render();
  return { container, client, calls, statuses, render, button, click, git, files, writeMessage, refreshStatus,
    serve: (handler: typeof serveOperation) => { serveOperation = handler; } };
}

test('the project surface preserves commit drafts and repository selection across file views and isolates conversations', async t => {
  const ui = await setupSurface(t);
  await ui.git();
  await ui.writeMessage('first repository draft');
  await ui.click('repo2');
  await ui.writeMessage('second repository draft');
  await ui.files();
  await ui.git();
  assert.equal(ui.button('repo2')?.getAttribute('aria-pressed'), 'true');
  assert.equal(ui.container.querySelector('textarea')?.value, 'second repository draft');
  await ui.render({ sessionID: 'other' });
  await ui.git();
  assert.equal(ui.button('repo')?.getAttribute('aria-pressed'), 'true');
  assert.equal(ui.container.querySelector('textarea')?.value, '');
  await ui.writeMessage('other conversation draft');
  await ui.render({ sessionID: 'surface' });
  await ui.git();
  assert.equal(ui.button('repo2')?.getAttribute('aria-pressed'), 'true');
  assert.equal(ui.container.querySelector('textarea')?.value, 'second repository draft');
  await ui.click(translate('project.gitCommitAll'));
  await waitFor(() => !ui.container.querySelector('textarea'), 'successful commit clears its draft and displays a clean worktree');
  await ui.click('repo');
  assert.equal(ui.container.querySelector('textarea')?.value, 'first repository draft');
  await ui.render({ sessionID: 'other' });
  await ui.git();
  assert.equal(ui.container.querySelector('textarea')?.value, 'other conversation draft');
});

test('remote controls keep fetch/pull available and disable push only when tracking a present upstream at ahead 0', async t => {
  const ui = await setupSurface(t, { upstream: 'origin/main' });
  assert.equal(ui.calls.length, 0, 'the files view does not fetch remotes');
  await ui.git();
  await waitFor(() => ui.calls.length === 1 && !ui.button(translate('project.gitFetch'))!.disabled, 'selected repository finishes its first check');
  assert.deepEqual(ui.calls.map(({ operation, rootID }) => [operation, rootID]), [['fetch', 'root']]);
  for (const key of ['gitFetch', 'gitPull']) assert.equal(ui.button(translate(`project.${key}`))?.disabled, false);
  assert.equal(ui.button(translate('project.gitPush'))?.disabled, true);
  await ui.refreshStatus(); await ui.refreshStatus();
  assert.equal(ui.calls.length, 1, 'local status refreshes do not repeat remote checks');
  await ui.click('repo2');
  await waitFor(() => ui.calls.length === 2 && !ui.button(translate('project.gitFetch'))!.disabled, 'only newly selected repository is checked');
  assert.equal(ui.calls[1].rootID, 'root2');
  ui.statuses.root2 = { ...ui.statuses.root2, clean: true, files: [], fileCount: 0, stagedCount: 0, unstagedCount: 0 };
  await ui.refreshStatus();
  await waitFor(() => Boolean(ui.container.textContent?.includes(translate('project.gitCleanTitle'))), 'local status refresh displays a clean worktree');
  for (const key of ['gitFetch', 'gitPull']) assert.equal(ui.button(translate(`project.${key}`))?.disabled, false, key);
  assert.equal(ui.button(translate('project.gitPush'))?.disabled, true);
  await ui.click(translate('project.gitFetch'));
  await waitFor(() => !ui.button(translate('project.gitPull'))!.disabled, 'manual fetch completes');
  await ui.click(translate('project.gitPull'));
  await waitFor(() => !ui.button(translate('project.gitFetch'))!.disabled, 'pull completes');
  ui.statuses.root2 = { ...ui.statuses.root2, ahead: 1 };
  await ui.refreshStatus();
  await waitFor(() => !ui.button(translate('project.gitPush'))!.disabled, 'unpushed commits enable push');
  ui.serve(async request => {
    if (request.operation === 'push') ui.statuses[request.rootID] = { ...ui.statuses[request.rootID], ahead: 0 };
    return Response.json(ui.statuses[request.rootID]);
  });
  await ui.click(translate('project.gitPush'));
  await waitFor(() => ui.button(translate('project.gitPush'))!.disabled && !ui.button(translate('project.gitFetch'))!.disabled, 'push completes and disables push again at ahead 0');
  assert.deepEqual(ui.calls.slice(2).map(({ operation, rootID }) => [operation, rootID]), [['fetch', 'root2'], ['pull', 'root2'], ['push', 'root2']]);
  await ui.files(); await ui.git();
  await waitFor(() => ui.calls.length === 6, 're-entering the Git panel checks its retained selection once');
  assert.equal(ui.calls.at(-1)?.rootID, 'root2');
  await ui.render({ sessionID: 'other' });
  assert.equal(ui.container.querySelector('[data-project-git-list]'), null, 'changing conversations returns to the file view');
  assert.equal(ui.calls.length, 6, 'the new conversation does not check remotes before its Git panel is opened');
});

test('local repositories keep manual checking and publishing without an automatic remote request', async t => {
  const ui = await setupSurface(t);
  await ui.git();
  assert.equal(ui.calls.length, 0);
  assert.equal(ui.button(translate('project.gitPull'))?.disabled, true);
  assert.equal(ui.button(translate('project.gitFetch'))?.disabled, false);
  assert.equal(ui.button(translate('project.gitPublishBranch'))?.disabled, false);
  assert.ok(ui.container.textContent?.includes(translate('project.gitNoUpstream')));
  await ui.click(translate('project.gitFetch'));
  await waitFor(() => !ui.button(translate('project.gitPublishBranch'))!.disabled, 'manual check without upstream completes');
  await ui.click(translate('project.gitPublishBranch'));
  await waitFor(() => ui.calls.length === 2, 'publish is a separate explicit operation');
  assert.deepEqual(ui.calls.map(call => call.operation), ['fetch', 'publish']);
});

test('commit and push uses the staged scope and the original repository even after switching', async t => {
  const ui = await setupSurface(t, { upstream: 'origin/main' });
  ui.statuses.root = { ...ui.statuses.root, stagedCount: 1, ahead: 2 };
  await ui.refreshStatus();
  await ui.git();
  await ui.writeMessage('  staged only  ');
  const action = translate('project.gitCommitAndPush');
  await waitFor(() => ui.button(action)?.disabled === false, 'the remote check has completed');
  await act(async () => ui.button(action)!.focus());
  const hint = document.querySelector('[role=tooltip]')?.textContent;
  assert.ok(hint?.includes(translate('project.gitCommitStaged')));
  assert.ok(hint?.includes('origin/main'));
  assert.ok(hint?.includes(translate('project.gitPushIncludes', { count: 2 })));

  const commit = Promise.withResolvers<Response>();
  const push = Promise.withResolvers<Response>();
  ui.serve(async request => {
    if (request.operation === 'commit') return commit.promise;
    if (request.operation === 'push') return push.promise;
    return Response.json(ui.statuses[request.rootID]);
  });
  await ui.click(action);
  await waitFor(() => Boolean(ui.button(translate('project.gitCommitting'))?.disabled), 'submitting locks the action');
  assert.deepEqual(ui.calls.map(call => call.operation), ['fetch', 'commit']);
  const submitted = ui.calls[1];
  assert.equal(submitted.message, 'staged only');
  assert.equal(submitted.stageAll, false);
  assert.equal(submitted.expectedRevision, status.revision);
  assert.ok(submitted.clientRequestID);
  await ui.click('repo2');
  await ui.writeMessage('unrelated draft');
  ui.statuses.root = { ...ui.statuses.root, stagedCount: 0, head: 'committed', ahead: 3 };
  await act(async () => commit.resolve(Response.json(ui.statuses.root)));
  await waitFor(() => ui.calls.some(call => call.operation === 'push'), 'push starts after commit succeeds');
  assert.deepEqual(ui.calls.filter(call => call.operation !== 'fetch').map(call => [call.operation, call.rootID]), [['commit', 'root'], ['push', 'root']]);
  assert.equal(ui.button('repo2')?.getAttribute('aria-pressed'), 'true');
  assert.equal(ui.container.querySelector('textarea')?.value, 'unrelated draft');
  await ui.click('repo');
  await waitFor(() => Boolean(ui.button(translate('project.gitPush'))?.textContent?.includes(translate('project.gitPushing'))), 'push is in progress');
  assert.equal(ui.button(translate('project.gitPush'))?.disabled, true);
  assert.equal(ui.container.querySelector('textarea')?.value, '', 'commit clears its draft even when working changes remain');
  ui.statuses.root = { ...ui.statuses.root, ahead: 0 };
  await act(async () => push.resolve(Response.json(ui.statuses.root)));
  await waitFor(() => ui.button(translate('project.gitFetch'))?.disabled === false, 'repository unlocks');
  assert.equal(ui.button(translate('project.gitPush'))?.disabled, true);
});

for (const publish of [false, true]) test(`successful local commit with failed ${publish ? 'publication' : 'push'} retries only the remote step`, async t => {
  const operation = publish ? 'publish' : 'push';
  const action = translate(publish ? 'project.gitCommitAndPublish' : 'project.gitCommitAndPush');
  const retry = translate(publish ? 'project.gitRetryPublish' : 'project.gitRetryPush');
  const errors = t.mock.method(toast, 'error', () => {});
  const ui = await setupSurface(t, { upstream: publish ? undefined : 'origin/main' });
  if (publish) {
    ui.statuses.root = { ...ui.statuses.root, head: undefined };
    await ui.refreshStatus();
  }
  await ui.git();
  assert.equal(ui.button(action)?.disabled, true);
  await ui.writeMessage('publish saved changes');
  await waitFor(() => ui.button(action)?.disabled === false, 'a new commit can be sent with no previous commits waiting');
  assert.equal(ui.button(translate(publish ? 'project.gitPublishBranch' : 'project.gitPush'))?.disabled, true);
  let failed = false;
  ui.serve(async request => {
    if (request.operation === 'commit') {
      ui.statuses.root = { ...ui.statuses.root, clean: true, fileCount: 0, files: [], unstagedCount: 0, head: 'new-head', ahead: publish ? 0 : 1 };
    } else if (request.operation === operation) {
      if (!failed) {
        failed = true;
        return Response.json({ error: `git_${operation}_failed`, detail: 'Remote rejected' }, { status: 502 });
      }
      ui.statuses.root = { ...ui.statuses.root, upstream: 'origin/main', ahead: 0 };
    }
    return Response.json(ui.statuses[request.rootID]);
  });
  await ui.click(action);
  await waitFor(() => ui.button(retry)?.disabled === false, 'retry is available even on the clean worktree');
  assert.equal(ui.container.querySelector('textarea'), null);
  assert.equal(errors.mock.callCount(), 1);
  assert.equal(errors.mock.calls[0].arguments[0], translate(publish ? 'project.gitCommittedPublishFailed' : 'project.gitCommittedPushFailed'));
  assert.equal(errors.mock.calls[0].arguments[1].description, 'Remote rejected');
  await ui.click(retry);
  await waitFor(() => ui.button(translate('project.gitPull'))?.disabled === false && ui.button(translate('project.gitPush'))?.disabled === true, 'retry reaches the tracked, synchronized state');
  const writes = ui.calls.filter(call => call.operation !== 'fetch');
  assert.equal(writes[0].stageAll, true);
  assert.deepEqual(writes.map(call => call.operation), ['commit', operation, operation]);
});

test('a lost commit response never starts a push, including when confirming the original commit', async t => {
  const ui = await setupSurface(t, { upstream: 'origin/main' });
  await ui.git();
  await ui.writeMessage('check original commit');
  const action = translate('project.gitCommitAndPush');
  await waitFor(() => ui.button(action)?.disabled === false, 'commit and push is enabled');
  ui.serve(async () => { throw new TypeError('response lost'); });
  await ui.click(action);
  const confirm = translate('project.gitConfirmCommit');
  await waitFor(() => ui.button(confirm)?.disabled === false, 'original commit needs confirmation');
  assert.equal(ui.button(action), undefined);
  assert.equal(ui.container.querySelector('textarea')?.value, 'check original commit');
  ui.serve(async () => Response.json(ui.statuses.root));
  await ui.click(confirm);
  await waitFor(() => ui.container.querySelector('textarea')?.value === '', 'original commit was confirmed');
  assert.deepEqual(ui.calls.map(call => call.operation), ['fetch', 'commit', 'commit']);
  assert.equal(ui.calls[1].clientRequestID, ui.calls[2].clientRequestID);
});

test('hidden workspaces and read-only clients do not start automatic remote operations', async t => {
  const hidden = await setupSurface(t, { upstream: 'origin/main', active: false, width: 300 });
  await hidden.git();
  assert.equal(hidden.calls.length, 0);
  await hidden.render({ active: true });
  await waitFor(() => hidden.calls.length === 1 && !hidden.button(translate('project.gitFetch'))!.disabled, 'showing the selected Git panel starts one check');
  await hidden.click('new.ts');
  await hidden.render({ active: false });
  await hidden.render({ active: true });
  assert.equal(hidden.calls.length, 1, 'returning to a narrow file viewer does not check its hidden Git sidebar');

  const remote = await setupSurface(t, { upstream: 'origin/main', remote: true });
  await remote.git();
  assert.equal(remote.calls.length, 0);
  for (const key of ['gitFetch', 'gitPull', 'gitPush']) assert.equal(remote.button(translate(`project.${key}`))?.disabled, true);
  assert.equal(remote.container.querySelector('button[type=submit]'), null);
  assert.equal(remote.button(translate('project.gitCommitAndPush')), undefined);
});

test('failed checks never claim synchronization and a successful pull clears the error with freshly checked counts', async t => {
  const ui = await setupSurface(t, { upstream: 'origin/main' });
  ui.statuses.root = { ...ui.statuses.root, ahead: 2, behind: 1 };
  await ui.refreshStatus();
  ui.serve(async request => {
    if (request.operation === 'fetch') {
      return Response.json({ error: 'git_fetch_failed', detail: 'Authentication required' }, { status: 400 });
    }
    ui.statuses[request.rootID] = { ...ui.statuses[request.rootID], behind: 0, ahead: 2 };
    return Response.json(ui.statuses[request.rootID]);
  });
  await ui.git();
  await waitFor(() => Boolean(ui.container.querySelector('[role=alert]')), 'fetch failure remains visible beside the remote controls');
  assert.ok(ui.container.querySelector('[role=alert]')?.textContent?.includes('Authentication required'));
  assert.equal(ui.container.textContent?.includes(translate('project.gitCleanSubtitle')), false);
  assert.equal(ui.button(translate('project.gitPull'))?.textContent?.includes('1'), false);
  assert.equal(ui.button(translate('project.gitPush'))?.textContent?.includes('2'), false);
  await ui.click(translate('project.gitPull'));
  await waitFor(() => !ui.container.querySelector('[role=alert]') && Boolean(ui.button(translate('project.gitPush'))?.textContent?.includes('2')), 'successful pull replaces the failed check with fresh remote counts');
  assert.equal(ui.button(translate('project.gitPull'))?.textContent?.includes('1'), false);
  assert.deepEqual(ui.calls.map(call => call.operation), ['fetch', 'pull']);
});

test('a missing upstream is reported without zero counts and can be restored by pushing', async t => {
  const upstream = 'fork/main';
  const ui = await setupSurface(t, { upstream });
  ui.statuses.root = { ...ui.statuses.root, upstreamMissing: true };
  await ui.refreshStatus();
  await ui.git();
  await waitFor(() => ui.calls.length === 1 && !ui.button(translate('project.gitFetch'))!.disabled, 'the check confirms the configured upstream is missing');
  const missing = translate('project.gitUpstreamMissing', { upstream });
  assert.ok(ui.container.textContent?.includes(missing));
  assert.equal(ui.button(translate('project.gitPull'))?.disabled, true);
  assert.equal(ui.button(translate('project.gitPush'))?.disabled, false);
  ui.serve(async request => {
    if (request.operation === 'push') ui.statuses[request.rootID] = { ...ui.statuses[request.rootID], upstreamMissing: false };
    return Response.json(ui.statuses[request.rootID]);
  });
  await ui.click(translate('project.gitPush'));
  await waitFor(() => !ui.container.textContent?.includes(missing) && !ui.button(translate('project.gitPull'))!.disabled && ui.button(translate('project.gitPush'))!.disabled, 'pushing restores the upstream and disables push at ahead 0');
  assert.equal(ui.container.textContent?.includes(missing), false);
  assert.deepEqual(ui.calls.map(call => [call.operation, call.rootID]), [['fetch', 'root'], ['push', 'root']], 'the existing configured remote is pushed rather than republished');
});

test('opening another repository branch menu keeps the active repository selected and closes cleanly while busy', async t => {
  const ui = await setupSurface(t, { upstream: 'origin/main' });
  ui.statuses.root2 = { ...ui.statuses.root2, branch: 'review-menu', clean: true, fileCount: 0, stagedCount: 0, unstagedCount: 0, files: [] };
  await ui.refreshStatus();
  await ui.git();
  await waitFor(() => ui.calls.length === 1 && !ui.button(translate('project.gitFetch'))!.disabled, 'the first repository finishes its automatic check');
  const trigger = ui.button('review-menu')!;
  assert.ok(trigger);
  await act(async () => trigger.click());
  await waitFor(() => trigger.getAttribute('aria-expanded') === 'true', 'the second repository menu opens immediately');
  assert.equal(ui.button('repo')?.getAttribute('aria-pressed'), 'true', 'opening another branch menu keeps the active repository selected');
  assert.equal(ui.button('repo2')?.getAttribute('aria-pressed'), 'false');
  assert.equal(ui.calls.length, 1, 'opening an unselected repository branch menu does not start an automatic check');
  const create = () => [...document.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent === translate('project.gitCreateBranch'))!;
  assert.equal(create().disabled, false, 'branch writes stay available without waiting for a remote fetch');

  const pending = Promise.withResolvers<Response>();
  ui.serve(async request => request.operation === 'branches/switch' && request.rootID === 'root2'
    ? pending.promise : Response.json(ui.statuses[request.rootID]));
  const main = [...document.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent === 'main')!;
  await act(async () => main.click());
  await waitFor(() => trigger.disabled && trigger.getAttribute('aria-expanded') === 'true', 'the branch switch keeps its menu open until closed');
  assert.equal(ui.button('repo')?.getAttribute('aria-pressed'), 'true');
  assert.equal(create().disabled, true, 'branch writes remain disabled during the switch');
  assert.ok(trigger.querySelector('[data-slot="spinner"]'), 'the busy branch button displays an inline spinner');
  await act(async () => document.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })));
  await waitFor(() => trigger.getAttribute('aria-expanded') === 'false', 'Escape closes the menu without waiting for the switch');
  assert.equal(trigger.disabled, true, 'closing the menu does not end the pending switch');
  await act(async () => trigger.click());
  assert.equal(trigger.getAttribute('aria-expanded'), 'false', 'a busy repository cannot reopen its branch menu');
  assert.deepEqual(ui.calls.map(call => [call.operation, call.rootID]), [['fetch', 'root'], ['branches/switch', 'root2']]);
  ui.statuses.root2 = { ...ui.statuses.root2, branch: 'main' };
  await act(async () => pending.resolve(Response.json(ui.statuses.root2)));
  await waitFor(() => !trigger.disabled, 'the branch menu unlocks once the switch finishes');
  await act(async () => trigger.click());
  assert.equal(trigger.getAttribute('aria-expanded'), 'true');
});

test('detached HEAD keeps branch selection and branch operations share the repository busy state', async t => {
  const ui = await setupSurface(t, { detached: true });
  await ui.git();
  assert.equal(ui.button(translate('project.gitCommitAndPublish')), undefined);
  assert.ok(ui.button(translate('project.gitCommitAll')));
  const trigger = [...ui.container.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent?.startsWith(translate('project.gitDetached')))!;
  assert.ok(trigger);
  await act(async () => trigger.click());
  await waitFor(() => [...document.querySelectorAll('button')].some(button => button.textContent === 'main'), 'local branches are available from detached HEAD');
  const rename = [...document.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent === translate('project.gitRenameBranch'))!;
  assert.equal(rename.disabled, true);
  const pending = Promise.withResolvers<Response>();
  ui.serve(async request => {
    if (request.operation === 'branches/switch') return pending.promise;
    return Response.json(ui.statuses[request.rootID]);
  });
  const main = [...document.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent === 'main')!;
  await act(async () => main.click());
  await waitFor(() => ui.button(translate('project.gitFetch'))?.disabled === true
    && Boolean(ui.container.querySelector('[role=status]')?.textContent?.includes(translate('project.gitSwitchBranch'))),
  'branch switching displays its operation and disables the repository controls');
  assert.deepEqual(ui.calls.map(call => [call.operation, call.rootID]), [['branches/switch', 'root']], 'switch targets the selected repository');
  ui.statuses.root = { ...ui.statuses.root, detached: false, branch: 'main', upstream: 'origin/main' };
  await act(async () => pending.resolve(Response.json(ui.statuses.root)));
  await waitFor(() => ui.calls.some(call => call.operation === 'fetch') && !ui.button(translate('project.gitFetch'))!.disabled, 'the newly tracked branch is checked after switching completes');
  assert.deepEqual(ui.calls.map(call => [call.operation, call.rootID]), [['branches/switch', 'root'], ['fetch', 'root']]);
});

test('changing upstream invalidates the displayed check and checks the new target once', async t => {
  const ui = await setupSurface(t, { upstream: 'origin/main' });
  ui.statuses.root = { ...ui.statuses.root, ahead: 1, behind: 1 };
  await ui.refreshStatus();
  await ui.git();
  await waitFor(() => Boolean(ui.button(translate('project.gitPull'))?.textContent?.includes('1')) && Boolean(ui.button(translate('project.gitPush'))?.textContent?.includes('1')), 'first upstream is checked');
  const pending = Promise.withResolvers<Response>();
  ui.serve(async () => pending.promise);
  ui.statuses.root = { ...ui.statuses.root, branch: 'other', upstream: 'elsewhere/other', ahead: 3, behind: 2 };
  await ui.refreshStatus();
  await waitFor(() => ui.calls.length === 2, 'changed upstream triggers its own check');
  assert.equal(ui.button(translate('project.gitPull'))?.textContent?.includes('1'), false);
  assert.equal(ui.button(translate('project.gitPush'))?.textContent?.includes('1'), false);
  assert.equal(ui.button(translate('project.gitPull'))?.textContent?.includes('2'), false);
  assert.equal(ui.button(translate('project.gitPush'))?.textContent?.includes('3'), false);
  await act(async () => pending.resolve(Response.json(ui.statuses.root)));
  await waitFor(() => Boolean(ui.button(translate('project.gitPull'))?.textContent?.includes('2')) && Boolean(ui.button(translate('project.gitPush'))?.textContent?.includes('3')), 'new counts appear after successful check');
  await ui.refreshStatus();
  assert.equal(ui.calls.length, 2);
});

test('unsaved editor content is identified separately and survives Git commits and pulls', async t => {
  const ui = await setupSurface(t, { upstream: 'origin/main' });
  const file = { rootID: 'root', path: 'new.ts' };
  const draft = { baseContent: 'saved worktree', baseRevision: 'revision', content: 'unsaved editor text' };
  await act(async () => fileDrafts.putProjectFileDraft('surface', file, draft));
  await ui.git();
  await waitFor(() => !ui.button(translate('project.gitFetch'))!.disabled, 'initial check completes');
  assert.equal(ui.container.querySelector('[data-project-git-unsaved]')?.textContent, translate('project.gitUnsavedNotCommitted'));
  await ui.writeMessage('commit the saved files');
  await ui.click(translate('project.gitCommitAll'));
  await waitFor(() => ui.calls.some(call => call.operation === 'commit') && !ui.button(translate('project.gitPull'))!.disabled, 'commit finishes');
  assert.equal(fileDrafts.getProjectFileDraft('surface', file).content, draft.content);
  await ui.click(translate('project.gitPull'));
  await waitFor(() => ui.calls.some(call => call.operation === 'pull') && !ui.button(translate('project.gitPull'))!.disabled, 'pull finishes');
  assert.equal(fileDrafts.getProjectFileDraft('surface', file).content, draft.content);
  assert.deepEqual(ui.calls.map(call => call.operation), ['fetch', 'commit', 'pull']);
  await ui.click('repo2');
  assert.equal(ui.container.querySelector('[data-project-git-unsaved]'), null, 'another repository does not inherit the warning');
});

test('clean worktree restores checkmark state and shows synced subtitle only after a clean remote match', async t => {
  const localOnly = await setupSurface(t);
  localOnly.statuses.root = { ...localOnly.statuses.root, clean: true, files: [], fileCount: 0, stagedCount: 0, unstagedCount: 0 };
  localOnly.statuses.root2 = { ...localOnly.statuses.root2, clean: true, files: [], fileCount: 0, stagedCount: 0, unstagedCount: 0 };
  await localOnly.refreshStatus();
  await localOnly.git();
  const cleanLocal = localOnly.container.querySelector('[data-project-git-clean]');
  assert.ok(cleanLocal);
  assert.ok(cleanLocal.textContent?.includes(translate('project.gitCleanTitle')));
  assert.equal(cleanLocal.textContent?.includes(translate('project.gitCleanSubtitle')), false);

  const synced = await setupSurface(t, { upstream: 'origin/main' });
  synced.statuses.root = { ...synced.statuses.root, clean: true, files: [], fileCount: 0, stagedCount: 0, unstagedCount: 0 };
  synced.statuses.root2 = { ...synced.statuses.root2, clean: true, files: [], fileCount: 0, stagedCount: 0, unstagedCount: 0 };
  const pendingFetch = Promise.withResolvers<Response>();
  synced.serve(async request => (
    request.operation === 'fetch' ? pendingFetch.promise : Response.json(synced.statuses[request.rootID])
  ));
  await synced.refreshStatus();
  await synced.git();
  await waitFor(() => synced.calls.length === 1 && synced.button(translate('project.gitFetch'))!.disabled, 'automatic fetch is pending');
  assert.equal(synced.container.querySelector('[role="status"]'), null, 'fetch button already shows spinner without a duplicate status banner');
  await act(async () => pendingFetch.resolve(Response.json(synced.statuses.root)));
  await waitFor(() => !synced.button(translate('project.gitFetch'))!.disabled, 'remote check finishes');
  const cleanRemote = synced.container.querySelector('[data-project-git-clean]');
  assert.ok(cleanRemote?.textContent?.includes(translate('project.gitCleanTitle')));
  assert.ok(cleanRemote?.textContent?.includes(translate('project.gitCleanSubtitle')));

  synced.statuses.root = { ...synced.statuses.root, ahead: 2 };
  await synced.refreshStatus();
  await waitFor(() => !synced.container.querySelector('[data-project-git-clean]')?.textContent?.includes(translate('project.gitCleanSubtitle')), 'unpushed commits omit synced subtitle');
});

test('split commit dropdown stays disabled while commit message is empty and enables together once entered', async t => {
  const ui = await setupSurface(t);
  await ui.git();
  const submit = ui.container.querySelector<HTMLButtonElement>('button[type=submit]')!;
  const more = ui.container.querySelector<HTMLButtonElement>(`button[aria-label="${translate('project.gitMoreActions')}"]`)!;
  assert.equal(submit.disabled, true);
  assert.equal(more.disabled, true);

  await ui.writeMessage('chore: compact remote bar');
  assert.equal(submit.disabled, false);
  assert.equal(more.disabled, false);
});

test('multi-repo list collapses with change badges and truncated file rows reveal full path tooltip', async t => {
  const ui = await setupSurface(t);
  ui.statuses.root = {
    ...ui.statuses.root,
    fileCount: 2,
    unstagedCount: 2,
    files: [
      { path: 'new.ts', kind: 'modified', indexStatus: ' ', worktreeStatus: 'M' },
      { path: 'web/src/components/project/git/ComposerTextArea.tsx', kind: 'modified', indexStatus: ' ', worktreeStatus: 'M' },
    ],
  };
  ui.statuses.root2 = { ...ui.statuses.root2, clean: true, files: [], fileCount: 0, stagedCount: 0, unstagedCount: 0 };
  await ui.refreshStatus();
  await ui.git();

  const repoButtons = () => [...ui.container.querySelectorAll<HTMLButtonElement>('[data-project-git-repositories] button[aria-pressed]')];
  assert.equal(repoButtons().length, 2);
  const badges = [...ui.container.querySelectorAll('[data-project-git-repo-count]')];
  assert.equal(badges.length, 1);
  assert.equal(badges[0].textContent, '2');

  const toggle = ui.container.querySelector<HTMLButtonElement>('[data-project-git-repositories] button[aria-expanded]')!;
  assert.equal(toggle.getAttribute('aria-expanded'), 'true');
  await act(async () => toggle.click());
  assert.equal(toggle.getAttribute('aria-expanded'), 'false');
  assert.equal(repoButtons().length, 0);
  assert.ok(toggle.textContent?.includes('repo'));
  await act(async () => toggle.click());
  assert.equal(repoButtons().length, 2);

  const fileButtons = [...ui.container.querySelectorAll<HTMLButtonElement>('[data-project-git-changes] button')];
  const shortButton = fileButtons.find(button => button.textContent === 'new.ts')!;
  const nestedButton = fileButtons.find(button => button.textContent?.includes('ComposerTextArea.tsx'))!;
  assert.ok(shortButton && nestedButton);

  const shortSpans = shortButton.querySelectorAll('span');
  Object.defineProperty(shortSpans[0], 'clientWidth', { configurable: true, value: 120 });
  Object.defineProperty(shortSpans[0], 'scrollWidth', { configurable: true, value: 40 });

  const nestedSpans = nestedButton.querySelectorAll('span');
  Object.defineProperty(nestedSpans[0], 'clientWidth', { configurable: true, value: 100 });
  Object.defineProperty(nestedSpans[0], 'scrollWidth', { configurable: true, value: 100 });
  Object.defineProperty(nestedSpans[1], 'clientWidth', { configurable: true, value: 60 });
  Object.defineProperty(nestedSpans[1], 'scrollWidth', { configurable: true, value: 160 });

  await act(async () => {
    nestedButton.focus();
    await new Promise(done => setTimeout(done, 20));
  });
  assert.equal(document.querySelector('[role="tooltip"]')?.textContent, 'web/src/components/project/git/ComposerTextArea.tsx');

  await act(async () => {
    nestedButton.blur();
    shortButton.focus();
    await new Promise(done => setTimeout(done, 20));
  });
  assert.equal(document.querySelector('[role="tooltip"]'), null);
});

for (const destination of ['docs/note.md', 'docs\\note.md']) test('workspace creates independent untitled files and saves to ' + destination, async t => {
  const ui = await setupSurface(t);
  const surface = ui.container.querySelector('[data-project-workspace]')!;
  await act(async () => { surface.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'n', ctrlKey: true, bubbles: true })); });
  const first = translate('project.untitled') + '-1';
  const second = translate('project.untitled') + '-2';
  assert.ok(ui.button(first));
  await act(async () => { assert.equal(surface.dispatchEvent(new Event('pudding:new-file', { bubbles: true, cancelable: true })), false); });
  assert.ok(ui.button(second));
  const file = { rootID: fileDrafts.UNTITLED_ROOT, path: second };
  await act(async () => fileDrafts.putProjectFileDraft('surface', file, { baseContent: '', baseRevision: '', content: 'notes' }));
  await ui.render({ sessionID: 'other' });
  assert.equal(ui.button(second), undefined);
  await ui.render({ sessionID: 'surface' });
  await ui.click(second);
  const form = document.querySelector<HTMLFormElement>('[role="dialog"] form')!;
  const input = form.querySelector('input')!;
  const select = form.querySelector('select')!;
  await act(async () => {
    select.value = 'root2';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')!.set!.call(input, destination);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => form.requestSubmit());
  await waitFor(() => !!ui.button('docs/note.md'), 'saved file replaces its draft');
  assert.deepEqual(ui.calls, [{ operation: 'create', sessionID: 'surface', name: 'note.md', parentPath: 'docs', rootID: 'root2', content: 'notes' }]);
  assert.equal(fileDrafts.getProjectFileDraft('surface', file), undefined);
  assert.ok(fileDrafts.getProjectFileDraft('surface', { ...file, path: first }));
});
