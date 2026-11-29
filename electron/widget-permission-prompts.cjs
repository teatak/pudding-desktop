const { randomUUID } = require("node:crypto");

// Pending decisions stay in the main process. Only the owning shell can answer.
function createWidgetPermissionPrompts() {
  const pending = new Map();
  const channel = "pudding:widget:permission-prompt";
  function publish(owner) {
    if (!owner.isDestroyed()) owner.send(channel, pending.get(owner)?.queue[0]?.prompt || null);
  }
  function finish(owner, request, decision) {
    const state = pending.get(owner);
    if (!state || !state.queue.includes(request)) return;
    state.queue.splice(state.queue.indexOf(request), 1);
    request.guest.off("destroyed", request.cancel);
    if (!state.queue.length) state.dispose();
    publish(owner);
    request.resolve(decision);
  }
  function prompt({ owner, guest, itemID, title, permission = "clipboard.write" }) {
    if (owner.isDestroyed() || guest.isDestroyed()) return Promise.resolve(null);
    let state = pending.get(owner);
    if (!state) {
      const cancel = () => { for (const request of [...state.queue]) finish(owner, request, null); };
      const navigate = event => { if (event.isMainFrame && !event.isSameDocument) cancel(); };
      state = { queue: [], dispose: () => {
        pending.delete(owner);
        owner.off("destroyed", cancel);
        owner.off("render-process-gone", cancel);
        owner.off("did-start-navigation", navigate);
      } };
      pending.set(owner, state);
      owner.on("destroyed", cancel);
      owner.on("render-process-gone", cancel);
      owner.on("did-start-navigation", navigate);
    }
    return new Promise(resolve => {
      const request = { prompt: { id: randomUUID(), itemID, title, permission }, guest, resolve,
        cancel: () => finish(owner, request, null) };
      state.queue.push(request);
      guest.once("destroyed", request.cancel);
      if (state.queue.length === 1) publish(owner);
    });
  }
  function respond(owner, response) {
    const request = pending.get(owner)?.queue[0];
    if (!request || response?.id !== request.prompt.id || !["granted", "denied"].includes(response.decision)) return false;
    finish(owner, request, response.decision);
    return true;
  }
  function cancel({ guest, itemID, permission }) {
    for (const [owner, state] of pending) for (const request of [...state.queue])
      if ((guest ? request.guest === guest : itemID && request.prompt.itemID === itemID) &&
        (!permission || request.prompt.permission === permission)) finish(owner, request, null);
  }
  return { prompt, respond, publish, cancel };
}

module.exports = { createWidgetPermissionPrompts };
