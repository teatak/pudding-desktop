const {showBrowserPrompt}=require('./browser-prompt.cjs');
const {nativeText}=require('./native-i18n.cjs');

function showBrowserRecovery(contents,{url,code},signal,locale='en') {
  return showBrowserPrompt(contents,{
    url,confirmOnly:true,
    message:nativeText(locale,code==='browser_renderer_unresponsive'?'browserRecoveryUnresponsive':'browserRecoveryCrashed')+'\n\n'+nativeText(locale,'browserRecoveryWarning'),
    acceptLabel:nativeText(locale,'browserRecoveryReload'),cancelLabel:nativeText(locale,'browserRecoveryClose'),
  },signal,locale);
}
module.exports={showBrowserRecovery};
