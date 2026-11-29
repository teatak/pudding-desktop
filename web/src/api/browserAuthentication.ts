import {desktopBridge} from "@/lib/desktopBridge";

export function resetBrowserAuthentication() {
  const authentication=desktopBridge()?.browserAuthentication;
  if(!authentication) throw new Error("Browser authentication management requires the desktop app");
  return authentication.reset();
}
