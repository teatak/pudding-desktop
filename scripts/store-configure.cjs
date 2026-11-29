#!/usr/bin/env node
// Run interactively by the owner. Secret input is hidden and never put in argv or Git.
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const readline=require('node:readline/promises');
const {spawnSync,execFileSync}=require('node:child_process');
const {service,guid,readConfig}=require('./store-api.cjs');
function quote(value) {assert.ok(!/[\r\n\0]/.test(value));return '"'+value.replaceAll('\\','\\\\').replaceAll('"','\\"')+'"';}
function hiddenInput() {
  const input=process.stdin;
  assert.ok(input.isTTY,'run this command in an interactive terminal');
  process.stdout.write('Client secret value (hidden): ');input.setRawMode(true);input.resume();
  return new Promise((resolve,reject)=>{
    let value='';
    const done=error=>{input.off('data',onData);input.setRawMode(false);input.pause();process.stdout.write('\n');error?reject(error):resolve(value);};
    const onData=bytes=>{for(const c of bytes.toString('utf8')) {
      if(c==='\u0003'||c==='\u0004') return done(Error('configuration canceled'));
      if(c==='\r'||c==='\n') return done();
      if(c==='\u007f'||c==='\b') value=Array.from(value).slice(0,-1).join('');
      else if(c>=' ') value+=c;
    }};input.on('data',onData);
  });
}
function storeSecret(clientId,value) {
  assert.equal(process.platform,'darwin','use your CI secret store on non-macOS hosts');
  assert.match(clientId,guid);assert.ok(value.length>0,'secret is empty');
  const result=spawnSync('/usr/bin/security',['-i'],{input:`add-generic-password -U -s ${quote(service)} -a ${quote(clientId)} -w ${quote(value)}\n`,
    encoding:'utf8',stdio:['pipe','ignore','ignore']});
  assert.equal(result.status,0,'could not save Store credential to Keychain');
  let saved;try {saved=execFileSync('/usr/bin/security',['find-generic-password','-s',service,'-a',clientId,'-w'],
    {encoding:'utf8',stdio:['ignore','pipe','ignore']}).replace(/\r?\n$/,'');} catch {throw Error('could not verify saved Store credential');}
  assert.equal(saved===value,true,'Keychain credential verification failed');
}
async function main(argv=process.argv.slice(2)) {
  assert.ok(argv.length===0||(argv.length===1&&argv[0]==='--use-config'),'usage: store-configure.cjs [--use-config]');
  assert.equal(process.platform,'darwin','see docs/windows-store-api.md for CI configuration');
  assert.ok(process.stdin.isTTY,'run this command in an interactive terminal');
  const directory=path.resolve(__dirname,'../dist');
  let tenantId,clientId;
  if(argv[0]==='--use-config') {
    ({tenantId,clientId}=readConfig(path.join(directory,'store-config.json')));
    console.log(`Using Tenant ID: ${tenantId}\nUsing Client ID: ${clientId}`);
  } else {
    const rl=readline.createInterface({input:process.stdin,output:process.stdout});
    try {tenantId=(await rl.question('Tenant ID: ')).trim();clientId=(await rl.question('Client ID: ')).trim();}
    finally {rl.close();}
  }
  assert.match(tenantId,guid,'invalid Tenant ID');assert.match(clientId,guid,'invalid Client ID');
  const value=await hiddenInput();storeSecret(clientId,value);
  fs.mkdirSync(directory,{recursive:true});
  fs.writeFileSync(path.join(directory,'store-config.json'),JSON.stringify({tenantId,clientId},null,2)+'\n',{mode:0o600});
  fs.chmodSync(path.join(directory,'store-config.json'),0o600);
  console.log('Store configuration saved. Run: make desktop-release-run RELEASE_ARGS=store-check');
}
if(require.main===module) main().catch(error=>{console.error(error.message);process.exitCode=1;});
module.exports={quote,storeSecret};
