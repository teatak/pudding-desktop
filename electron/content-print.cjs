const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { randomUUID } = require('node:crypto');

function validatePrintRequest(request) {
  if (!request || typeof request.html !== 'string' || !request.html.startsWith('<!doctype html><html><head>')
    || Buffer.byteLength(request.html) > 64 * 1024 * 1024) throw new Error('Invalid PDF export request');
  return request;
}

async function exportPDF(owner, input) {
  const request = validatePrintRequest(input);
  const { BrowserWindow, session } = require('electron');
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'pudding-print-'));
  const file = path.join(directory, 'document.html');
  const url = pathToFileURL(file).href;
  const isolated = session.fromPartition('print-' + randomUUID());
  isolated.webRequest.onBeforeRequest((details, callback) => callback({ cancel: details.url !== url && !details.url.startsWith('data:') }));
  const window = new BrowserWindow({ show: false, parent: owner, width: 900, height: 1000,
    webPreferences: { session: isolated, sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  try {
    // The snapshot is inert. No scripts, network access, navigation or file assets.
    const csp = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:; base-uri 'none'; form-action 'none'">`;
    await fs.writeFile(file, request.html.replace('<head>', '<head>' + csp));
    await window.loadURL(url);
    await window.webContents.executeJavaScript(`Promise.all([...document.images].map(image => image.decode()
      .catch(() => { throw new Error('Unable to decode PDF image: ' + image.alt); })))
      .then(() => document.fonts.ready).then(() => true)`);
    // The same @page rules drive window.print and PDF export. Do not scale the
    // Page's CSS pixels to a second paper size or inherit the editor's zoom.
    return new Uint8Array(await window.webContents.printToPDF({ preferCSSPageSize: true, scale: 1,
      printBackground: true, displayHeaderFooter: false }));
  } finally {
    if (!window.isDestroyed()) window.destroy();
    isolated.webRequest.onBeforeRequest(null);
    await fs.rm(directory, { recursive: true, force: true });
  }
}
module.exports = { exportPDF, validatePrintRequest };
