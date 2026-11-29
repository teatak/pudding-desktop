// Official MSIX/AppX submission API. Tokens and SAS URLs never enter persisted reports.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const crypto = require('node:crypto');
const {execFileSync} = require('node:child_process');
const {sha256File} = require('./release-metadata.cjs');
const applicationId = '9P0T8NV49C51';
const identityName = 'Teatak.Pudding';
const publisher = 'CN=B4CD8474-3C41-4CDF-A03E-3610A8D0DE64';
const service = 'pudding-store-release';
const origin = 'https://manage.devcenter.microsoft.com';
const guid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
function readConfig(file) {
  assert.ok(fs.existsSync(file),'Store credentials are not configured; see docs/windows-store-api.md');
  const config=JSON.parse(fs.readFileSync(file));
  assert.deepEqual(Object.keys(config).sort(),['clientId','tenantId']);
  assert.match(config.tenantId,guid,'invalid tenant ID');
  assert.match(config.clientId,guid,'invalid client ID');
  return config;
}
function secret(config,env=process.env) {
  if(env.PUDDING_STORE_CLIENT_SECRET) return env.PUDDING_STORE_CLIENT_SECRET;
  assert.equal(process.platform,'darwin','set PUDDING_STORE_CLIENT_SECRET from your CI secret store');
  try {return execFileSync('/usr/bin/security',['find-generic-password','-s',service,'-a',config.clientId,'-w'],
    {encoding:'utf8',stdio:['ignore','pipe','pipe']}).replace(/\r?\n$/,'');}
  catch {throw Error('Store secret is unavailable in Keychain; see docs/windows-store-api.md');}
}
function safeText(value) {
  return String(value||'').replace(/https?:\/\/\S+/g,'[URL omitted]').replace(/Bearer\s+\S+/gi,'Bearer [redacted]')
    .replace(/(client_secret|access_token|sig)\s*[:=]\s*[^\s,]+/gi,'$1=[redacted]').slice(0,2000);
}
function httpError(label,response) {
  const id=response.headers.get('x-ms-request-id')||response.headers.get('request-id')||'';
  const error=Error(`${label}: HTTP ${response.status}${/^[a-zA-Z0-9-]{1,80}$/.test(id)?` (request ${id})`:''}`);
  error.status=response.status;return error;
}
function client(config,{env=process.env,fetcher=fetch,getSecret=secret,delay=ms=>new Promise(resolve=>setTimeout(resolve,ms))}={}) {
  let token,expires=0;
  async function transport(url,init,label,retry=false,allowed=[]) {
    for(let attempt=0;;attempt++) {
      let response;
      try {response=await fetcher(url,{...init,redirect:'error',signal:AbortSignal.timeout(120000)});}
      catch {if(retry&&attempt<2){await delay(1000*2**attempt);continue;}throw Error(`${label}: network error or timeout; rerun the same receipt to reconcile`);}
      if(response.ok||allowed.includes(response.status)) return response;
      if(retry&&attempt<2&&[408,429,500,502,503,504].includes(response.status)) {
        const seconds=Number(response.headers.get('retry-after'));
        await response.body?.cancel();await delay(Math.min(30000,Math.max(1000,Number.isFinite(seconds)?seconds*1000:1000*2**attempt)));continue;
      }
      throw httpError(label,response);
    }
  }
  async function accessToken() {
    if(token&&Date.now()<expires) return token;
    const body=new URLSearchParams({grant_type:'client_credentials',client_id:config.clientId,
      client_secret:getSecret(config,env),resource:origin});
    const response=await transport(`https://login.microsoftonline.com/${config.tenantId}/oauth2/token`,
      {method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body},'Store authentication');
    let data;try {data=await response.json();} catch {throw Error('Store authentication returned invalid JSON');}
    assert.ok(typeof data.access_token==='string'&&data.access_token.length>0,'authentication returned no token');
    token=data.access_token;expires=Date.now()+(Math.max(60,Number(data.expires_in)||3600)-30)*1000;
    return token;
  }
  async function request(method,route,body) {
    assert.ok(['GET','POST','PUT'].includes(method));
    assert.match(route,new RegExp(`^/applications/${applicationId}(?:/submissions(?:/[0-9]+(?:/(?:status|commit))?)?)?$`),'invalid Store route');
    for(let attempt=0;;attempt++) {
      const bearer=await accessToken();
      try {
        const response=await transport(origin+'/v1.0/my'+route,{method,
          headers:{Authorization:`Bearer ${bearer}`,'content-type':'application/json'},
          ...(body===undefined?{}:{body:JSON.stringify(body)})},'Store API',method==='GET');
        const text=await response.text();
        try {return text?JSON.parse(text):{};} catch {throw Error('Store API returned invalid JSON');}
      } catch(error) {if(error.status===401&&attempt===0){token=undefined;continue;}throw error;}
    }
  }
  async function upload(sas,file,onProgress=()=>{}) {
    const base=new URL(sas);
    assert.ok(base.protocol==='https:'&&/^[a-z0-9]+\.blob\.core\.windows\.net$/.test(base.hostname)&&!base.port&&!base.username&&!base.password,'unexpected Store upload host');
    assert.ok(base.searchParams.has('sig'),'missing Store upload authorization');
    const size=fs.statSync(file).size,sha256=sha256File(file),blockSize=8*1024*1024;
    const url=parameters=>{const value=new URL(base);for(const [k,v] of Object.entries(parameters)) value.searchParams.set(k,v);return value.toString();};
    const headers=()=>({'x-ms-version':'2021-12-02','x-ms-date':new Date().toUTCString()});
    const head=await transport(base.toString(),{method:'HEAD',headers:headers()},'Store upload verification',true,[404]);
    if(head.ok&&head.headers.get('x-ms-meta-sha256')===sha256&&Number(head.headers.get('content-length'))===size) return {size,sha256};
    const response=await transport(url({comp:'blocklist',blocklisttype:'all'}),{method:'GET',headers:headers()},'Store upload recovery',true,[404]);
    const xml=response.status===404?'':await response.text();
    const existing=new Map([...xml.matchAll(/<Block>\s*<Name>([A-Za-z0-9+/=]+)<\/Name>\s*<Size>(\d+)<\/Size>\s*<\/Block>/g)].map(m=>[m[1],Number(m[2])]));
    const blocks=[],fd=fs.openSync(file,'r');
    try {
      for(let offset=0,index=0;offset<size;offset+=blockSize,index++) {
        const length=Math.min(blockSize,size-offset),buffer=Buffer.allocUnsafe(length);
        assert.equal(fs.readSync(fd,buffer,0,length,offset),length,'upload file changed');
        const id=crypto.createHash('sha256').update(`${sha256}:${index}`).digest('base64');blocks.push(id);
        if(existing.get(id)!==length) await transport(url({comp:'block',blockid:id}),{method:'PUT',
          headers:{...headers(),'content-length':String(length),'content-md5':crypto.createHash('md5').update(buffer).digest('base64')},body:buffer},'Store block upload',true);
        onProgress(Math.min(size,offset+length),size);
      }
    } finally {fs.closeSync(fd);}
    assert.equal(sha256File(file),sha256,'upload file changed');
    const body='<?xml version="1.0" encoding="utf-8"?><BlockList>'+blocks.map(id=>`<Latest>${id}</Latest>`).join('')+'</BlockList>';
    await transport(url({comp:'blocklist'}),{method:'PUT',headers:{...headers(),'content-type':'application/xml',
      'x-ms-blob-content-type':'application/zip','x-ms-meta-sha256':sha256},body},'Store upload completion',true);
    const verified=await transport(base.toString(),{method:'HEAD',headers:headers()},'Store upload verification',true);
    assert.equal(Number(verified.headers.get('content-length')),size,'Store upload size mismatch');
    assert.equal(verified.headers.get('x-ms-meta-sha256'),sha256,'Store upload digest marker mismatch');
    return {size,sha256};
  }
  return {request,upload};
}
module.exports={applicationId,identityName,publisher,service,guid,readConfig,secret,safeText,client};
