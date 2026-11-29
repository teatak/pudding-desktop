const path = require('node:path');
const { isMainThread, workerData } = require('node:worker_threads');
// Packaged apps always use their bundled contract, ignoring development env.
const packaged = __dirname.includes('.asar');
const contractsDirectory = packaged ? path.join(__dirname, '../web/contracts')
  : (!isMainThread && workerData?.contractsDirectory)
    || require('../scripts/core-dependency.cjs').selectedContractSnapshot().directory;
function loadCoreContract(name) {
  if (!['runtime.json', 'widget.json', 'studio.json', 'plugin.json'].includes(name)) throw new Error('Unknown Core contract: ' + name);
  return require(path.join(contractsDirectory, name));
}
module.exports = { contractsDirectory, loadCoreContract };
