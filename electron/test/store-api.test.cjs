const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const crypto=require('node:crypto');
const {client,applicationId,readConfig}=require('../../scripts/store-api.cjs');
const {quote}=require('../../scripts/store-configure.cjs');
const {sha256File}=require('../../scripts/release-metadata.cjs');
const config={tenantId:'11111111-1111-1111-1111-111111111111',clientId:'22222222-2222-2222-2222-222222222222'};
const route=`/applications/${applicationId}`;
const json=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{'content-type':'application/json'}});
function setup(fetcher){return client(config,{getSecret:()=> 'fixture-client-secret',fetcher,delay:async()=>{}});}
function fixture(t) {
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'pudding-store-api-test-'));
  t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));return directory;
}
test('token is cached and a rejected token is refreshed once',async()=>{
  let tokens=0,reads=0;
  const api=setup(async(url,init)=>{
    assert.equal(init.redirect,'error');
    if(url.includes('/oauth2/token')) {
      tokens++;assert.equal(init.body.get('client_secret'),'fixture-client-secret');
      assert.equal(init.body.get('resource'),'https://manage.devcenter.microsoft.com');return json({access_token:'token-'+tokens,expires_in:3600});
    }
    reads++;assert.equal(init.headers.Authorization,'Bearer token-'+tokens);
    if(reads===1)return json({},401);return json({id:applicationId});
  });
  assert.equal((await api.request('GET',route)).id,applicationId);await api.request('GET',route);
  assert.equal(tokens,2);assert.equal(reads,3);
});
test('GET retries transient errors, while an unknown POST outcome never retries',async()=>{
  let reads=0,writes=0;
  const api=setup(async(url,init)=>{
    if(url.includes('/oauth2/token'))return json({access_token:'private-token'});
    if(init.method==='GET'){reads++;return reads===1?json({},503):json({id:applicationId});}
    writes++;throw Error('request to https://private.invalid/?sig=should-not-leak failed with private-token');
  });
  await api.request('GET',route);assert.equal(reads,2);
  await assert.rejects(api.request('POST',route+'/submissions'),error=>{
    assert.match(error.message,/network error/);assert.ok(!error.message.includes('private-token'));assert.ok(!error.message.includes('sig='));return true;
  });assert.equal(writes,1);
});
test('HTTP errors reveal only status/request ID, and requests are pinned to the intended product',async()=>{
  const api=setup(async url=>url.includes('/oauth2/token')?json({access_token:'token'}):new Response('client_secret=secret',{status:403,headers:{'request-id':'test-id'}}));
  await assert.rejects(api.request('GET',route),error=>error.message==='Store API: HTTP 403 (request test-id)');
  await assert.rejects(api.request('GET','/applications/OTHER'),/invalid Store route/);
  await assert.rejects(api.request('DELETE',route));
});
test('config stores IDs only and Keychain stdin quoting prevents additional commands',t=>{
  const directory=fixture(t),file=path.join(directory,'config.json');
  fs.writeFileSync(file,JSON.stringify(config));assert.deepEqual(readConfig(file),config);
  fs.writeFileSync(file,JSON.stringify({...config,clientSecret:'forbidden'}));assert.throws(()=>readConfig(file));
  assert.equal(quote('a"b\\c'),'"a\\"b\\\\c"');assert.throws(()=>quote('secret\nother-command'));
});
test('block upload verifies MD5, resumes accepted blocks, then skips an identical committed blob',async t=>{
  const directory=fixture(t),file=path.join(directory,'packages.zip'),bytes=crypto.randomBytes(8*1024*1024+17);fs.writeFileSync(file,bytes);
  const sha256=sha256File(file),blocks=new Map(),putIds=[],sas='https://fixture.blob.core.windows.net/container/upload.zip?sig=private-sas';
  let committed=false,loseSecond=true;
  const api=setup(async(input,init)=>{
    const url=new URL(input);assert.equal(url.searchParams.get('sig'),'private-sas');
    assert.ok(!init.headers.Authorization,'Store bearer must not be sent to blob storage');
    if(init.method==='HEAD')return new Response(null,{status:committed?200:404,headers:committed?{'content-length':String(bytes.length),'x-ms-meta-sha256':sha256}:{}});
    if(init.method==='GET')return new Response('<BlockList><UncommittedBlocks>'+[...blocks].map(([id,buffer])=>`<Block><Name>${id}</Name><Size>${buffer.length}</Size></Block>`).join('')+'</UncommittedBlocks></BlockList>');
    if(url.searchParams.get('comp')==='block'){
      const id=url.searchParams.get('blockid');putIds.push(id);
      assert.equal(init.headers['content-md5'],crypto.createHash('md5').update(init.body).digest('base64'));
      blocks.set(id,Buffer.from(init.body));
      if(blocks.size===2&&loseSecond)return new Response(null,{status:403});
      return new Response(null,{status:201});
    }
    const ids=[...init.body.matchAll(/<Latest>([^<]+)<\/Latest>/g)].map(m=>m[1]);
    assert.deepEqual(Buffer.concat(ids.map(id=>blocks.get(id))),bytes);
    assert.equal(init.headers['x-ms-meta-sha256'],sha256);committed=true;return new Response(null,{status:201});
  });
  await assert.rejects(api.upload(sas,file),/HTTP 403/);assert.equal(putIds.length,2);loseSecond=false;
  assert.deepEqual(await api.upload(sas,file),{size:bytes.length,sha256});assert.equal(putIds.length,2);
  assert.deepEqual(await api.upload(sas,file),{size:bytes.length,sha256});assert.equal(putIds.length,2);
});
test('untrusted upload URLs and local mutation fail without committing corrupted data',async t=>{
  const directory=fixture(t),file=path.join(directory,'packages.zip');fs.writeFileSync(file,'original bytes');let commits=0,calls=0;
  const api=setup(async(input,init)=>{
    calls++;const url=new URL(input);
    if(init.method==='HEAD'||init.method==='GET')return new Response(null,{status:404});
    if(url.searchParams.get('comp')==='block'){fs.writeFileSync(file,'modified bytes');return new Response(null,{status:201});}
    commits++;return new Response(null,{status:201});
  });
  for(const url of ['http://fixture.blob.core.windows.net/a?sig=secret','https://evil.example/a?sig=secret','https://fixture.blob.core.windows.net.evil.example/a?sig=secret']) {
    await assert.rejects(api.upload(url,file),/unexpected Store upload host/);
  }
  assert.equal(calls,0);
  await assert.rejects(api.upload('https://fixture.blob.core.windows.net/a?sig=secret',file),/upload file changed/);assert.equal(commits,0);
});
