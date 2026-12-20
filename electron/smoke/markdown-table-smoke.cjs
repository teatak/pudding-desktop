// Source Electron + isolated Vite fixture; no daemon or real session data.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { app, BrowserWindow } = require('electron');

const repo = path.resolve(__dirname, '../..');
const output = fs.mkdtempSync(path.join(os.tmpdir(), 'pudding-markdown-table-'));
app.setPath('userData', path.join(output, 'user-data'));
let server, window;
const errors = [];
const evaluate = source => window.webContents.executeJavaScript(source, true);
const frames = () => evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
const table = (headers, rows) => [headers, headers.map(() => '---'), ...rows].map(row => '| ' + row.join(' | ') + ' |').join('\n');
const longPath = '/workspace/pudding-desktop/' + 'very-long-unbroken-component-name'.repeat(8) + '.tsx';
const longURL = 'https://example.invalid/releases/' + '0123456789abcdef'.repeat(16);
const fixtures = {
  evidence: table(['编号', '状态', '提交证据'], [
    ['1', '已解决', '拆分后独立构建，打包时 `legal-notice-verification.cjs` 比对 bundle 内 `PUDDING-LICENSE.txt` 与源文件**字节一致**，缺通知的 bundle 直接拒发。'.repeat(3)],
    ['2', '已解决', '`' + longPath + '`'],
    ['3', '已解决', '[' + longURL + '](' + longURL + ')'],
  ]),
  short: table(['编号', '状态', '提交'], [['1', '通过', '`ca74e94`'], ['2', '通过', '`af53d087`']]),
  news: table(['要点', '来源 / 时间'], [
    ['**桌面布局更新**：表格优先占满内容区域，长文本分配更多空间，来源与时间保持紧凑，窄窗口仍然支持换行和内部滚动。', '项目日报 9/22 07:00'],
    ['**构建检查完成**。', '测试记录 9/22 07:53'],
  ]),
  many: table(Array.from({ length: 9 }, (_, i) => '检查项 ' + (i + 1)), [Array.from({ length: 9 }, () => '正常构建 / 验证通过')]),
  single: table(['详细说明'], [['单列表格也需要换行，不应只因为描述很长就产生横向滚动。'.repeat(10)]]),
};

