import { desktopBridge } from "@/lib/desktopBridge";

export async function listBrowserPermissions() {
  const bridge = desktopBridge()?.browserPermissions;
  if (!bridge) throw new Error("Browser permissions require the desktop app");
  return bridge.list();
}
export async function revokeBrowserPermission(id: string) {
  const bridge = desktopBridge()?.browserPermissions;
  if (!bridge) throw new Error("Browser permissions require the desktop app");
  await bridge.revoke(id);
}
