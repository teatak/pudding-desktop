const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {execFileSync}=require('node:child_process');
const {createZip}=require('../../scripts/store-zip.cjs');
const {sha256File}=require('../../scripts/release-metadata.cjs');
test('deterministic Store ZIP extracts to exactly the accepted package bytes',t=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'pudding-store-zip-test-'));
  t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
  const assets=['x64','arm64'].map(arch=>{
    const name=`Pudding-1.2.3-windows-${arch}.appx`,filePath=path.join(directory,name);
    fs.writeFileSync(filePath,Buffer.alloc(1024*1024+17,arch==='x64'?41:42));
    return {name,filePath,size:fs.statSync(filePath).size,sha256:sha256File(filePath)};
  });
  const first=path.join(directory,'first.zip'),second=path.join(directory,'second.zip');
  assert.deepEqual(createZip(first,assets),createZip(second,[...assets].reverse()));
  if(process.platform!=='win32') {
    execFileSync('unzip',['-t',first],{stdio:'pipe'});
    for(const asset of assets)assert.deepEqual(execFileSync('unzip',['-p',first,asset.name],{maxBuffer:4*1024*1024}),fs.readFileSync(asset.filePath));
  }
  fs.appendFileSync(assets[0].filePath,'changed');
  assert.throws(()=>createZip(second,assets),/package changed/);
});
