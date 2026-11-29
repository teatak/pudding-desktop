const crypto = require("node:crypto");

const { ComputerUseError } = require("./computer-use-host.cjs");

const computerUsePermissions = Object.freeze(["accessibility", "screenRecording"]);

class ComputerUsePermissionCoordinator {
  constructor(options) {
    this.permissions = options.permissions;
    this.restartHelper = options.restartHelper || (async () => {});
    this.onGuideChange = options.onGuideChange || (() => {});
    this.guide = null;
    this.waiters = new Set();
  }

  currentGuide() {
    return this.guide;
  }

  async run(required, operation, options = {}) {
    const normalized = normalizeRequired(required);
    if (normalized.length === 0) {
      return operation();
    }
    await this.waitUntilGranted(normalized, options.signal);
    try {
      return await operation();
    } catch (error) {
      if (!isPermissionError(error)) {
        throw error;
      }
      const permission = normalizePermission(error.permission);
      if (!permission) {
        throw error;
      }
      await this.waitUntilGranted([permission], options.signal);
      try {
        return await operation();
      } catch (retryError) {
        if (!isPermissionError(retryError) || normalizePermission(retryError.permission) !== permission) {
          throw retryError;
        }
        await this.restartHelper();
        try {
          return await operation();
        } catch (restartError) {
          if (!isPermissionError(restartError) || normalizePermission(restartError.permission) !== permission) {
            throw restartError;
          }
          await this.waitForRestart([permission], options.signal);
          throw restartError;
        }
      }
    }
  }

  async refresh() {
    const state = await this.permissions.refresh({
      afterAuthorization: true,
      restartComputerUse: [...this.waiters].some((waiter) => !waiter.restartRequired),
    });
    this.reconcile(state);
    return state;
  }

  reconcile(state) {
    const ready = [...this.waiters].filter((waiter) => !waiter.restartRequired
      && waiter.required.every((permission) => state[permission] === true));
    for (const waiter of ready) this.removeWaiter(waiter);
    this.updateGuideState(state);
    for (const waiter of ready) waiter.resolve();
  }

  deny(requestID) {
    if (!this.guide || this.guide.requestID !== String(requestID || "")) {
      return false;
    }
    const denied = [...this.waiters];
    for (const waiter of denied) this.removeWaiter(waiter);
    this.updateGuideState();
    for (const waiter of denied) waiter.reject(permissionDenied(waiter.required));
    return true;
  }

  async waitUntilGranted(required, signal) {
    const state = await this.permissions.refresh();
    if (!state.supported) {
      throw new ComputerUseError("Computer Use permissions are unavailable on this platform", {
        code: "computer_unavailable",
        outcome: "not_started",
      });
    }
    const missing = required.filter((permission) => state[permission] !== true);
    if (missing.length === 0) {
      return;
    }
    await this.waitForGuide(required, state, false, signal);
  }

  async waitForRestart(required, signal) {
    const state = await this.permissions.refresh();
    await this.waitForGuide(required, state, true, signal);
  }

  waitForGuide(required, state, restartRequired, signal) {
    if (signal?.aborted) {
      return Promise.reject(cancelled());
    }
    return new Promise((resolve, reject) => {
      const waiter = { required, restartRequired, resolve, reject, signal, abort: null };
      waiter.abort = () => {
        if (!this.removeWaiter(waiter)) return;
        this.updateGuideState();
        reject(cancelled());
      };
      this.waiters.add(waiter);
      signal?.addEventListener("abort", waiter.abort, { once: true });
      this.updateGuideState(state);
    });
  }

  updateGuideState(state) {
    if (this.waiters.size === 0) {
      if (this.guide) {
        this.guide = null;
        this.onGuideChange(null);
      }
      return;
    }
    const waiters = [...this.waiters];
    this.guide = {
      requestID: this.guide?.requestID || crypto.randomUUID(),
      required: normalizeRequired(waiters.flatMap((waiter) => waiter.required)),
      restartRequired: waiters.some((waiter) => waiter.restartRequired),
      permissions: state ? computerUsePermissions.map((permission) => ({
        permission, allowed: state[permission] === true,
      })) : this.guide.permissions,
    };
    this.onGuideChange(this.guide);
  }

  removeWaiter(waiter) {
    if (!this.waiters.delete(waiter)) return false;
    waiter.signal?.removeEventListener("abort", waiter.abort);
    return true;
  }
}

function normalizeRequired(required) {
  return [...new Set((Array.isArray(required) ? required : []).map(normalizePermission).filter(Boolean))];
}

function normalizePermission(permission) {
  const value = String(permission || "").trim();
  if (value === "screen_recording") {
    return "screenRecording";
  }
  return computerUsePermissions.includes(value) ? value : "";
}

function isPermissionError(error) {
  return error?.code === "computer_permission_required" && error?.outcome === "not_started";
}

function permissionDenied(required) {
  const error = new ComputerUseError("Computer Use permission was not granted", {
    code: "computer_permission_denied",
    outcome: "not_started",
  });
  error.permissions = required;
  return error;
}

function cancelled() {
  return new ComputerUseError("Computer Use permission request was cancelled", {
    code: "computer_action_cancelled",
    outcome: "not_started",
  });
}

module.exports = {
  ComputerUsePermissionCoordinator,
  computerUsePermissions,
  normalizePermission,
};
