// Only Core can initiate a still capture, over the authenticated loopback
// bridge. One private reply port per shot, never an IPC API for web pages.
function capturePhoto(window, signal) {
  if (!window || signal.aborted) return Promise.resolve({ error: "camera_unavailable" });
  const { MessageChannelMain } = require("electron");
  const { port1, port2 } = new MessageChannelMain();
  return new Promise(resolve => {
    const finish = result => {
      clearTimeout(timer);
      signal.removeEventListener("abort", cancel);
      port1.removeAllListeners();
      port1.close();
      resolve(result);
    };
    const cancel = () => {
      port1.postMessage("cancel");
      finish({ error: "camera_timeout" });
    };
    const timer = setTimeout(cancel, 15000);
    signal.addEventListener("abort", cancel, { once: true });
    port1.once("message", ({ data }) => finish(data));
    port1.once("close", () => finish({ error: "camera_unavailable" }));
    port1.start();
    window.webContents.postMessage("pudding:desktop:camera", null, [port2]);
  });
}

module.exports = { capturePhoto };
