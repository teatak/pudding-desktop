const { ipcRenderer } = require('electron');
window.addEventListener('DOMContentLoaded', () => {
  ipcRenderer.once('pudding:browser:prompt-init', (_event, data) => {
    document.title = data.title;
    const header = document.querySelector('#header');
    const icon = document.querySelector('#icon');
    const heading = document.querySelector('#heading');
    const origin = document.querySelector('#origin');
    const message = document.querySelector('#message');
    const detail = document.querySelector('#detail');
    const warning = document.querySelector('#warning');
    const input = document.querySelector('input');
    const hasHeading = Boolean(data.heading);
    header.hidden = !hasHeading;
    icon.hidden = data.kind !== 'permission';
    heading.textContent = data.heading || '';
    origin.textContent = data.origin || '';
    origin.hidden = !data.origin;
    message.textContent = data.message || '';
    message.dataset.emphasis = hasHeading ? 'true' : 'false';
    detail.textContent = data.detail || '';
    detail.hidden = !data.detail;
    warning.textContent = data.warning || '';
    warning.hidden = !data.warning;
    input.value = data.defaultPrompt || '';
    input.setAttribute('aria-label', data.message || '');
    input.hidden = data.confirmOnly;
    document.querySelector('#accept').textContent = data.accept;
    document.querySelector('#cancel').textContent = data.cancel;
    if (data.confirmOnly) document.querySelector('#cancel').focus();
    else {input.focus(); input.select();}
  });
  const respond = accept => ipcRenderer.send('pudding:browser:prompt-response', {accept, text:document.querySelector('input').value});
  document.querySelector('form').addEventListener('submit', event => {event.preventDefault(); respond(true);});
  document.querySelector('#cancel').addEventListener('click', () => respond(false));
  document.addEventListener('keydown', event => {if (event.key === 'Escape') respond(false);});
  ipcRenderer.send('pudding:browser:prompt-ready');
});
