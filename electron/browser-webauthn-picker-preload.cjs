const {ipcRenderer} = require('electron');
window.addEventListener('DOMContentLoaded',()=>{
  const select=document.querySelector('select');
  ipcRenderer.once('pudding:webauthn:init',(_event,data)=>{
    document.title=data.title;
    document.querySelector('h1').textContent=data.site;
    document.querySelector('#origin').textContent=data.origin;
    document.querySelector('label').textContent=data.message;
    for (const account of data.accounts) {
      const option=document.createElement('option');option.value=account.id;option.textContent=account.label;select.append(option);
    }
    document.querySelector('#accept').textContent=data.accept;
    document.querySelector('#cancel').textContent=data.cancel;
    select.focus();
  });
  document.querySelector('form').addEventListener('submit',event=>{
    event.preventDefault();if(select.value) ipcRenderer.send('pudding:webauthn:choose',select.value);
  });
  document.querySelector('#cancel').addEventListener('click',()=>ipcRenderer.send('pudding:webauthn:choose',null));
  window.addEventListener('keydown',event=>{if(event.key==='Escape') ipcRenderer.send('pudding:webauthn:choose',null);});
  ipcRenderer.send('pudding:webauthn:ready');
});
