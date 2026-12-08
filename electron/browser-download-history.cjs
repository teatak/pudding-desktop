const fs=require('node:fs');
const path=require('node:path');
const {randomUUID}=require('node:crypto');
const historyLimit=500;
const fields=['id','sessionID','tabID','windowID','url','filename','state','receivedBytes','totalBytes','startedAt','finishedAt','error','errorCode','sourceTitle'];
function storedDownload(record) {
  const row=Object.fromEntries(fields.filter(key=>record[key]!==undefined).map(key=>[key,record[key]]));
  if(record.path) row.savePath=record.path;
  return row;
}
function readDownloadHistory(file) {
  let text;
  try {text=fs.readFileSync(file,'utf8');} catch(error) {if(error.code==='ENOENT') return [];throw error;}
  const data=JSON.parse(text);
  if(data.version!==1 || !Array.isArray(data.downloads)) throw new Error('invalid download history format');
  const ids=new Set();
  return data.downloads.map(row=>{
    if(!row || !/^[0-9a-f-]{36}$/.test(row.id) || ids.has(row.id) ||
       ['sessionID','tabID','filename','startedAt'].some(key=>typeof row[key]!=='string' || !row[key]) ||
       ['windowID','url','sourceTitle','finishedAt','error','errorCode'].some(key=>row[key]!==undefined && typeof row[key]!=='string') ||
       !['progressing','completed','failed','cancelled'].includes(row.state) ||
       !Number.isFinite(row.receivedBytes) || row.receivedBytes<0 || !Number.isFinite(row.totalBytes) || row.totalBytes<0 ||
       !Number.isFinite(Date.parse(row.startedAt))) throw new Error('invalid download history record');
    if(row.savePath!==undefined && (typeof row.savePath!=='string' || !path.isAbsolute(row.savePath) ||
       path.basename(row.savePath)!==row.filename)) throw new Error('invalid download history path');
    if(row.state==='completed' && !row.savePath) throw new Error('completed download has no saved path');
    ids.add(row.id);
    const parent=row.savePath?path.dirname(row.savePath):undefined;
    const legacyDir=parent && path.basename(parent).startsWith(`download-${row.id}-`) ? parent : undefined;
    return {...Object.fromEntries(fields.filter(key=>row[key]!==undefined).map(key=>[key,row[key]])),
      path:row.savePath,directory:legacyDir,item:null,contents:null};
  });
}
function writeDownloadHistory(file, records) {
  fs.mkdirSync(path.dirname(file),{recursive:true,mode:0o700});
  const temporary=`${file}.${randomUUID()}.tmp`;
  try {
    fs.writeFileSync(temporary,JSON.stringify({version:1,downloads:records.map(storedDownload)}),{mode:0o600});
    fs.renameSync(temporary,file);
  } finally {fs.rmSync(temporary,{force:true});}
}
module.exports={readDownloadHistory,writeDownloadHistory,historyLimit};
