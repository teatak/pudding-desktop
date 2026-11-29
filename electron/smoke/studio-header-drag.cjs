const assert = require('node:assert/strict');
const {BrowserWindow}=require('electron');

// Check transitions before any resize, which can refresh Electron's drag map.
module.exports = async ({js,click,waitFor,window,nativeInput,screenPoint,check,transitions=true,focusSelector='[data-studio-conversation] textarea',header='[data-studio-chat-toolbar] header'}) => {
  const drag = async (label, fraction=.5) => {
    await waitFor(()=>js(`!!document.querySelector('${header}')`),'inline header');
    const point=await js(`(()=>{const h=document.querySelector('${header}'),r=h.getBoundingClientRect(),a=h.firstElementChild.firstElementChild.getBoundingClientRect(),b=h.lastElementChild.getBoundingClientRect();return {x:(a.right+b.left)/2,y:r.top+r.height*${fraction}}})()`);
    const before=window.getBounds(),p=screenPoint(point);
    const body=screenPoint(await js(`(()=>{const r=document.querySelector(${JSON.stringify(focusSelector)}).getBoundingClientRect();return {x:r.x+20,y:r.y+10}})()`));
    await nativeInput.raw('click-drag',body.x,body.y,p.x,p.y,p.x+36,p.y+24);
    const after=window.getBounds();
    if(after.x===before.x) console.log('blocked drag regions',await js(`(()=>{const p=${JSON.stringify(point)},regions=[...document.querySelectorAll('*')].filter(e=>getComputedStyle(e).webkitAppRegion==='no-drag').map(e=>({e,r:e.getBoundingClientRect()})).filter(({r})=>r.left<=p.x&&r.right>=p.x&&r.top<=p.y&&r.bottom>=p.y);return {hit:document.elementFromPoint(p.x,p.y)?.outerHTML.slice(0,400),regions:regions.map(({e,r})=>({tag:e.tagName,cls:e.className,rect:r.toJSON(),visibility:getComputedStyle(e).visibility,text:e.textContent.slice(0,100)}))}})()`));
    assert.ok(Math.abs(after.x-before.x-36)<2&&Math.abs(after.y-before.y-24)<2,`${label}: ${JSON.stringify({before,after,point})}`);
    window.setPosition(before.x,before.y);
  };
  await nativeInput('status');
  const auxiliary=new BrowserWindow({x:window.getBounds().x+window.getBounds().width-180,y:window.getBounds().y+100,width:160,height:100,show:true,title:'Disposable drag focus fixture'});
  try {
    await waitFor(()=>auxiliary.isFocused(),'fixture owns focus before activating the main window');
    for(const fraction of [.2,.5,.8]) await drag('activated window header '+fraction,fraction);
    const viewport=`document.querySelector(${JSON.stringify(focusSelector)})?.closest('.pudding-conversation')?.querySelector('[data-transcript-viewport]')`;
    if(await js(`!!${viewport}`)) {
      const previous=await js(`${viewport}.scrollTop`);
      for(const fraction of [0,.5,1]) {
        await js(`(()=>{const v=${viewport};v.scrollTop=(v.scrollHeight-v.clientHeight)*${fraction}})()`);
        await js('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))');
        await drag('activated populated conversation scroll '+fraction);
      }
      await js(`(()=>{const v=${viewport};v.scrollTop=${previous}})()`);
    }
  } finally {auxiliary.destroy();}
  if(!transitions) return;
  for(let i=0;i<3;i++) {
    await click('[data-studio] [data-focus-toggle]');
    await waitFor(()=>js(`!document.querySelector('[data-studio-conversation-shell][data-inline]')`),'floating');
    await click('[data-studio] [data-focus-toggle]');
    await drag('floating to inline '+i);
    await click('[data-sidebar-toggle]');
    await new Promise(r=>setTimeout(r,350));
    await drag('sidebar toggle '+i);
  }
  await click('[data-sidebar-toggle]');
  await new Promise(r=>setTimeout(r,350));
  check('populated Studio native header drag survives window activation, scrolling, focus transitions and sidebar changes without resizing');
};
