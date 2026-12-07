// Interactive native-IME acceptance: use OS keyboard input in the visible test
// window, then deliberately commit with Cmd/Ctrl+Enter. The harness observes
// trusted events and real Git; it synthesizes none.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

module.exports = async ({ api, js, waitFor, check, window, projectRoot, sessionID, reportDir }) => {
  const q = JSON.stringify;
  const git = args => execFileSync('git', ['-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgSign=false', '-C', projectRoot, ...args], { encoding: 'utf8', stdio: 'pipe' }).trim();
  git(['init', '-b', 'main']); git(['config', 'user.name', 'IME test']); git(['config', 'user.email', 'ime@example.invalid']);
  fs.writeFileSync(path.join(projectRoot, 'ime.txt'), 'base\n'); git(['add', '.']); git(['commit', '-m', 'Disposable IME baseline']);
  const baseline = git(['rev-parse', 'HEAD']);
  fs.writeFileSync(path.join(projectRoot, 'ime.txt'), 'changed\n');
  fs.writeFileSync(path.join(projectRoot, 'untracked.txt'), 'must not be staged by candidate Enter\n');
  const roots = (await api(`/sessions/${sessionID}/project/tree`)).roots;
  const rootID = roots.find(root => root.path === projectRoot).id;
  await js(`import('/src/main.tsx').then(({router})=>router.navigate({to:'/',search:{session:${q(sessionID)}}}))`);
  await js(`import('/src/state/projectRevealStore.ts').then(m=>m.requestProjectFileReveal({sessionID:${q(sessionID)},rootPath:${q(projectRoot)},relativePath:'ime.txt'}))`);
  await js(`window.__gitImeEvents=[];for(const type of ['compositionstart','compositionupdate','compositionend','keydown','input']) document.addEventListener(type,e=>{
    if(!e.target.matches('[data-project-git-list] textarea'))return;
    window.__gitImeEvents.push({type,key:e.key,keyCode:e.keyCode,meta:e.metaKey,ctrl:e.ctrlKey,data:e.data,trusted:e.isTrusted,composing:e.isComposing,value:e.target.value});
  },true);`);
  const requests = [];
  window.webContents.session.webRequest.onBeforeRequest((details, callback) => {
    if (/\/project\/git\/(commit|stage|pull|push|publish|sync)$/.test(new URL(details.url).pathname) && details.method === 'POST') requests.push({ url: details.url, method: details.method });
    callback({});
  });
  window.setContentSize(1440, 920);
  const snapshots = [];
  let checkpointEventCount = 0;
  let lastCommand = '';
  const snapshot = async () => ({
    baseline, head: git(['rev-parse', 'HEAD']), status: git(['status', '--porcelain']), staged: git(['diff', '--cached', '--name-only']),
    ...await js(`({events:window.__gitImeEvents,value:document.querySelector('[data-project-git-list] textarea')?.value,enabled:document.querySelector('[data-project-git-list] button[type=submit]')?.disabled===false})`),
    requests,
  });
  try {
    await waitFor(async () => {
      await new Promise(resolve => setTimeout(resolve, 200));
      const current = await snapshot();
      fs.writeFileSync(path.join(reportDir, 'live.json'), JSON.stringify(current, null, 2));
      const control = path.join(reportDir, 'control.json');
      if (!fs.existsSync(control)) return false;
      const command = JSON.parse(fs.readFileSync(control, 'utf8'));
      if (command.id === lastCommand) return false;
      lastCommand = command.id;
      if (command.action === 'checkpoint') {
        const attempt = current.events.slice(checkpointEventCount);
        assert.equal(current.head, baseline, 'candidate Enter must not create a commit');
        assert.equal(current.requests.filter(r => /\/(commit|pull|push|publish|sync)$/.test(new URL(r.url).pathname)).length, 0, 'candidate Enter sends no commit, pull or push request');
        assert.equal(current.staged, command.staged || '', 'candidate Enter leaves the index untouched');
        assert.equal(current.enabled, true, 'the real commit action is enabled');
        assert.ok(attempt.some(e => e.type === 'compositionstart' && e.trusted));
        assert.ok(attempt.some(e => e.type === 'compositionupdate' && e.trusted), 'native candidate composition is observed');
        assert.ok(attempt.some(e => e.type === 'compositionend'), 'composition ends');
        // Pinyin Enter can accept raw phonetic letters; Space selects Chinese
        // characters. The native composition + Enter sequence is the risk.
        assert.ok(attempt.some(e => e.type === 'keydown' && e.key === 'Enter' && e.trusted && (e.composing || e.keyCode === 229)), 'trusted IME Enter reaches the real input');
        checkpointEventCount = current.events.length;
        snapshots.push({ name: command.id, ...current });
        fs.writeFileSync(path.join(reportDir, 'checkpoints.json'), JSON.stringify(snapshots, null, 2));
        check(`native candidate Enter preserves Git HEAD and index (${command.id})`);
      } else if (command.action === 'stage') {
        await api(`/sessions/${sessionID}/project/git/stage`, 'POST', { rootID, paths: ['ime.txt'] });
        await js(`import('/src/main.tsx').then(({router})=>router.options.context.queryClient.invalidateQueries({queryKey:['session',${q(sessionID)},'project','git']}))`);
      } else if (command.action === 'finish') {
        assert.ok(snapshots.some(s => !s.staged) && snapshots.some(s => s.staged === 'ime.txt'), 'both unstaged and staged cases verified');
        assert.ok(current.events.slice(checkpointEventCount).some(e => e.type === 'keydown' && e.key === 'Enter' && e.trusted && (e.meta || e.ctrl) && !e.composing), 'a trusted Cmd/Ctrl+Enter deliberately submits');
        assert.notEqual(current.head, baseline, 'a subsequent deliberate Cmd/Ctrl+Enter commits');
        assert.equal(current.requests.filter(r => new URL(r.url).pathname.endsWith('/commit')).length, 1, 'exactly one deliberate commit');
        assert.equal(git(['show', '--format=', '--name-only', 'HEAD']), 'ime.txt', 'only the staged file was committed');
        assert.match(current.status, /\?\? untracked.txt/, 'untracked work remains uncommitted');
        fs.writeFileSync(path.join(reportDir, 'final.json'), JSON.stringify(current, null, 2));
        check('deliberate Cmd/Ctrl+Enter commits once and leaves untracked work alone');
        return true;
      }
      return false;
    }, 'native IME operator checkpoints', 600_000);
  } finally {
    window.webContents.session.webRequest.onBeforeRequest(null);
  }
};
