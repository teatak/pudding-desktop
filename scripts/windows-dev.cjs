#!/usr/bin/env node
// Mac -> ARM64 VM: committed source, necessary dependencies, visible development app.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {spawn, execFileSync} = require('node:child_process');
const {readLock, resolveCore} = require('./core-dependency.cjs');
const {windowsPath, sshArgs, quotePS: q, psCommand} = require('./windows-vm.cjs');
const repository = path.resolve(__dirname, '..');

function readConfig(file) {
  const c = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.match(c.host, /^[A-Za-z0-9_.-]+@[A-Za-z0-9][A-Za-z0-9.-]*$/);
  for (const name of ['identityFile','knownHostsFile']) {
    c[name] = path.resolve(c[name].replace(/^~\//, os.homedir() + '/'));
    assert.ok(fs.statSync(c[name]).isFile(), `Missing ${name}`);
  }
  for (const name of ['powershell','environmentScript','checkout','launcherScript','jobRoot']) windowsPath(c[name]);
  const a=c.checkout.toLowerCase(), b=c.jobRoot.toLowerCase();
  assert.ok(a!==b && !a.startsWith(b+'/') && !b.startsWith(a+'/'), 'Transfer directory must be separate from the checkout');
  return c;
}
function run(file, args, cwd) {
  return new Promise((resolve,reject) => {
    const child=spawn(file,args,{cwd,stdio:'inherit'});
    child.once('error',reject);
    child.once('exit',code=>code===0 ? resolve() : reject(new Error(`${file} exited ${code}`)));
  });
}
async function main(args, root=repository) {
  assert.equal(process.platform,'darwin','Run on the Mac');
  assert.ok(!args.length || (args.length===2 && args[0]==='--config'), 'usage: make windows-dev [WINDOWS_DEV_ARGS="--config /path/to/config.json"]');
  const c=readConfig(args[1] || path.join(repository,'dist/windows-dev-vm.json'));
  const git=args=>execFileSync('git',args,{cwd:root,encoding:'utf8'}).trim();
  assert.equal(git(['status','--porcelain']),'','Commit Mac changes first; only committed source is synchronized');
  const desktop=git(['rev-parse','HEAD']), coreCommit=readLock(root).commit;
  const core=resolveCore({root,env:{...process.env,PUDDING_CORE_DIR:''},release:true});
  const local=fs.mkdtempSync(path.join(os.tmpdir(),'pudding-windows-dev-'));
  const remoteDir=`${c.jobRoot}/${path.basename(local)}`;
  const remote=script=>run('ssh',[...sshArgs(c),c.host,psCommand(c,script)],root);
  try {
    console.log(`Syncing ${desktop.slice(0,8)} to ${c.host}:${c.checkout}`);
    await run('git',['bundle','create',path.join(local,'desktop.bundle'),'HEAD'],root);
    await run('git',['bundle','create',path.join(local,'core.bundle'),'HEAD'],core);
    assert.equal(git(['rev-parse','HEAD']),desktop,'Source commit changed during sync');
    fs.copyFileSync(path.join(__dirname,'windows-dev-sync.ps1'),path.join(local,'sync.ps1'));
    fs.writeFileSync(path.join(local,'request.json'),JSON.stringify({checkout:c.checkout,environmentScript:c.environmentScript,launcherScript:c.launcherScript,powershell:c.powershell,desktop,core:coreCommit}));
    await remote(`New-Item -ItemType Directory -Path ${q(remoteDir)} | Out-Null`);
    await run('scp',[...sshArgs(c),...['desktop.bundle','core.bundle','sync.ps1','request.json'].map(f=>path.join(local,f)),`${c.host}:${remoteDir}/`],root);
    await remote(`& ${q(remoteDir+'/sync.ps1')}`);
    console.log('Development launcher opened on the Windows desktop. The app stays open; startup output is in its PowerShell window.');
  } finally {
    try { await remote(`if (Test-Path ${q(remoteDir)}) { Remove-Item -LiteralPath ${q(remoteDir)} -Recurse -Force }`); }
    finally { fs.rmSync(local,{recursive:true,force:true}); }
  }
}
if(require.main===module) main(process.argv.slice(2)).catch(error=>{console.error(error.message);process.exitCode=1;});
module.exports={main,readConfig};
