import { desktopBridge, type BrowserSiteAction } from "@/lib/desktopBridge";

function bridge() {
  const info = desktopBridge()?.browserSiteInfo;
  if (!info) throw new Error("Website information requires the desktop app");
  return info;
}
export const getBrowserSiteInfo = (request: {sessionID: string; tabID: string}) => bridge().get(request);
export const clearCurrentBrowserSite = (request: BrowserSiteAction) => bridge().clear(request);
export const revokeCurrentBrowserPermission = (request: BrowserSiteAction & {permissionID: string}) => bridge().revoke(request);
