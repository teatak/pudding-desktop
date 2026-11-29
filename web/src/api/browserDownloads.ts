import { desktopBridge } from "@/lib/desktopBridge";
function bridge() {
  const value=desktopBridge()?.browserDownloads;
  if(!value) throw new Error("Browser downloads require the desktop app");
  return value;
}
export const listBrowserDownloads=(sessionID:string)=>bridge().list({sessionID});
export const cancelBrowserDownload=(sessionID:string,downloadID:string)=>bridge().cancel({sessionID,downloadID});
export const revealBrowserDownload=(sessionID:string,downloadID:string)=>bridge().reveal({sessionID,downloadID});
