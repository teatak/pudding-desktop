const {nativeText} = require('./native-i18n.cjs');
const {showBrowserPrompt} = require('./browser-prompt.cjs');

async function showBrowserPermission(contents, data, signal, locale='en') {
  const lines = [data.origin, nativeText(locale,'browserPermissionRequest',{
    permissions:data.permissions.map(name=>nativeText(locale,`browserPermission_${name}`)).join(', '),
  })];
  if (data.origin !== data.topOrigin) lines.push(nativeText(locale,'browserPermissionEmbedded',{origin:data.topOrigin}));
  lines.push(nativeText(locale,'browserPermissionScope'));
  if (data.permissions.includes('location') && !process.env.GOOGLE_API_KEY) lines.push(nativeText(locale,'browserPermissionLocationUnavailable'));
  const result = await showBrowserPrompt(contents, {url:data.origin, message:lines.join('\n\n'),confirmOnly:true,
    acceptLabel:nativeText(locale,'browserPermissionAllow'),cancelLabel:nativeText(locale,'browserPermissionDeny'),
  }, signal, locale);
  return result.accept;
}
module.exports = {showBrowserPermission};
