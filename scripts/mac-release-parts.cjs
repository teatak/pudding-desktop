// Combine independently signed architectures without running electron-builder again.
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const crypto=require('node:crypto');
const {execFileSync}=require('node:child_process');
const {expectedAssetNames}=require('./release-metadata.cjs');
const {resolveReleaseChannel}=require('../packaging/release-channel.cjs');
function mergeMacParts(parts,output,source,{copyApp=(from,to)=>execFileSync('ditto',[from,to])}={}) {
  const yaml=require('js-yaml');
  const {updateInfoFile}=resolveReleaseChannel(source.channel,source.version);
  const feeds=[];
  for(const arch of ['x64','arm64']) {
    const directory=path.join(parts,arch),feed=yaml.load(fs.readFileSync(path.join(directory,updateInfoFile),'utf8'));
    assert.equal(feed.version,source.version,'architecture feed version mismatch');
    const names=['zip','dmg'].map(ext=>`Pudding-${source.version}-${arch}.${ext}`);
    assert.deepEqual(feed.files.map(f=>f.url).sort(),[...names].sort(),'unexpected architecture feed assets');
    for(const item of feed.files) {
      const file=path.join(directory,item.url);
      assert.equal(fs.statSync(file).size,item.size);
      assert.equal(crypto.createHash('sha512').update(fs.readFileSync(file)).digest('base64'),item.sha512,'architecture feed checksum mismatch');
    }
    assert.equal(feed.path,names[0]);assert.equal(feed.sha512,feed.files.find(f=>f.url===feed.path).sha512);
    feeds.push(feed);
  }
  fs.rmSync(output,{recursive:true,force:true});fs.mkdirSync(output,{recursive:true});
  for(const arch of ['arm64','x64']) {
    const directory=path.join(parts,arch),app=arch==='arm64'?'mac-arm64':'mac';
    copyApp(path.join(directory,app),path.join(output,app));
    for(const name of expectedAssetNames(`v${source.version}`,source.channel).filter(n=>n.includes(`-${arch}.`))) {
      fs.copyFileSync(path.join(directory,name),path.join(output,name));
    }
  }
  // Keep the legacy x64 ZIP fallback and both architecture entries, as Builder does.
  const combined={...feeds[0],files:feeds.flatMap(feed=>feed.files)};
  fs.writeFileSync(path.join(output,updateInfoFile),yaml.dump(combined));
}
module.exports={mergeMacParts};
