import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { JSDOM } from 'jsdom';
import { act, createElement } from 'react';
import { createTestViteServer } from './vite-test-server.ts';

const dom = new JSDOM('<!doctype html><body></body>', { url: 'http://localhost', pretendToBeVisual: true });
for (const name of ['window', 'document', 'navigator', 'HTMLElement', 'HTMLInputElement', 'HTMLButtonElement', 'Event', 'Element', 'Node', 'DocumentFragment', 'CustomEvent', 'MutationObserver', 'getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame'] as const) {
  Object.defineProperty(globalThis, name, { configurable: true, value: dom.window[name] });
}
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const { createRoot } = await import('react-dom/client');
const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query');
const server = await createTestViteServer();
const { ProjectSearch } = await server.ssrLoadModule('/src/components/project/ProjectSearch.tsx');
const { AppTooltipProvider } = await server.ssrLoadModule('/src/components/AppTooltip.tsx');
after(() => dom.window.close());

test('project search preserves whitespace through requests, caching, highlighting and opening results', async t => {
  const requests: string[] = [];
  const opened: unknown[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    const request = new URL(String(url), 'http://localhost');
    assert.ok(request.pathname.endsWith('/sessions/session/project/search'));
    const query = request.searchParams.get('q')!;
    requests.push(query);
    return Response.json({
      query,
      matches: [{ rootID: 'root', path: 'source.txt', line: 1, lineStart: 1, lineEnd: 1, text: query, excerpt: query, truncated: false }],
      matchCount: 1, filesScanned: 1, resultsCapped: false, complete: true, skipped: {}, caseSensitive: true,
    });
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  client.setQueryData(['settings'], { settings: {} });
  const container = document.body.appendChild(document.createElement('div'));
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); client.clear(); container.remove(); });
  const render = async (query: string) => act(async () => root.render(createElement(QueryClientProvider, { client }, createElement(AppTooltipProvider, null, createElement(ProjectSearch, {
    active: true, query, roots: [{ id: 'root', name: 'Repo' }], sessionID: 'session', token: 'token',
    onQueryChange: () => {}, onOpen: (match: unknown) => opened.push(match),
    children: createElement('div', { 'data-file-tree': true }),
  })))));
  const waitUntil = async (condition: () => boolean) => {
    for (let attempt = 0; attempt < 100 && !condition(); attempt++) {
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
    }
    assert.ok(condition(), 'search results did not settle');
  };

  const queries = ['needle', ' needle', 'needle ', ' needle ', '  ', '\t'];
  for (const [index, query] of queries.entries()) {
    await render(query);
    await waitUntil(() => requests.length === index + 1 && container.querySelector('mark')?.textContent === query);
    assert.equal(requests[index], query, 'distinct whitespace must not collapse into one request/cache entry');
    assert.equal(container.querySelector('[data-file-tree]'), null, 'whitespace-only queries are searches');
    await act(async () => container.querySelector('mark')!.closest('button')!.click());
    assert.deepEqual(opened[index], { rootID: 'root', path: 'source.txt', line: 1, lineStart: 1, lineEnd: 1, text: query, excerpt: query, truncated: false });
  }

  await render('needle');
  await waitUntil(() => container.querySelector('mark')?.textContent === 'needle');
  assert.deepEqual(requests, queries, 'returning to a fresh cached query should reuse its own results');
  await render('');
  assert.ok(container.querySelector('[data-file-tree]'));
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 220)); });
  assert.deepEqual(requests, queries, 'clearing a query must not send an empty search');
});
