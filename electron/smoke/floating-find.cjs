const assert = require('node:assert/strict');

module.exports = async ({ js, waitFor, input, window, check, root, name }) => {
  const q = JSON.stringify;
  const composer = `${root} [data-composer-text-input]`;
  await input(composer, '搜索时保留的小窗草稿');
  await js(`window.__findComposer=document.querySelector(${q(composer)})`);
  for (const nativeMenu of [false, true]) {
    await js(`(()=>{const el=document.querySelector(${q(composer)});el.focus({preventScroll:true});el.dispatchEvent(new FocusEvent('focusin',{bubbles:true}));})()`);
    if (nativeMenu) window.webContents.send('pudding:desktop:menu-command', 'search-conversation');
    else await js(`window.dispatchEvent(new KeyboardEvent('keydown',{key:'f',metaKey:true,bubbles:true,cancelable:true}))`);
    await waitFor(() => js(`document.querySelector(${q(root)})?.dataset.mode==='full'`), `${name}: Find expands compact history`);
    await waitFor(() => js(`document.querySelector(${q(root+' [role="search"] input')})===document.activeElement`), `${name}: Find receives focus`);
    await input(`${root} [role="search"] input`, '小窗恢复验收');
    await waitFor(() => js(`document.querySelector(${q(root+' [data-studio-conversation-history]')}).checkVisibility() && CSS.highlights.get(${q('pudding-conversation-search-match-'+(name==='studio'?'workspace-studio':'primary'))})?.size > 0`), `${name}: search highlights visible history`);
    assert.equal(await js(`window.__findComposer===document.querySelector(${q(composer)}) && window.__findComposer.value==='搜索时保留的小窗草稿'`), true);
    await js(`window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}))`);
    await waitFor(() => js(`!document.querySelector(${q(root+' [role="search"]')})`), `${name}: Escape closes Find`);
    await js(`document.querySelector(${q(root+' [data-studio-history-toggle]')}).click()`);
    await waitFor(() => js(`document.querySelector(${q(root)})?.dataset.mode==='compact'`), `${name}: history can collapse after search`);
    await js('new Promise(resolve=>setTimeout(resolve,350))');
  }
  await input(composer, '');
  await js('delete window.__findComposer');
  check(`${name}: keyboard and native-menu Find expand compact history, show matches and preserve the input/draft`);
};
