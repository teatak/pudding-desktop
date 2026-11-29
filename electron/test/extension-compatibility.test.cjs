const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {contractsDirectory} = require('../core-contracts.cjs');
const {supportsVersion,supportsPluginAPI} = require(path.join(contractsDirectory,'compatibility.mjs'));
const {resolveCore} = require('../../scripts/core-dependency.cjs');
const cases = JSON.parse(fs.readFileSync(path.join(resolveCore(),'contracts/testdata/compatibility.json')));
test('Core and Desktop share SDK and Plugin API compatibility cases',()=>{
 for (const c of cases) {
  assert.equal(supportsVersion(c.required,c.provided),c.sdk,JSON.stringify(c));
  assert.equal(supportsPluginAPI(c.required,c.provided),c.plugin,JSON.stringify(c));
 }
});
