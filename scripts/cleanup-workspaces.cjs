const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const crypto=require('node:crypto');
const {spawnSync}=require('node:child_process');
const {resolveReleaseChannel}=require('../packaging/release-channel.cjs');
const inside=(root,file)=>file===root||file.startsWith(root+path.sep);
function managedDirectory(root,relative) {
  const target=path.resolve(root,relative);
  assert.ok(inside(root,target)&&target!==root,'managed directory escapes project');
  let current=root;
  for(const part of path.relative(root,target).split(path.sep)) {
    current=path.join(current,part);
    const stat=fs.lstatSync(current,{throwIfNoEntry:false});
    if(!stat)break;
    assert.ok(stat.isDirectory()&&!stat.isSymbolicLink(),'managed directory must not be a symlink: '+current);
  }
  return target;
}
// Call again immediately before deletion. Never print process arguments (possibly credentials).
function usageSnapshot({run=spawnSync}={}) {
  assert.ok(['darwin','linux'].includes(process.platform),'cleanup requires lsof/ps on the local build coordinator; remote Windows VM files are not cleaned');
  const files=run('lsof',['-nP','-Fpn'],{encoding:'utf8',maxBuffer:100*1024*1024,timeout:15000});
  if(files.error||files.status!==0)throw files.error||Error('cannot inspect open files; cleanup stopped');
  const ps=run('ps',['-axo','pid=,ppid=,command='],{encoding:'utf8',maxBuffer:20*1024*1024,timeout:10000});
  if(ps.error||ps.status!==0)throw ps.error||Error('cannot inspect processes; cleanup stopped');
  const rows=ps.stdout.split('\n').map(l=>l.trim().match(/^(\d+)\s+(\d+)\s+(.*)$/)).filter(Boolean);
  const ancestors=new Set([process.pid]);let pid=process.pid;
  for(;;) {
    const row=rows.find(r=>Number(r[1])===pid);
    if(!row||Number(row[2])<1||ancestors.has(Number(row[2])))break;
    pid=Number(row[2]);ancestors.add(pid);
  }
  const commands=rows.filter(r=>!ancestors.has(Number(r[1]))).map(r=>r[3]);
  const open=[];
  for(const line of files.stdout.split('\n')) {
    // Parent shells and the caller may themselves hold a workspace open.
    if(line[0]==='n')open.push(line.slice(1));
  }
  return directory=>{
    const names=[directory];
    // macOS exposes the same temporary directories through both spellings.
    if(process.platform==='darwin'&&/^\/private\/(tmp|var)\//.test(directory))names.push(directory.slice('/private'.length));
    return names.some(name=>open.some(file=>inside(name,file))||commands.some(command=>command.includes(name)));
  };
}
function validateVersions(versions) {
  assert.ok(Array.isArray(versions)&&versions.length>0,'temporary workspace versions are required');
  for(const version of versions)resolveReleaseChannel(typeof version==='string'&&version.includes('-')?'preview':'stable',version);
}
function temporaryPath(directory,{home=os.homedir(),temporaryRoots=[os.tmpdir(),...(process.platform==='darwin'?['/private/tmp']:[])]}={}) {
  const stat=fs.lstatSync(directory);
  assert.ok(stat.isDirectory(),'temporary workspace must be a real directory');
  if(process.getuid)assert.equal(stat.uid,process.getuid(),'temporary workspace must belong to the current user');
  const target=fs.realpathSync(directory);
  const realHome=fs.realpathSync(home);
  // On the local macOS/Linux coordinator, an overridden TMPDIR must not turn
  // Library/Caches, app data or a checkout under the user's home into disposable data.
  if(process.platform!=='win32')assert.ok(!inside(realHome,target),'temporary workspace must not be user application data');
  const roots=temporaryRoots.map(p=>fs.realpathSync(p));
  assert.ok(roots.includes(path.dirname(target)),'only a registered direct child of the system temporary directory may be cleaned');
  assert.ok(![path.parse(target).root,realHome].includes(path.dirname(target)),'temporary root must not be a home or filesystem root');
  return target;
}
function registerTemporary(projectRoot,directory,versions) {
  validateVersions(versions);
  const root=fs.realpathSync(projectRoot),target=temporaryPath(directory),stat=fs.lstatSync(target);
  assert.ok(!inside(target,root),'cannot register the project or its parent for cleanup');
  const registry=managedDirectory(root,'dist/cleanup-temporary');
  fs.mkdirSync(registry,{recursive:true});
  const file=path.join(registry,crypto.createHash('sha256').update(target).digest('hex')+'.json');
  const entry={formatVersion:1,projectRoot:root,directory:target,versions:[...new Set(versions)],
    device:stat.dev,inode:stat.ino,host:os.hostname(),pid:process.pid,createdAt:new Date().toISOString()};
  fs.writeFileSync(file,JSON.stringify(entry,null,2)+'\n',{flag:'wx',mode:0o600});
  return file;
}
function temporaryEntries(root) {
  const registry=managedDirectory(root,'dist/cleanup-temporary');
  if(!fs.existsSync(registry))return [];
  return fs.readdirSync(registry).filter(n=>/^[a-f0-9]{64}\.json$/.test(n)).map(name=>{
    const registryFile=path.join(registry,name);
    assert.ok(fs.lstatSync(registryFile).isFile(),'temporary registration must be a regular file');
    const registration=JSON.parse(fs.readFileSync(registryFile,'utf8'));
    assert.equal(registration.formatVersion,1);assert.equal(registration.projectRoot,root);
    validateVersions(registration.versions);
    assert.ok(typeof registration.directory==='string'&&path.isAbsolute(registration.directory));
    assert.ok(!inside(registration.directory,root),'cannot clean the project or its parent');
    assert.ok(Number.isSafeInteger(registration.pid)&&registration.pid>0&&typeof registration.host==='string','invalid temporary workspace owner');
    assert.equal(name,crypto.createHash('sha256').update(registration.directory).digest('hex')+'.json','temporary registration path mismatch');
    return {...registration,registryFile,registration};
  });
}
module.exports={usageSnapshot,registerTemporary,temporaryPath,temporaryEntries,managedDirectory};
