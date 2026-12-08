import { desktopBridge } from "@/lib/desktopBridge";
function bridge() {
  const value=desktopBridge()?.browserDownloads;
  if(!value) throw new Error("Browser downloads require the desktop app");
  return value;
}
export const listBrowserDownloads=()=>bridge().list();
export const cancelBrowserDownload=(downloadID:string)=>bridge().cancel({downloadID});
export const revealBrowserDownload=(downloadID:string)=>bridge().reveal({downloadID});
export const removeBrowserDownload=(downloadID:string)=>bridge().remove({downloadID});
export const clearBrowserDownloads=()=>bridge().clear();