async function run() {
  assert.equal(process.execPath, path.join(repo, 'web/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'));
  const { createServer } = await import(pathToFileURL(path.join(repo, 'web/node_modules/vite/dist/node/index.js')));
  server = await createServer({
    root: path.join(repo, 'web'), cacheDir: path.join(output, 'vite-cache'), logLevel: 'error',
    server: { host: '127.0.0.1', port: 0, watch: null, hmr: false, ws: false },
    plugins: [{
      name: 'markdown-table-fixture',
      resolveId(id) { if (id === '/__table.js') return '\0markdown-table-fixture'; },
      load(id) {
        if (id !== '\0markdown-table-fixture') return;
        return `
          import React from 'react';
          import { createRoot } from 'react-dom/client';
          import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
          import { MarkdownBody } from '/src/components/transcript/TurnParts.tsx';
          import { TooltipProvider } from '/src/components/ui/tooltip.tsx';
          import { applyTheme } from '/src/theme/theme.ts';
          import '/src/styles.css';
          const h = React.createElement;
          const fixtures = ${JSON.stringify(fixtures)};
          window.setTheme = applyTheme;
          createRoot(document.getElementById('root')).render(
            h(QueryClientProvider, { client: new QueryClient() }, h(TooltipProvider, null,
              h('main', { style: { padding: 24, display: 'grid', gap: 24, minWidth: 0 } },
                ...Object.entries(fixtures).map(([id, text]) => h('section', { id, key: id, style: { minWidth: 0 } },
                  h('h2', null, id), h(MarkdownBody, { text })))))));
        `;
      },
      configureServer(vite) {
        vite.middlewares.use('/__table-fixture', async (_req, res, next) => {
          try {
            res.setHeader('Content-Type', 'text/html');
            res.end(await vite.transformIndexHtml('/__table-fixture', '<!doctype html><html><head><title>Markdown table regression</title></head><body><div id="root"></div><script type="module" src="/__table.js"></script></body></html>'));
          } catch (error) { next(error); }
        });
      },
    }],
  });
  await server.listen();
  window = new BrowserWindow({ width: 1100, height: 1000, show: false, webPreferences: { contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } });
  window.webContents.on('console-message', details => { if (details.level === 'error') errors.push(details.message); });
  await window.loadURL('http://127.0.0.1:' + server.httpServer.address().port + '/__table-fixture');
  await waitFor('document.querySelectorAll("table").length === 5');
  for (const width of [1100, 520]) {
    window.setContentSize(width, 1000);
    for (const theme of ['light', 'dark']) {
      await evaluate(`window.setTheme(${JSON.stringify(theme)})`);
      await frames();
      const metrics = await evaluate(`Array.from(document.querySelectorAll('section')).map(section => {
        const wrap = section.querySelector('.table-wrap');
        const rows = Array.from(section.querySelectorAll('tr'));
        return {
          id: section.id, viewport: wrap.clientWidth, scroll: wrap.scrollWidth,
          container: section.clientWidth, outer: wrap.getBoundingClientRect().width,
          table: section.querySelector('table').getBoundingClientRect().width,
          widths: Array.from(rows[0].cells, cell => cell.getBoundingClientRect().width),
          heights: rows.slice(1).map(row => row.getBoundingClientRect().height),
          clippedCells: Array.from(section.querySelectorAll('th, td')).filter(cell => cell.scrollWidth > cell.clientWidth + 1).length,
        };
      })`);
      console.log(JSON.stringify({ width, theme, metrics }));
      fs.writeFileSync(path.join(output, `table-${width}-${theme}.png`), (await window.webContents.capturePage()).toPNG());
      const byID = Object.fromEntries(metrics.map(item => [item.id, item]));
      for (const item of metrics) {
        assert.ok(Math.abs(item.outer - item.container) <= 1, item.id + ': wrapper fills the content width');
        assert.ok(item.table >= item.viewport - 1, item.id + ': table fills its wrapper');
      }
      assert.ok(byID.evidence.widths[2] <= Math.max(425, byID.evidence.viewport), 'long columns stay bounded by the available width');
      assert.ok(byID.evidence.heights.every(height => height > 50), 'prose, inline code and URL must all wrap');
      assert.ok(byID.evidence.widths[2] > byID.evidence.widths[0] * 3 && byID.evidence.widths[2] > byID.evidence.widths[1] * 3, 'long text gets more space than short columns');
      assert.ok(byID.news.widths[0] > byID.news.widths[1] * 2, 'news text gets more space than its source/time');
      assert.ok(byID.short.heights.every(height => height < 50), 'short rows remain single-line');
      assert.ok(byID.single.scroll <= byID.single.viewport + 1, 'one long column fits the available width');
      for (const item of metrics) assert.equal(item.clippedCells, 0, item.id + ': content is not clipped');
      assert.equal(await evaluate('document.documentElement.scrollWidth > innerWidth'), false, 'tables never widen the page');
      assert.equal(await evaluate('document.querySelector("#evidence tbody tr:nth-child(2) code").textContent'), longPath, 'wrapping does not alter copied code');
      assert.equal(await evaluate('document.querySelector("#evidence a").getAttribute("href")'), longURL, 'link target remains intact');
      if (width === 520) {
        assert.ok(byID.many.scroll > byID.many.viewport, 'many columns retain horizontal scrolling');
        await evaluate('document.querySelector("#many .table-wrap").scrollLeft = 200');
        assert.ok(await evaluate('document.querySelector("#many .table-wrap").scrollLeft > 0'), 'overflow can actually scroll');
      }
      console.log(`PASS ${width}/${theme}: bounded columns, wrapping and overflow`);
    }
  }
  assert.deepEqual(errors, []);
}

async function waitFor(predicate) {
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    assert.deepEqual(errors, []);
    if (await evaluate(predicate)) return;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  throw new Error('Timed out: ' + predicate);
}

const timeout = setTimeout(() => { console.error('Markdown table smoke timed out'); app.exit(1); }, 60000);
app.whenReady().then(run).then(() => finish(0), error => { console.error(error); return finish(1); });
async function finish(code) {
  clearTimeout(timeout);
  console.log('REPORT ' + output);
  await server?.close();
  app.exit(code);
}
