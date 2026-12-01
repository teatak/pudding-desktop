import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { JSDOM } from 'jsdom';
import { act, createElement } from 'react';
import { createTestViteServer } from './vite-test-server.ts';

const dom = new JSDOM('<!doctype html><body></body>', { url: 'http://localhost', pretendToBeVisual: true });
for (const name of ['window', 'document', 'localStorage', 'navigator', 'HTMLElement', 'HTMLInputElement', 'HTMLTextAreaElement', 'HTMLButtonElement', 'Event', 'Element', 'Node', 'NodeFilter', 'DocumentFragment', 'CustomEvent', 'MutationObserver', 'getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame'] as const) {
  Object.defineProperty(globalThis, name, { configurable: true, value: dom.window[name] });
}
dom.window.HTMLElement.prototype.scrollIntoView = () => {};
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, ResizeObserver: class { observe() {} unobserve() {} disconnect() {} } });
const { createRoot } = await import('react-dom/client');
const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query');
const server = await createTestViteServer();
const { AppTooltipProvider } = await server.ssrLoadModule('/src/components/AppTooltip.tsx');
const { ProjectGitSection } = await server.ssrLoadModule('/src/components/project/git/ProjectGitSection.tsx');
const { setLocale, translate } = await server.ssrLoadModule('/src/i18n/index.ts');
after(() => dom.window.close());
const status = { rootID: 'root', available: true, revision: 'a'.repeat(64), head: 'head', branch: 'main', detached: false, ahead: 0, behind: 0, clean: false, fileCount: 1, stagedCount: 0, unstagedCount: 1, untrackedCount: 0, conflictedCount: 0, files: [{ path: 'new.ts', kind: 'added', indexStatus: 'A', worktreeStatus: 'M' }] };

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
    assert.ok(String(url).endsWith('/project/git/commit'), `unexpected request ${url}`);
    requests.push(JSON.parse(String(init.body)));
    return Response.json({ ...status, clean: true, fileCount: 0, files: [] });
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity, staleTime: Infinity }, mutations: { gcTime: Infinity } } });
  client.setQueryData(['settings'], { settings: {} });
  const container = document.body.appendChild(document.createElement('div'));
  const root = createRoot(container);
  await act(async () => root.render(createElement(QueryClientProvider, { client }, createElement(AppTooltipProvider, { delayDuration: 0 }, createElement(ProjectGitSection, {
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

for (const mode of ['native', 'legacy', 'composition', 'composition-end', 'shift', 'plain', 'control', 'meta']) {
  test(`commit keyboard handling: ${mode}`, async t => {
    const { textarea, requests } = await setup(t);
    const shouldCommit = ['plain', 'control', 'meta'].includes(mode);
    const event = new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, isComposing: mode === 'native', keyCode: mode === 'legacy' ? 229 : 13, shiftKey: mode === 'shift', ctrlKey: mode === 'control', metaKey: mode === 'meta' });
    await act(async () => {
      if (mode.startsWith('composition')) textarea.dispatchEvent(new dom.window.CompositionEvent('compositionstart', { bubbles: true }));
      if (mode === 'composition-end') textarea.dispatchEvent(new dom.window.CompositionEvent('compositionend', { bubbles: true, data: '文' }));
      textarea.dispatchEvent(event);
    });
    assert.equal(requests.length, shouldCommit ? 1 : 0, 'IME candidate confirmation must not submit');
    assert.equal(event.defaultPrevented, shouldCommit, 'IME and newline keys retain their default behavior');
    if (shouldCommit) assert.equal(requests[0].stageAll, true);
  });
}

test('staged additions open the index diff; working additions open the file', async t => {
  const { container, opened } = await setup(t, 1);
  const files = [...container.querySelectorAll('button')].filter(button => button.textContent === 'new.ts');
  assert.equal(files.length, 2);
  await act(async () => files[0].click());
  assert.equal(opened[0].kind, 'diff');
  assert.equal(opened[0].selection.staged, true);
  await act(async () => files[1].click());
  assert.equal(opened[1].kind, 'file');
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

test('first-use selection generates once and follows the project across sessions and repositories', async t => {
  const ui = await setup(t, 0, 2, 'project-model', 'first');
  const provider = 'test-profile', model = 'draft-model';
  const drafts: Record<string, string>[] = [];
  const catalog = { providers: [{ id: provider, displayName: 'Test profile', models: [{ id: model }, { id: 'other-model' }] }] };
  ui.client.setQueryData(['providers'], catalog);
  const serve = async (url: string, init: RequestInit) => {
    if (String(url).endsWith('/commit/draft')) {
      drafts.push(JSON.parse(String(init.body)));
      return Response.json({ message: 'feat: generated' });
    }
    if (String(url).endsWith('/codex/account')) return Response.json({ installed: false, accounts: [] });
    if (String(url).endsWith('/local-agent-catalog')) return Response.json({ status: 'not_installed', models: [], image: false, audio: false, embeddedContext: false });
    throw new Error('unexpected request ' + url);
  };
  t.mock.method(globalThis, 'fetch', serve);
  const pencil = (container: HTMLElement) => container.querySelector<HTMLButtonElement>(`[aria-label="${translate('project.gitGenerateCommitMessage')}"]`)!;
  const chooser = () => ui.container.querySelector<HTMLButtonElement>(`[aria-label="${translate('picker.selectModel')}"]`)!;
  const click = async (element: HTMLElement) => act(async () => element.click());
  const option = (id: string) => [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(el => el.textContent?.trim() === id)!;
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
    await act(async () => dialog.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
    assert.equal(document.querySelector('[role="dialog"]'), null);
    assert.equal(document.activeElement, opener);
  }
  await click(pencil(ui.container));
  await checkPickerOwner(pencil(ui.container), chooser());
  await click(pencil(ui.container));
  assert.equal(drafts.length, 0);
  await click(option(model));
  assert.deepEqual(drafts, [{ rootID: 'root', provider, model, language: 'en' }]);
  assert.equal(ui.textarea.value, 'feat: generated');
  await checkGenerateTooltip(ui.container, 'Test profile · ' + model);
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
  await checkGenerateTooltip(another.container, 'Test profile · other-model');

  const unbound = await setup(t, 0, 1, undefined, 'third');
  unbound.client.setQueryData(['providers'], catalog);
  t.mock.method(globalThis, 'fetch', serve);
  await click(pencil(unbound.container));
  assert.equal(drafts.length, 3);
  assert.ok(option(model));
  await click(option(model));
  assert.equal(drafts.at(-1)?.model, model);
  await checkGenerateTooltip(ui.container, 'Test profile · other-model');
  await click(chooser());
  const clear = document.querySelector<HTMLButtonElement>(`[role="dialog"] button[aria-label="${translate('project.gitClearModel')}"]`)!;
  await act(async () => clear.focus());
  const enter = new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
  await act(async () => clear.dispatchEvent(enter));
  assert.equal(enter.defaultPrevented, false, 'Enter on Clear must reach the native button activation');
  // JSDOM does not synthesize the button click for an uncancelled Enter.
  await click(clear);
  await checkGenerateTooltip(another.container, translate('picker.selectModel'));
  await checkGenerateTooltip(unbound.container, 'Test profile · ' + model);
  assert.equal(JSON.parse(localStorage.getItem('pudding.gitCommitModels')!).state.selections['project:project-model'], undefined);
  await click(pencil(another.container));
  assert.equal(drafts.length, 4, 'the first click after clearing opens the picker without generating');
});

test('a removed commit model opens the picker and waits for an explicit replacement', async t => {
  const ui = await setup(t, 0, 1, 'removed-model');
  ui.client.setQueryData(['providers'], { providers: [{ id: 'p', displayName: 'P', models: [{ id: 'gone' }, { id: 'replacement' }] }] });
  const attempts: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    if (String(url).endsWith('/codex/account')) return Response.json({ installed: false, accounts: [] });
    if (String(url).endsWith('/local-agent-catalog')) return Response.json({ status: 'not_installed', models: [], image: false, audio: false, embeddedContext: false });
    if (String(url).endsWith('/providers')) return Response.json({ providers: [{ id: 'p', displayName: 'P', protocol: 'openai-compatible', baseURL: '', apiKeySet: true, models: [{ id: 'replacement' }] }] });
    assert.ok(String(url).endsWith('/commit/draft'));
    const { model } = JSON.parse(String(init.body));
    attempts.push(model);
    return model === 'gone' ? Response.json({ error: 'no_model' }, { status: 400 }) : Response.json({ message: 'fix: replacement' });
  });
  const select = async (name: string) => act(async () => [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(el => el.textContent === name)!.click());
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
    if (String(url).endsWith('/local-agent-catalog')) return Response.json({ status: 'not_installed', models: [], image: false, audio: false, embeddedContext: false });
    assert.ok(String(url).endsWith('/commit/draft'));
    requests.push(JSON.parse(String(init.body)));
    return Response.json({ message: 'fix: draft' });
  });
  const click = async (element: HTMLElement) => act(async () => element.click());
  const options = () => [...document.querySelectorAll<HTMLElement>('[role="option"]')];
  await click(ui.container.querySelector<HTMLButtonElement>(`[aria-label="${translate('project.gitGenerateCommitMessage')}"]`)!);
  const status = () => document.querySelector('[role="dialog"] [role="status"]');
  assert.equal(status()?.textContent, translate('common.loading'));
  await act(async () => {
    ui.client.setQueryData(['providers'], catalog);
    await new Promise(done => setTimeout(done, 0));
  });
  assert.equal(status(), null);
  assert.deepEqual(options().map(el => el.textContent), ['Flash', 'Flash', 'other']);
  const groups = [...document.querySelectorAll<HTMLElement>('[role="listbox"] [role="group"]')];
  assert.deepEqual(groups.map(group => group.querySelectorAll('[role="option"]').length), [1, 2]);
  const search = document.querySelector<HTMLInputElement>('input[role="combobox"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')!.set!.call(search, 'Two engine-b');
    search.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  });
  assert.deepEqual(options().map(el => el.textContent), ['Flash']);
  await act(async () => search.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
  assert.deepEqual(requests, [{ rootID: 'root', provider: 'p2', model: 'engine-b', language: 'en' }]);
});
