import { desktopBridge } from "@/lib/desktopBridge";

function bridge() {
  const siteData = desktopBridge()?.browserSiteData;
  if (!siteData) throw new Error("Website data management requires the desktop app");
  return siteData;
}
export const listBrowserSites = () => bridge().list();
export const clearBrowserSiteData = (origin: string) => bridge().clear(origin);
