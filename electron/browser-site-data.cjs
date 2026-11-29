function websiteOrigin(input) {
  if (typeof input !== 'string' || !input.trim()) throw new Error('A website URL is required');
  const url = new URL(input);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('An HTTP(S) website URL without credentials is required');
  return url.origin;
}

function cookieMatchesHost(cookie, hostname) {
  const domain = cookie.domain.replace(/^\./, '').toLowerCase();
  return hostname === domain || (!cookie.hostOnly && hostname.endsWith('.' + domain));
}

function targetOrigins(target) {
  const urls = [target.committedURL, target.displayURL];
  const contents = target.webContents;
  if (contents && !contents.isDestroyed()) {
    urls.push(contents.getURL());
    for (const frame of contents.mainFrame.framesInSubtree) {
      if (!frame.detached) urls.push(frame.origin);
    }
  }
  const origins = new Set();
  for (const value of urls) {
    // Non-web/opaque frames have no website storage to manage.
    if (typeof value !== 'string' || !/^https?:\/\//i.test(value)) continue;
    origins.add(new URL(value).origin);
  }
  return [...origins];
}

class BrowserSiteData {
  constructor({getSession, getTargets, closeTarget}) {
    Object.assign(this, {getSession, getTargets, closeTarget});
    this.clearing = false;
  }

  list() {
    return [...new Set(this.getTargets().filter(target => !target.disposed).flatMap(targetOrigins))].sort();
  }

  async clear(input, {beforeClear} = {}) {
    const origin = websiteOrigin(input), hostname = new URL(origin).hostname;
    if (this.clearing) throw new Error('Website data is already being cleared');
    this.clearing = true;
    try {
      const session = this.getSession();
      const cookies = (await session.cookies.get({})).filter(cookie => cookieMatchesHost(cookie, hostname));
      beforeClear?.();
      const sharedDomains = cookies.filter(cookie => !cookie.hostOnly).map(cookie => cookie.domain.replace(/^\./, ''));
      const affected = target => targetOrigins(target).some(value => {
        const host = new URL(value).hostname;
        return host === hostname || sharedDomains.some(domain => host === domain || host.endsWith('.' + domain));
      });
      // Destroy the browsing contexts, including iframe owners, to drop sessionStorage
      // and prevent live documents from immediately restoring cleared credentials.
      // The settings confirmation explicitly authorizes closing unsaved pages.
      for (const target of this.getTargets()) {
        if (!target.disposed && affected(target)) this.closeTarget(target);
      }
      await session.clearData({
        origins: [origin], originMatchingMode: 'origin-in-all-contexts',
        dataTypes: ['backgroundFetch', 'cache', 'fileSystems', 'indexedDB', 'localStorage', 'serviceWorkers', 'webSQL'],
      });
      // clearData(cookies) widens to the registrable domain. Remove only cookies
      // applicable to this hostname, including all paths, HttpOnly and partitioned
      // cookies. The URL filter preserves sibling host-only cookies.
      for (const cookie of (await session.cookies.get({})).filter(cookie => cookieMatchesHost(cookie, hostname))) {
        const url = new URL(origin);
        url.protocol = cookie.secure ? 'https:' : 'http:';
        url.pathname = cookie.path;
        await session.cookies.remove(url.href, cookie.name);
      }
      await session.cookies.flushStore();
      if ((await session.cookies.get({})).some(cookie => cookieMatchesHost(cookie, hostname))) throw new Error('Website cookies were recreated; close related pages and retry');
      if (this.getTargets().some(target => !target.disposed && affected(target))) throw new Error('A related page reopened during cleanup; retry');
      return {origin};
    } finally {
      this.clearing = false;
    }
  }
}

function registerBrowserSiteDataIPC(ipc, {siteData, authorize}) {
  ipc.handle('pudding:browser:site-data:list', event => { authorize(event); return siteData.list(); });
  ipc.handle('pudding:browser:site-data:clear', (event, origin) => { authorize(event); return siteData.clear(origin); });
}

module.exports = {BrowserSiteData, registerBrowserSiteDataIPC, websiteOrigin, cookieMatchesHost};
