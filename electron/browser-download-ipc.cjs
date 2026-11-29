function registerBrowserDownloadIPC(ipc, {downloads, authorize}) {
  const request=(event,input,withID=false)=>{
    authorize(event);
    if(!input || typeof input.sessionID!=='string' || !input.sessionID.trim() ||
       (withID && (typeof input.downloadID!=='string' || !input.downloadID))) throw new Error('invalid download request');
    return {sessionID:input.sessionID,downloadID:input.downloadID};
  };
  ipc.handle('pudding:browser:downloads:list',(event,input)=>downloads.listForUI(request(event,input).sessionID));
  ipc.handle('pudding:browser:downloads:cancel',(event,input)=>downloads.operate({...request(event,input,true),action:'cancel'}));
  ipc.handle('pudding:browser:downloads:reveal',(event,input)=>{const {sessionID,downloadID}=request(event,input,true);return downloads.reveal(sessionID,downloadID);});
}
module.exports={registerBrowserDownloadIPC};
