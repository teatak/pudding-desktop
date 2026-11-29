import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { createRequire } from 'node:module';
import { createTestViteServer } from './vite-test-server.ts';
const require = createRequire(import.meta.url);
const { prepareContractSnapshot, prepareContracts } = require('../../scripts/core-dependency.cjs');

test('Vite aliases and fresh contract loads stay on the selected snapshot after another build exports different contracts', async t => {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'pudding-vite-contract-')));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  await fs.writeFile(path.join(root,'core.lock.json'),JSON.stringify({repository:'https://github.com/teatak/pudding-core.git',commit:'a'.repeat(40)}));
  for (const name of ['local-core','build-core']) {
    const core=path.join(root,name);
    await fs.mkdir(path.join(core,'contracts'),{recursive:true});
    await fs.writeFile(path.join(core,'go.mod'),'module github.com/teatak/pudding-core\n');
    for (const file of ['icon.ts','api.ts','events.ts','runtime.json','studio.ts','studio.json','widget.json','widget.ts','plugin.json','compatibility.mjs','compatibility.d.mts','hub.mjs','hub.d.mts']) {
      await fs.writeFile(path.join(core,'contracts',file),file.endsWith('.json')?'{"protocolVersion":31}':`export const selected = ${JSON.stringify(name)};`);
    }
  }
  const local={root,env:{PUDDING_CORE_DIR:path.join(root,'local-core')}};
  const snapshot=prepareContractSnapshot(local);
  const previous=process.env.PUDDING_CONTRACTS_DIR;
  process.env.PUDDING_CONTRACTS_DIR=snapshot.directory;
  let server;
  try { server=await createTestViteServer(); }
  finally {
    if(previous===undefined) delete process.env.PUDDING_CONTRACTS_DIR;
    else process.env.PUDDING_CONTRACTS_DIR=previous;
  }
  const aliases=server.config.resolve.alias;
  assert.equal(aliases.find(a=>a.find==='@/contracts')?.replacement,snapshot.directory);
  assert.equal(aliases.find(a=>a.find==='/contracts')?.replacement,snapshot.directory);
  assert.equal((await server.ssrLoadModule('/contracts/api.ts')).selected,'local-core');
  prepareContracts({root,env:{PUDDING_CORE_DIR:path.join(root,'build-core')}});
  assert.match(await fs.readFile(path.join(root,'web/contracts/api.ts'),'utf8'),/build-core/);
  await fs.writeFile(path.join(root,'local-core/contracts/api.ts'),'export const selected="next-launch";');
  const next=prepareContractSnapshot(local);
  assert.notEqual(next.directory,snapshot.directory);
  server.moduleGraph.invalidateAll();
  assert.equal((await server.ssrLoadModule('/contracts/api.ts')).selected,'local-core','fresh SSR transform must read the pinned snapshot, not an earlier module cache');
  const response=await server.transformRequest('/contracts/api.ts');
  assert.match(response?.code??'',/local-core/,'browser contract URL resolves to the same snapshot');
  assert.doesNotMatch(response?.code??'',/build-core|next-launch/);
});
