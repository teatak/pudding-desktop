import assert from 'node:assert/strict';
import test from 'node:test';
import {
  activateContentPageFindRegion, activateConversationFindRegion, closeFind,
  closeOpenFind, isActiveContentPageFind, openActiveContentPageFind, openFind,
  registerContentPageFind,
} from '../src/browser/pageFindTarget.ts';

// Web pages, native Studio content and the transcript share one visible find bar.
test('content find yields to conversation focus and replaces the previous find bar', () => {
  const calls: string[] = [];
  const doc = { id: 'document', open: () => calls.push('doc-open'), close: () => calls.push('doc-close') };
  const chat = { id: 'chat', open: () => calls.push('chat-open'), close: () => calls.push('chat-close') };
  const unregister = registerContentPageFind(doc);
  activateContentPageFindRegion();
  assert.equal(isActiveContentPageFind(doc.id), true);
  assert.equal(openActiveContentPageFind(), true);
  activateConversationFindRegion();
  assert.equal(isActiveContentPageFind(doc.id), false);
  assert.equal(openActiveContentPageFind(), false);
  openFind(chat);
  assert.deepEqual(calls, ['doc-open', 'doc-close', 'chat-open']);
  activateContentPageFindRegion();
  openActiveContentPageFind();
  assert.deepEqual(calls.slice(-2), ['chat-close', 'doc-open']);
  unregister();
  assert.equal(openActiveContentPageFind(), false);
  assert.equal(calls.at(-1), 'doc-close');
  closeOpenFind();
});

test('a departing tab cannot clear the replacement tab find target', () => {
  const closed: string[] = [];
  const a = { id: 'web', open() {}, close: () => closed.push('web') };
  const b = { id: 'table', open() {}, close: () => closed.push('table') };
  const removeA = registerContentPageFind(a);
  activateContentPageFindRegion(); openActiveContentPageFind();
  const removeB = registerContentPageFind(b);
  openActiveContentPageFind();
  removeA(); closeFind(a.id);
  assert.equal(isActiveContentPageFind(b.id), true);
  assert.deepEqual(closed, ['web']);
  removeB();
  assert.deepEqual(closed, ['web', 'table']);
});
