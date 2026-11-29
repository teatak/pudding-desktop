#!/usr/bin/env node
const {readCandidateFromEnv} = require('./release-candidate.cjs');
const {createCandidateDraft} = require('./release-draft.cjs');

async function main(argv, env) {
  if (argv.length > 1 || (argv.length === 1 && argv[0] !== '--plan')) {
    throw new Error('usage: BUILD_RESULT=path/to/build-result.json node scripts/release-local.cjs [--plan]');
  }
  const candidate = readCandidateFromEnv(env);
  if (argv[0] === '--plan') {
    console.log(JSON.stringify({tag:candidate.tag,source:candidate.source,assets:candidate.assets,
      rebuild:false,renotarize:false,publishes:false,storeSubmission:false},null,2));
    return;
  }
  await createCandidateDraft(candidate, env);
  console.log('Draft is ready. Publish it with: make desktop-release-finalize BUILD_RESULT=' + JSON.stringify(candidate.receiptPath));
}

if (require.main === module) main(process.argv.slice(2), process.env).catch(error => {
  console.error('Local release failed: ' + error.message); process.exitCode = 1;
});
module.exports = {main};
