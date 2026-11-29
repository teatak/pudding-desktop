#!/usr/bin/env node
// One entry for candidate preparation and promotion. Public writes require publish/draft.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const build=require('./desktop-build.cjs');
const {readCandidate,readWindowsCandidate}=require('./release-candidate.cjs');
const draft=require('./release-draft.cjs');

function parse(argv,env) {
  const [command,...args]=argv;
  assert.ok(['prepare','status','draft','publish'].includes(command),
    'usage: release-run.cjs prepare [build options, --resume receipt] | status|draft|publish (BUILD_RESULT required)');
  if(command==='prepare') return {command,args};
  assert.ok(args.length===0,'pass BUILD_RESULT, not additional command arguments');
  assert.ok(env.BUILD_RESULT,'BUILD_RESULT is required');
  assert.ok(!env.PUDDING_APP_VERSION,'version overrides are not supported');
  return {command,file:path.resolve(env.BUILD_RESULT)};
}
function inspect(file,projectRoot) {
  const receipt=JSON.parse(fs.readFileSync(file));
  assert.equal(receipt.formatVersion,1);
  const platforms=[];
  for(const result of receipt.results) {
    assert.ok(['mac','windows'].includes(result.platform));
    if(result.status==='passed') (result.platform==='mac'?readCandidate:readWindowsCandidate)(file,projectRoot);
    platforms.push({platform:result.platform,status:result.status,error:result.error,units:result.units});
  }
  return {version:receipt.request.source.version,source:receipt.request.source,platforms,upgradeCheck:receipt.upgradeCheck||{status:'not recorded'},
    acceptance:'Build checks only; review change-specific upgrade/migration evidence before publishing.',
    storeSubmission:'Use explicit store-check / store-prepare / store-submit / store-status commands; not performed by Mac publish.'};
}
async function main(argv,env=process.env,projectRoot=path.resolve(__dirname,'..'),deps={}) {
  if(argv[0]?.startsWith('store-')) return require('./store-release.cjs').main(argv,env,projectRoot,deps.store||{});
  const opt=parse(argv,env);
  if(opt.command==='prepare') {
    const options=build.options(opt.args);
    assert.ok(options.arch==='all','prepare requires both Windows architectures; use desktop-build-windows for single-architecture diagnostics');
    // Keep accepted candidates local. Only explicit publication/Store commands upload packages.
    return (deps.build||build.main)(opt.args);
  }
  if(opt.command==='status') {
    const status=inspect(opt.file,projectRoot);
    console.log(JSON.stringify(status,null,2));return status;
  }
  // Mac promotion is independent of Windows artifacts. The candidate reader
  // still verifies every Mac byte and its exact source before any public write.
  const candidate=readCandidate(opt.file,projectRoot);
  const token=draft.resolveGitHubToken(env);
  const releases=await (deps.request||draft.githubRequest)('GET','/repos/teatak/pudding/releases?per_page=100',token);
  const matching=releases.filter(r=>r.tag_name===candidate.tag||draft.isRecoverableDraft(r,candidate.tag));
  assert.ok(matching.length<=1,'duplicate public release drafts');
  if(!matching[0] || matching[0].draft) await (deps.createDraft||draft.createCandidateDraft)(candidate,env,projectRoot);
  // Existing published versions are verified read-only by the same finalizer.
  await (deps.finalize||draft.main)([opt.command==='publish'?'publish':'status'],{...env,BUILD_RESULT:opt.file},projectRoot);
}
if(require.main===module) main(process.argv.slice(2)).catch(error=>{console.error(error.message);process.exitCode=1;});
module.exports={parse,inspect,main};
