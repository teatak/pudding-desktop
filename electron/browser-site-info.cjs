const { X509Certificate } = require('node:crypto');
const {browserContentsLifetime}=require('./browser-contents-lifetime.cjs');

function webOrigin(value) {
  try { const url = new URL(value); return /^https?:$/.test(url.protocol) ? url.origin : ''; }
  catch { return ''; }
}

async function readIssuerOrganization(debuggerClient, origin, metadata) {
  // The lookup is origin-scoped, so match the leaf against the main document
  // metadata before using its organization.
  let timer;
  try {
    const result = await Promise.race([
      debuggerClient.sendCommand('Network.getCertificate', {origin}),
      new Promise(resolve => { timer = setTimeout(resolve, 500); }),
    ]);
    const leaf = result?.tableNames?.[0];
    if (!leaf) return undefined;
    const certificate = new X509Certificate(Buffer.from(leaf, 'base64'));
    const {issuer, subject} = certificate.toLegacyObject();
    if ((issuer.CN ?? '') !== metadata.issuer || (subject.CN ?? '') !== metadata.subject ||
        Date.parse(certificate.validFrom) / 1000 !== metadata.validFrom ||
        Date.parse(certificate.validTo) / 1000 !== metadata.validTo) return undefined;
    const organization = Array.isArray(issuer.O) ? issuer.O[0] : issuer.O;
    return organization?.trim() || undefined;
  } catch {
    // Chromium may no longer have the certificate or the debugger may detach.
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}

// Keep only the main document's transport metadata. Never retain request
// headers, bodies, cookies, certificate chains or browsing history here.
class BrowserSiteInfo {
  constructor({getSlot, snapshot, permissions, siteData}) {
    Object.assign(this, {getSlot, snapshot, permissions, siteData});
    this.connections = new WeakMap();
  }
  bind(slot) {
    const contents = slot.webContents;
    const lifetime=browserContentsLifetime(contents);
    lifetime.on(contents.debugger,'message', (_event, method, params, sessionID) => {
      if (sessionID || slot.disposed || slot.webContents !== contents || method !== 'Network.responseReceived' ||
          params.type !== 'Document' || params.frameId !== slot.mainFrameID) return;
      const response = params.response;
      const details = response.securityDetails;
      this.connections.set(contents, {
        loaderID: params.loaderId, origin: webOrigin(response.url), securityState: response.securityState,
        certificate: details ? {protocol: details.protocol, issuer: details.issuer, subject: details.subjectName,
          validFrom: details.validFrom, validTo: details.validTo} : undefined,
      });
    });
    const clear=()=>this.connections.delete(contents);
    lifetime.on(contents.debugger,'detach', clear);
    lifetime.on(contents,'render-process-gone', clear);
    lifetime.add(clear);
  }
  read(request) {
    if (!request || typeof request.sessionID !== 'string' || !request.sessionID.trim() ||
        typeof request.tabID !== 'string' || !request.tabID.trim()) throw new Error('Invalid website information request');
    const slot = this.getSlot(request);
    if (!slot || slot.disposed || !slot.webContents || slot.webContents.isDestroyed()) throw new Error('Website page is closed');
    const page = this.snapshot(slot), origin = webOrigin(page.url);
    const pageID = `${slot.webContents.id}:${slot.runtime?.generation}:${slot.navigationGeneration}:${slot.mainFrameLoaderID}`;
    const record = this.connections.get(slot.webContents);
    const current = record && record.loaderID === slot.mainFrameLoaderID && record.origin === origin;
    let connection = 'internal';
    if (page.loading) connection = 'loading';
    else if (page.loadError) connection = 'error';
    else if (page.url.startsWith('https:')) connection = current && ['insecure','insecure-broken'].includes(record.securityState) ? 'warning' : 'https';
    else if (page.url.startsWith('http:')) connection = 'http';
    else if (page.url.startsWith('file:')) connection = 'file';
    const permissions = origin ? this.permissions.list().filter(item => item.sessionID === slot.sessionID &&
      item.tabID === slot.tabID && item.windowID === (slot.windowID || '') && item.topOrigin === origin) : [];
    return {sessionID: slot.sessionID, tabID: slot.tabID, pageID, origin, connection,
      errorCode: page.loadError?.code, certificate: connection === 'https' && current ? record.certificate : undefined,
      permissions, canClear: Boolean(origin && !page.loading)};
  }
  async readForDisplay(request) {
    const info = this.read(request);
    if (!info.certificate) return info;
    const contents = this.getSlot(request).webContents;
    const issuerOrganization = await readIssuerOrganization(contents.debugger, info.origin, info.certificate);
    const current = this.read(request);
    if (!issuerOrganization || current.pageID !== info.pageID || current.origin !== info.origin ||
        current.certificate !== info.certificate) return current;
    return {...current, certificate: {...current.certificate, issuerOrganization}};
  }
  assertCurrent(request) {
    const info = this.read(request);
    if (!info.canClear || typeof request.pageID !== 'string' || request.pageID !== info.pageID || request.origin !== info.origin) {
      throw new Error('Website changed; reopen website information');
    }
    return info;
  }
  clear(request) {
    const info = this.assertCurrent(request);
    return this.siteData.clear(info.origin, {beforeClear: () => this.assertCurrent(request)});
  }
  revoke(request) {
    const info = this.assertCurrent(request);
    if (!info.permissions.some(item => item.id === request.permissionID)) throw new Error('Website permission expired or belongs to another page');
    return this.permissions.revoke(request.permissionID);
  }
}

function registerBrowserSiteInfoIPC(ipc, {siteInfo, authorize}) {
  for (const [action, method] of [['get','readForDisplay'],['clear','clear'],['revoke','revoke']]) {
    ipc.handle(`pudding:browser:site-info:${action}`, (event, request) => {authorize(event); return siteInfo[method](request);});
  }
}
module.exports = {BrowserSiteInfo, registerBrowserSiteInfoIPC};
