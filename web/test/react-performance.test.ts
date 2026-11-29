import assert from 'node:assert/strict';
import { PerformanceObserver, performance } from 'node:perf_hooks';
import { test } from 'node:test';
import { installReactPerformanceCleanup } from '../src/dev/reactPerformance.ts';

const reactDetail = { devtools: { track: 'Components ⚛', properties: [['props', 'x'.repeat(100_000)]] } };

test('React timing records are released while observers and measure callers retain their results', async () => {
  const observed: string[] = [];
  const observer = new PerformanceObserver(list => observed.push(...list.getEntries().map(entry => entry.name)));
  observer.observe({ type: 'measure' });
  const restore = installReactPerformanceCleanup(performance as unknown as Performance);
  try {
    for (let i = 0; i < 100; i++) {
      const entry = performance.measure('\u200bComponent', { start: 0, detail: reactDetail });
      assert.deepEqual(entry.detail, reactDetail);
      assert.equal(performance.getEntriesByName('\u200bComponent').length, 0);
    }
    performance.measure('Update', { start: 0, detail: { devtools: { trackGroup: 'Scheduler ⚛' } } });
    assert.equal(performance.getEntriesByName('Update').length, 0);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(observed.filter(name => name === '\u200bComponent').length, 100);
    assert.ok(observed.includes('Update'));
  } finally {
    restore(); observer.disconnect(); performance.clearMeasures();
  }
});

test('unrelated timing, mark overloads, native errors and cleanup remain intact', () => {
  const original = performance.measure;
  performance.measure('old React record', { start: 0, detail: reactDetail });
  performance.measure('application timing', { start: 0, detail: { devtools: { track: 'Application' } } });
  const restore = installReactPerformanceCleanup(performance as unknown as Performance);
  try {
    assert.equal(performance.getEntriesByName('old React record').length, 0);
    assert.equal(performance.getEntriesByName('application timing').length, 1);
    performance.mark('start'); performance.mark('end');
    performance.measure('custom', 'start', 'end');
    performance.measure('no detail', { start: 0 });
    assert.equal(performance.getEntriesByName('custom').length, 1);
    assert.equal(performance.getEntriesByName('no detail').length, 1);
    assert.throws(() => performance.measure('invalid', 'missing mark'));
    restore();
    assert.equal(performance.measure, original);
    restore();
    assert.equal(performance.measure, original);
  } finally {
    restore(); performance.clearMeasures(); performance.clearMarks();
  }
});
