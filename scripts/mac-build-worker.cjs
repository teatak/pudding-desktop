// Detached, resumable Mac build worker; never launches an installed app.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const {writeJSON} = require('./build-session.cjs');
const {buildMac} = require('./desktop-build.cjs');
async function main() {
  const [directory, buildDirectory] = process.argv.slice(2);
  assert.ok(path.isAbsolute(directory) && path.isAbsolute(buildDirectory));
  const request = JSON.parse(fs.readFileSync(path.join(directory,'request.json')));
  writeJSON(path.join(directory,'worker.json'), {pid:process.pid,request});
  let result;
  try {
    const receipt = await buildMac(request,directory,{desktop:path.join(buildDirectory,'desktop.bundle'),core:path.join(buildDirectory,'core.bundle')});
    result={status:'passed',request,result:receipt};
  } catch (error) { result={status:'failed',request,error:error.message}; }
  writeJSON(path.join(directory,'worker-result.json'),result);
  if(result.status!=='passed') process.exitCode=1;
}
main().catch(error=>{console.error(error.message);process.exitCode=1;});
