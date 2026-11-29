const assert = require('node:assert/strict');
const http = require('node:http');

module.exports = async ({host,tab,pageBaseURL,nativeImage,waitUntil}) => {
  const requests = [];
  const icon = nativeImage.createFromBitmap(Buffer.alloc(32*32*4,128),{width:32,height:32}).toPNG();
  const cdn = http.createServer((request,response) => {
    requests.push({url:request.url,referer:request.headers.referer});
    if (request.url === '/icon.png') {
      response.writeHead(200,{'content-type':'image/png'}); response.end(icon);
    } else if (request.url === '/page') {
      response.writeHead(200,{'content-type':'text/html'}); response.end('<!doctype html><title>Other site</title><main>Other site</main>');
    } else {
      response.writeHead(404,{'content-type':'text/html'}); response.end('No icon');
    }
  });
  await new Promise(resolve => cdn.listen(0,'127.0.0.1',resolve));
  const cdnBase = `http://127.0.0.1:${cdn.address().port}`;
  const slot = host.getSlot(tab);
  const current = () => host.listTabs(tab).tabs.find(item => item.tabID === tab.tabID);
  const previous = current().faviconURL;
  try {
    await slot.webContents.executeJavaScript(`document.querySelector('link[rel="icon"]').href=${JSON.stringify(cdnBase+'/icon.png')}`);
    await waitUntil(() => slot.faviconSourceURL === cdnBase+'/icon.png' && current().faviconURL.startsWith('data:image/png;base64,') && current().faviconURL !== previous);
    const resolved = current().faviconURL;
    assert.deepEqual(nativeImage.createFromDataURL(resolved).getSize(),{width:32,height:32});
    assert.equal(current().faviconStale,false);
    assert.ok(requests.some(request => request.url === '/icon.png' && request.referer?.startsWith(pageBaseURL)), 'native CDN fetch includes the page referrer');

    await slot.webContents.executeJavaScript(`document.querySelector('link[rel="icon"]').href=${JSON.stringify(cdnBase+'/missing.ico')}`);
    await waitUntil(() => requests.some(request => request.url === '/missing.ico'));
    await new Promise(resolve => setTimeout(resolve,150));
    assert.equal(current().faviconURL,resolved,'a missing replacement retains the decoded icon');
    await slot.webContents.executeJavaScript(`document.querySelector('link[rel="icon"]').remove()`);
    await new Promise(resolve => setTimeout(resolve,150));
    assert.equal(current().faviconURL,resolved,'removing icon links does not erase the cached site icon');

    await host.ensure({sessionID:tab.sessionID,tabID:tab.tabID,url:cdnBase+'/page'});
    assert.notEqual(current().faviconURL,resolved,'navigation to another origin does not retain the old site icon');
    console.info('[browser-favicon] PASS CDN icon localized with page referrer; failed/empty updates retain it; another site clears it');
  } finally {
    cdn.close();
    cdn.closeAllConnections();
  }
};
