// macOS 15+ only: a process-scoped identity source supplies genuine in-memory
// SecIdentity / SecKey objects to the unchanged Electron certificate workflow.
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {spawn,execFileSync}=require('node:child_process');
const {X509Certificate,randomUUID}=require('node:crypto');
const root=path.resolve(__dirname,'..');
const exec=(file,args,options={})=>execFileSync(file,args,{encoding:'utf8',stdio:['ignore','pipe','pipe'],...options});
const openssl=(...args)=>exec('/usr/bin/openssl',args);
const preferenceSnapshot=()=>JSON.stringify(['user','system','common'].map(domain=>{
  return [domain,exec('/usr/bin/security',['list-keychains','-d',domain]),exec('/usr/bin/security',['default-keychain','-d',domain])];
}));
const absentIdentity=cn=>{
  assert.equal(exec('/usr/bin/security',['find-certificate','-a','-c',cn]).trim(),'','Test identity unexpectedly exists in a keychain');
};

async function main() {
  assert.equal(process.platform,'darwin','This test requires macOS');
  assert.ok(Number(exec('/usr/bin/sw_vers',['-productVersion']).split('.')[0])>=15,'Memory-only PKCS#12 import requires macOS 15+');
  const before=preferenceSnapshot(),prefix='Pudding-mTLS-'+randomUUID();
  const names=[prefix+'-A',prefix+'-B'];names.forEach(absentIdentity);
  const temporary=fs.mkdtempSync(path.join(process.env.PUDDING_BROWSER_SMOKE_TEMP_ROOT || os.tmpdir(),'pudding-mtls-'));
  fs.chmodSync(temporary,0o700);
  let passed=false;
  try {
    const file=name=>path.join(temporary,name);
    openssl('req','-x509','-newkey','rsa:2048','-nodes','-sha256','-days','1','-subj','/CN='+prefix+'-CA','-keyout',file('ca.key'),'-out',file('ca.crt'));
    const issue=(name,cn,extensions)=>{
      openssl('req','-new','-newkey','rsa:2048','-nodes','-sha256','-subj','/CN='+cn,'-keyout',file(name+'.key'),'-out',file(name+'.csr'));
      fs.writeFileSync(file(name+'.ext'),extensions);
      openssl('x509','-req','-in',file(name+'.csr'),'-CA',file('ca.crt'),'-CAkey',file('ca.key'),'-CAcreateserial','-sha256','-days','1','-extfile',file(name+'.ext'),'-out',file(name+'.crt'));
    };
    issue('server',prefix+'-server','basicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\nsubjectAltName=IP:127.0.0.1\n');
    for(const [index,cn] of names.entries()) {
      const name='client'+index;
      issue(name,cn,'basicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature\nextendedKeyUsage=clientAuth\n');
      openssl('pkcs12','-export','-inkey',file(name+'.key'),'-in',file(name+'.crt'),'-certfile',file('ca.crt'),'-passout','pass:pudding-test-only','-out',file(name+'.p12'));
      assert.equal(new X509Certificate(fs.readFileSync(file(name+'.crt'))).verify(new X509Certificate(fs.readFileSync(file('ca.crt'))).publicKey),true);
    }
    const dylib=file('identities.dylib');
    exec('/usr/bin/xcrun',['clang','-dynamiclib','-fobjc-arc','-mmacosx-version-min=15.0','-Wno-deprecated-declarations',path.join(root,'electron/smoke/macos-mtls-identities.m'),'-framework','Foundation','-framework','Security','-o',dylib]);
    const electron=path.join(root,'web/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron');
    const code=await new Promise((resolve,reject)=>{
      const child=spawn(electron,[path.join(root,'electron/smoke/browser-dev-smoke.cjs')],{cwd:root,stdio:'inherit',env:{...process.env,
        DYLD_INSERT_LIBRARIES:dylib,PUDDING_MTLS_IDENTITIES:[file('client0.p12'),file('client1.p12')].join(':'),
        PUDDING_MTLS_FIXTURE:temporary,PUDDING_SMOKE_SCENARIO:'browser-client-certificate',PUDDING_SMOKE_TIMEOUT_MS:'60000',
      }});
      const stop=()=>child.kill('SIGTERM');
      process.once('SIGINT',stop);process.once('SIGTERM',stop);
      child.once('error',reject);child.once('exit',(code,signal)=>{
        process.off('SIGINT',stop);process.off('SIGTERM',stop);
        signal?reject(new Error('Electron exited on '+signal)):resolve(code);
      });
    });
    assert.equal(code,0,'Real Electron mTLS smoke failed');passed=true;
  } finally {
    fs.rmSync(temporary,{recursive:true,force:true});
    assert.equal(preferenceSnapshot(),before,'Keychain search/default preferences changed');names.forEach(absentIdentity);
    console.log('mtls isolation: keychain search/default preferences unchanged; test certificates absent from keychains; temporary keys removed');
  }
  if(passed) console.log('mtls smoke passed');
}
main().catch(error=>{console.error(error.message);process.exitCode=1;});
