const { randomUUID } = require("node:crypto");

// Only the owning shell can answer the current request. The opener retains
// file scope validation and revalidates the target after this UI round trip.
function createBrowserFileConfirmation() {
  const pending = new Map();
  const channel = "pudding:browser:file-confirmation";

  function publish(owner) {
    if (owner.isDestroyed() || owner.webContents.isDestroyed()) return;
    owner.webContents.send(channel, pending.get(owner)?.queue[0]?.prompt || null);
  }

  function confirm(owner, filename) {
    if (owner.isDestroyed() || owner.webContents.isDestroyed()) return Promise.resolve(false);
    let state = pending.get(owner);
    if (!state) {
      const contents = owner.webContents;
      const cancel = () => {
        const requests = state.queue.splice(0);
        state.dispose();
        for (const request of requests) request.resolve(false);
      };
      const navigate = (event) => {
        if (event.isMainFrame && !event.isSameDocument) cancel();
      };
      state = { queue: [], dispose: () => {
        pending.delete(owner);
        contents.off("destroyed", cancel);
        contents.off("render-process-gone", cancel);
        contents.off("did-start-navigation", navigate);
      } };
      pending.set(owner, state);
      contents.on("destroyed", cancel);
      contents.on("render-process-gone", cancel);
      contents.on("did-start-navigation", navigate);
    }
    return new Promise(resolve => {
      state.queue.push({ prompt: { id: randomUUID(), filename }, resolve });
      if (state.queue.length === 1) publish(owner);
    });
  }

  function respond(owner, request) {
    const state = pending.get(owner);
    const current = state?.queue[0];
    if (!current || request?.id !== current.prompt.id || typeof request.approved !== "boolean") return false;
    state.queue.shift();
    if (!state.queue.length) state.dispose();
    publish(owner);
    current.resolve(request.approved);
    return true;
  }

  return { confirm, respond, publish };
}

module.exports = { createBrowserFileConfirmation };
