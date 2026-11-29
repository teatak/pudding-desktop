const { randomUUID } = require("node:crypto");
const { WidgetMCPServer } = require("./widget-mcp-server.cjs");
const { hasSessionBindings } = require("./session-mcp.cjs");

function createWidgetMCPBridge({ ipcMain, assertTrustedSender, home, sessionCommand, nativeConfig, launcherAppIdentity, onStatusChanged }) {
  let renderer;
  const pending = new Map();
  const setRenderer = next => {
    const availabilityChanged = Boolean(renderer) !== Boolean(next);
    if (renderer) {
      renderer.off("destroyed", detach);
      renderer.off("did-start-navigation", navigation);
    }
    for (const { reject } of pending.values()) reject(new Error("Pudding renderer disconnected"));
    renderer = next;
    if (renderer) {
      renderer.once("destroyed", detach);
      renderer.on("did-start-navigation", navigation);
    }
    if (availabilityChanged) server.widgetToolsChanged();
  };
  const detach = () => setRenderer(undefined);
  const navigation = (_event, _url, inPlace, isMainFrame) => { if (isMainFrame && !inPlace) detach(); };
  const server = new WidgetMCPServer({ home, sessionCommand, launcherAppIdentity, onClientsChanged: () => {
    if (renderer && !renderer.isDestroyed()) renderer.send("pudding:widget-mcp:clients-changed");
  }, onStdioChanged: () => onStatusChanged?.(), dispatch: (request, signal) => new Promise((resolve, reject) => {
    signal.throwIfAborted();
    if (!renderer || renderer.isDestroyed()) { reject(new Error("Open Pudding's main window first")); return; }
    const owner = renderer, id = randomUUID();
    const finish = (error, result) => {
      signal.removeEventListener("abort", abort);
      pending.delete(id);
      if (error) reject(error); else resolve(result);
    };
    const abort = () => {
      if (!owner.isDestroyed()) owner.send("pudding:widget-mcp:cancel", id);
      finish(signal.reason);
    };
    pending.set(id, { owner, resolve: result => finish(null, result), reject: error => finish(error) });
    signal.addEventListener("abort", abort, { once: true });
    try { owner.send("pudding:widget-mcp:request", { ...request, id }); }
    catch (error) { finish(error); }
  }) });
  const trusted = event => {
    assertTrustedSender(event);
    if (event.senderFrame !== event.sender.mainFrame) throw new Error("Main frame required");
  };
  ipcMain.handle("pudding:mcp:config", event => { trusted(event); return nativeConfig(); });
  ipcMain.handle("pudding:mcp:status", async event => {
    trusted(event);
    return { connectedCount: server.stdioConnectionCount(), hasBound: await hasSessionBindings(home) };
  });
  ipcMain.handle("pudding:widget-mcp:clients", event => { trusted(event); return server.listClients(); });
  ipcMain.handle("pudding:widget-mcp:remove-client", (event, id) => {
    trusted(event);
    if (typeof id !== "string") throw new Error("Client ID required");
    server.removeClient(id);
  });
  ipcMain.handle("pudding:widget-mcp:subscribe", event => {
    trusted(event);
    setRenderer(event.sender);
  });
  ipcMain.handle("pudding:widget-mcp:unsubscribe", event => { trusted(event); if (renderer === event.sender) detach(); });
  ipcMain.handle("pudding:widget-mcp:respond", (event, response) => {
    trusted(event);
    const request = pending.get(response.id);
    if (!request || request.owner !== event.sender) return;
    if (response.error) request.reject(new Error(response.error)); else request.resolve(response.result);
  });
  return { start: () => server.start(), stop: async () => { detach(); await server.stop(); } };
}
module.exports = { createWidgetMCPBridge };
