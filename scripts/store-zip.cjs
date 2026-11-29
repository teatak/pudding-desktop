// Deterministic, uncompressed ZIP for the two already-compressed Store packages.
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const {crc32}=require('node:zlib');
const {sha256File}=require('./release-metadata.cjs');
function createZip(file,assets) {
  assert.equal(typeof crc32,'function','Store uploads require Node.js 24');
  const temporary=file+'.tmp';
  const output=fs.openSync(temporary,'w',0o600),entries=[];let offset=0;
  const write=buffer=>{let n=0;while(n<buffer.length) n+=fs.writeSync(output,buffer,n,buffer.length-n,offset+n);offset+=buffer.length;};
  try {
    for(const asset of [...assets].sort((a,b)=>a.name.localeCompare(b.name,'en'))) {
      assert.ok(asset.name===path.basename(asset.name)&&/^[A-Za-z0-9.-]+$/.test(asset.name));
      assert.equal(sha256File(asset.filePath),asset.sha256,'package changed before upload archive');
      const name=Buffer.from(asset.name),start=offset,header=Buffer.alloc(30);
      assert.ok(asset.size>0&&asset.size<0xffffffff&&offset+asset.size+1000<0xffffffff,'Store ZIP64 is not supported');
      header.writeUInt32LE(0x04034b50,0);header.writeUInt16LE(20,4);header.writeUInt16LE(33,12);
      header.writeUInt32LE(asset.size,18);header.writeUInt32LE(asset.size,22);header.writeUInt16LE(name.length,26);
      write(header);write(name);
      const input=fs.openSync(asset.filePath,'r'),buffer=Buffer.allocUnsafe(1024*1024);let crc=0,total=0;
      try {let n;while((n=fs.readSync(input,buffer,0,buffer.length,null))>0){const bytes=buffer.subarray(0,n);crc=crc32(bytes,crc);write(bytes);total+=n;}}
      finally {fs.closeSync(input);}
      assert.equal(total,asset.size,'package size changed');assert.equal(sha256File(asset.filePath),asset.sha256,'package changed while creating upload archive');
      header.writeUInt32LE(crc,14);fs.writeSync(output,header,0,header.length,start);
      entries.push({name,start,size:asset.size,crc});
    }
    const centralStart=offset;
    for(const entry of entries) {
      const header=Buffer.alloc(46);header.writeUInt32LE(0x02014b50,0);header.writeUInt16LE(20,4);header.writeUInt16LE(20,6);
      header.writeUInt16LE(33,14);header.writeUInt32LE(entry.crc,16);header.writeUInt32LE(entry.size,20);header.writeUInt32LE(entry.size,24);
      header.writeUInt16LE(entry.name.length,28);header.writeUInt32LE(entry.start,42);write(header);write(entry.name);
    }
    const end=Buffer.alloc(22);end.writeUInt32LE(0x06054b50,0);end.writeUInt16LE(entries.length,8);end.writeUInt16LE(entries.length,10);
    end.writeUInt32LE(offset-centralStart,12);end.writeUInt32LE(centralStart,16);write(end);
  } finally {fs.closeSync(output);}
  fs.renameSync(temporary,file);
  return {size:fs.statSync(file).size,sha256:sha256File(file)};
}
module.exports={createZip};
