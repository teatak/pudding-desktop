const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { selectedContractSnapshot } = require('./core-dependency.cjs');
const projectRoot = path.resolve(__dirname, '..');

function typecheckConfig(root, snapshot) {
  const web = path.join(root, 'web');
  const directory = path.join(root, '.core', 'typecheck', snapshot.hash);
  fs.mkdirSync(directory, { recursive: true });
  const file = path.join(directory, 'tsconfig.json');
  const content = JSON.stringify({
    extends: path.join(web, 'tsconfig.app.json'),
    compilerOptions: {
      rootDir: root,
      tsBuildInfoFile: path.join(directory, 'app.tsbuildinfo'),
      paths: { '@/*': [path.join(web, 'src/*')], '@/contracts/*': [path.join(snapshot.directory, '*')], 'zod': [path.join(web, 'node_modules/zod')] },
    },
    include: [path.join(web, 'src'), path.join(web, 'vite.config.ts'), path.join(root, 'electron/locales.json'), path.join(root, 'electron/local-file-types.json'), snapshot.directory],
  }, null, 2) + '\n';
  if (!fs.existsSync(file) || fs.readFileSync(file, 'utf8') !== content) {
    const temporary = path.join(directory, randomUUID() + '.tmp');
    try { fs.writeFileSync(temporary, content); fs.renameSync(temporary, file); }
    finally { fs.rmSync(temporary, { force: true }); }
  }
  return file;
}

function run(args = process.argv.slice(2)) {
  if (args.length && (args.length !== 1 || args[0] !== '--typecheck')) throw new Error('usage: web-build.cjs [--typecheck]');
  const root = projectRoot;
  const snapshot = selectedContractSnapshot();
  const config = typecheckConfig(root, snapshot);
  const env = { ...process.env, PUDDING_CONTRACTS_DIR: snapshot.directory };
  const execute = (script, argv) => {
    const result = spawnSync(process.execPath, [path.join(root, 'web/node_modules', script), ...argv], { cwd: path.join(root, 'web'), env, stdio: 'inherit' });
    if (result.error) throw result.error;
    if (result.status !== 0) { process.exitCode = result.status || 1; return false; }
    return true;
  };
  if (!execute('typescript/bin/tsc', ['--build', config]) || args[0] === '--typecheck') return;
  if (!execute('vite/bin/vite.js', ['build'])) return;
  execute('vite/bin/vite.js', ['build', '--mode', 'remote']);
}
if (require.main === module) { try { run(); } catch (error) { console.error(error.message); process.exitCode = 1; } }
module.exports = { typecheckConfig };
