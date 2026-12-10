const {nativeText} = require('./native-i18n.cjs');
const {showBrowserPrompt} = require('./browser-prompt.cjs');

async function showBrowserPermission(contents, data, signal, locale='en') {
  const message = nativeText(locale,'browserPermissionRequest',{
    permissions:data.permissions.map(name=>nativeText(locale,`browserPermission_${name}`)).join(', '),
  });
  const details = [];
  if (data.origin !== data.topOrigin) details.push(nativeText(locale,'browserPermissionEmbedded',{origin:data.topOrigin}));
  details.push(nativeText(locale,'browserPermissionScope'));
  const warning = data.permissions.includes('location') && !process.env.GOOGLE_API_KEY
    ? nativeText(locale,'browserPermissionLocationUnavailable')
    : '';
  const result = await showBrowserPrompt(contents, {
    url:data.origin,
    kind:'permission',
    heading:nativeText(locale,'browserPermissionTitle'),
    origin:data.origin,
    message,
    detail:details.join('\n'),
    warning,
    confirmOnly:true,
    acceptLabel:nativeText(locale,'browserPermissionAllow'),
    cancelLabel:nativeText(locale,'browserPermissionDeny'),
  }, signal, locale);
  return result.accept;
}
module.exports = {showBrowserPermission};
