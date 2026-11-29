const { ipcRenderer } = require('electron');
window.addEventListener('DOMContentLoaded', () => {
  ipcRenderer.once('pudding:browser:prompt-init', (_event, data) => {
    document.title = data.title;
    document.querySelector('p').textContent = data.message;
    document.querySelector('input').value = data.defaultPrompt;
    document.querySelector('input').setAttribute('aria-label',data.message);
    document.querySelector('#accept').textContent = data.accept;
    document.querySelector('#cancel').textContent = data.cancel;
    document.querySelector('input').hidden = data.confirmOnly;
    document.querySelector('p').style.maxHeight = data.confirmOnly ? '200px' : '70px';
    if (data.confirmOnly) document.querySelector('#cancel').focus();
    else {document.querySelector('input').focus();document.querySelector('input').select();}
  });
  const respond = accept => ipcRenderer.send('pudding:browser:prompt-response', {accept, text:document.querySelector('input').value});
  document.querySelector('form').addEventListener('submit', event => {event.preventDefault(); respond(true);});
  document.querySelector('#cancel').addEventListener('click', () => respond(false));
  document.addEventListener('keydown', event => {if (event.key === 'Escape') respond(false);});
  ipcRenderer.send('pudding:browser:prompt-ready');
});
