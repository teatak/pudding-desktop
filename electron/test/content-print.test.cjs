const test=require('node:test');
const assert=require('node:assert/strict');
const {validatePrintRequest}=require('../content-print.cjs');
const valid={html:'<!doctype html><html><head></head><body>Test</body></html>'};
test('validate document export at the native boundary',()=>{
  assert.deepEqual(validatePrintRequest(valid),valid);
  for(const request of [undefined,{}, {html:3}, {html:'<script>run()</script>'}, {html:valid.html+' '.repeat(64*1024*1024)}])assert.throws(()=>validatePrintRequest(request),/Invalid PDF export request/);
});
