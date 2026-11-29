// The shell/updater outlive a failed Core startup. Startup and shutdown share
// one lane so a late asynchronous start cannot recreate resources after cleanup.
class StartupLifecycle {
  constructor({ start, cleanup, onState = () => {} }) {
    this.startResources = start;
    this.cleanup = cleanup;
    this.onState = onState;
    this.state = "idle";
    this.pending = null;
    this.stopping = null;
    this.controller = null;
    this.cleanupFailed = false;
    this.closed = false;
  }

  setState(state, error) {
    this.state = state;
    this.onState(state, error);
  }

  start() {
    if (this.closed || this.stopping) return Promise.resolve(false);
    if (this.pending) return this.pending;
    const controller = new AbortController();
    this.controller = controller;
    this.setState("starting");
    this.pending = Promise.resolve().then(async () => {
      try {
        if (this.cleanupFailed) await this.clean();
        controller.signal.throwIfAborted();
        await this.startResources(controller.signal);
        controller.signal.throwIfAborted();
        this.setState("ready");
        return true;
      } catch (error) {
        if (controller.signal.aborted) return false;
        try { await this.clean(); }
        catch (cleanupError) { error = new Error(`${error.message}\nCleanup: ${cleanupError.message}`); }
        if (!controller.signal.aborted) this.setState("failed", error);
        return false;
      }
    }).finally(() => { this.pending = null; });
    return this.pending;
  }

  async clean() {
    this.cleanupFailed = true;
    await this.cleanup();
    this.cleanupFailed = false;
  }

  stop({ permanent = false } = {}) {
    this.closed ||= permanent;
    if (this.stopping) return this.stopping;
    this.controller?.abort();
    this.setState("stopping");
    this.stopping = (async () => {
      await this.pending;
      await this.clean();
      this.setState("stopped");
    })();
    return this.stopping;
  }

  // Only an explicitly canceled/failed installer may resume after shutdown.
  async resume() {
    if (this.stopping) await this.stopping.catch(() => {});
    if (this.closed) return false;
    this.stopping = null;
    return this.start();
  }
}

module.exports = { StartupLifecycle };
