function registerBrowserDownloadIPC(ipc, {downloads, authorize}) {
  const request=(event,input,withID=false)=>{
    authorize(event);
    if(withID && (!input || typeof input.downloadID!=='string' || !input.downloadID.trim())) throw new Error('invalid download request');
    return {downloadID:input?.downloadID};
  };
  ipc.handle('pudding:browser:downloads:list',(event,input)=>{request(event,input);return downloads.listForUI();});
  ipc.handle('pudding:browser:downloads:cancel',(event,input)=>downloads.cancelForUI(request(event,input,true).downloadID));
  ipc.handle('pudding:browser:downloads:reveal',(event,input)=>downloads.reveal(request(event,input,true).downloadID));
  ipc.handle('pudding:browser:downloads:remove',(event,input)=>downloads.remove(request(event,input,true).downloadID));
  ipc.handle('pudding:browser:downloads:clear',(event,input)=>{request(event,input);return downloads.clear();});
}
module.exports={registerBrowserDownloadIPC};
