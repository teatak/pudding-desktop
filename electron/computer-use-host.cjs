const { spawn } = require("node:child_process");

const supportedCommands = new Set([
  "permissions",
  "list_apps",
  "app_identity",
  "launcher_app_identity",
  "use_app",
  "quit_app",
  "observe",
  "observe_capture",
  "act",
  "pointer",
  "keyboard",
  "reveal_window",
]);

class ComputerUseError extends Error {
  constructor(message, options = {}) {
    super(message);
    this.name = "ComputerUseError";
    this.code = options.code || "computer_unavailable";
    this.permission = String(options.permission || "").trim();
    this.retryable = Boolean(options.retryable);
    this.outcome = options.outcome || "unknown";
    if (options.pointerProgress) this.pointerProgress = options.pointerProgress;
  }
}

class ComputerUseHost {
  constructor(options = {}) {
    this.binaryPath = String(options.binaryPath || "").trim();
    this.spawnProcess = options.spawnProcess || spawn;
    this.platform = options.platform || process.platform;
    this.defaultTimeoutMs = positiveInteger(options.defaultTimeoutMs, 15_000);
    this.pointerDrainTimeoutMs = positiveInteger(options.pointerDrainTimeoutMs, 1_000);
    this.maximumMessageBytes = positiveInteger(options.maximumMessageBytes, 1024 * 1024);
    this.child = null;
    this.stdoutBuffer = "";
    this.pending = new Map();
    this.nextRequestID = 1;
    this.stopPromise = null;
    this.requestQueue = Promise.resolve();
    this.generation = 0;
  }

  permissions(params = {}, options = {}) {
    return this.request("permissions", params, options);
  }

  listApps(options = {}) {
    return this.request("list_apps", {}, options);
  }

  applicationIdentity(params, options = {}) {
    return this.request("app_identity", params, options);
  }

  launcherAppIdentity(pid) {
    return this.request("launcher_app_identity", { pid });
  }

  useApp(params, options = {}) {
    return this.request("use_app", params, options);
  }

  quitApp(params, options = {}) {
    return this.request("quit_app", params, options);
  }

  observe(params, options = {}) {
    return this.request("observe", params, options);
  }

  observeCapture(params, options = {}) {
    return this.request("observe_capture", params, options);
  }

  act(params, options = {}) {
    return this.request("act", params, options);
  }

  keyboard(params, options = {}) {
    return this.request("keyboard", params, options);
  }

  pointer(params, options = {}) {
    return this.request("pointer", params, options);
  }

  request(command, params = {}, options = {}) {
    if (this.platform !== "darwin") {
      return Promise.reject(new ComputerUseError("Computer Use is only available on macOS", {
        code: "computer_unavailable",
        outcome: "not_started",
      }));
    }
    if (!supportedCommands.has(command)) {
      return Promise.reject(new ComputerUseError(`unsupported Computer Use command: ${command}`, {
        code: "computer_invalid_request",
        outcome: "not_started",
      }));
    }
    if (!params || typeof params !== "object" || Array.isArray(params)) {
      return Promise.reject(new ComputerUseError("Computer Use params must be an object", {
        code: "computer_invalid_request",
        outcome: "not_started",
      }));
    }
    if (this.stopPromise) {
      return Promise.reject(new ComputerUseError("Computer Use is stopping", {
        code: "computer_unavailable",
        outcome: "not_started",
      }));
    }
    if (options.signal?.aborted) {
      return Promise.reject(cancelledError("not_started"));
    }

    const generation = this.generation;
    const operation = this.requestQueue.then(() => {
      if (generation !== this.generation || options.signal?.aborted) {
        throw cancelledError("not_started");
      }
      if (command === "use_app") {
        return this.sendUseApp(params, options, generation);
      }
      return this.sendRequest(command, params, options);
    });
    this.requestQueue = operation.catch(() => {});
    return operation;
  }

  async sendUseApp(params, options, generation) {
    let result;
    let launched;
    let failure;
    try {
      result = await this.sendRequest("use_app", params, {
        ...options,
        onApplicationLaunch: (identity) => {
          if (launched || !validLaunchIdentity(identity, params)) {
            throw new Error("helper returned an invalid newly launched app identity");
          }
          launched = identity;
        },
      });
      if ((launched || result?.newlyLaunched === true)
        && (!launched || !validLaunchIdentity(result, params) || result.pid !== launched.pid)) {
        throw protocolError("Computer Use helper changed the launched app identity");
      }
      if (!options.signal?.aborted) return result;
    } catch (error) {
      failure = error;
    }

    // A dispatched launch must settle before the queue advances: killing the
    // helper on cancellation would lose the PID of an app it already opened.
    // Clean up only a verified new process, using normal quit and its own budget.
    // Only a validated launch event establishes ownership. A malformed final
    // result must never manufacture a process that cleanup is allowed to quit.
    const identity = launched;
    if (generation === this.generation && identity?.newlyLaunched === true) {
      try {
        if (!validLaunchIdentity(identity, params)) {
          throw new Error("helper returned an invalid newly launched app identity");
        }
        const quit = await this.sendRequest("quit_app", {
          bundleID: identity.bundleID, pid: identity.pid,
        }, { timeoutMs: 2_000 });
        if (quit?.bundleID !== identity.bundleID || quit?.pid !== identity.pid || quit?.closed !== true) {
          throw new Error("normal quit did not confirm that the launched app closed");
        }
      } catch (error) {
        console.warn("[computer-use] unfinished launch cleanup failed", {
          bundleID: params.bundleID,
          pid: identity?.pid,
          error: String(error?.message || error),
        });
      }
    }
    throw failure ?? cancelledError("unknown");
  }

  sendRequest(command, params, options) {
    const signal = options.signal;
    const outcome = uncertainOutcome(command);
    if (signal?.aborted) {
      return Promise.reject(cancelledError("not_started"));
    }
    const id = `computer-${this.nextRequestID++}`;
    const line = JSON.stringify({ id, command, params });
    if (Buffer.byteLength(line, "utf8") > this.maximumMessageBytes) {
      return Promise.reject(new ComputerUseError("Computer Use request is too large", {
        code: "computer_invalid_request",
        outcome: "not_started",
      }));
    }
    let child;
    try {
      child = this.ensureProcess();
    } catch (error) {
      return Promise.reject(asComputerUseError(error, "computer_unavailable", "not_started"));
    }
    const timeoutMs = positiveInteger(options.timeoutMs, this.defaultTimeoutMs);

    return new Promise((resolve, reject) => {
      const pending = {
        resolve,
        reject,
        command,
        timer: null,
        drainTimer: null,
        abortError: null,
        signal,
        abortListener: null,
        outcome,
        onApplicationLaunch: options.onApplicationLaunch,
      };
      pending.timer = setTimeout(() => {
        const error = new ComputerUseError("Computer Use request timed out", {
          code: "computer_action_timeout",
          outcome,
        });
        if (command === "pointer") {
          this.drainPointerRequest(id, error);
        } else {
          this.abortRequest(id, error);
        }
      }, timeoutMs);
      // use_app keeps its original timeout but settles after cancellation so
      // sendUseApp can reclaim any newly launched process in this queue slot.
      if (signal && command !== "use_app") {
        pending.abortListener = () => {
          const error = cancelledError(outcome);
          if (command === "pointer") {
            this.drainPointerRequest(id, error);
          } else {
            this.abortRequest(id, error);
          }
        };
        signal.addEventListener("abort", pending.abortListener, { once: true });
      }
      this.pending.set(id, pending);
      try {
        child.stdin.write(`${line}\n`, (error) => {
          if (error && this.pending.has(id)) {
            this.failProcess(child, asComputerUseError(error, "computer_helper_crashed", "unknown"));
          }
        });
      } catch (error) {
        this.failProcess(child, asComputerUseError(error, "computer_helper_crashed", "unknown"));
      }
    });
  }

  restart() {
    if (this.stopPromise) {
      return Promise.reject(cancelledError("not_started"));
    }
    const generation = this.generation;
    const operation = this.requestQueue.then(() => {
      if (generation !== this.generation) {
        throw cancelledError("not_started");
      }
      // Unlike shutdown, a permission-cache refresh preserves the queue and
      // waits until the active request (including launch cleanup) has settled.
      return this.stopProcess();
    });
    this.requestQueue = operation.catch(() => {});
    return operation;
  }

  stop() {
    if (this.stopPromise) {
      return this.stopPromise;
    }
    this.generation += 1;
    const attempt = this.stopProcess();
    this.stopPromise = attempt;
    const clear = () => {
      if (this.stopPromise === attempt) {
        this.stopPromise = null;
      }
    };
    void attempt.then(clear, clear);
    return attempt;
  }

  ensureProcess() {
    if (this.child) {
      return this.child;
    }
    if (!this.binaryPath) {
      throw new Error("Computer Use helper binary is not configured");
    }
    const child = this.spawnProcess(this.binaryPath, ["serve"], {
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    });
    this.child = child;
    this.stdoutBuffer = "";
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk) => this.handleStdout(child, chunk));
    child.stderr.on("data", () => {});
    child.once("error", (error) => {
      this.failProcess(child, asComputerUseError(error, "computer_helper_crashed", "unknown"));
    });
    child.once("exit", (code, signal) => {
      this.failProcess(
        child,
        new ComputerUseError(`Computer Use helper exited code=${code} signal=${signal}`, {
          code: "computer_helper_crashed",
          outcome: "unknown",
        }),
      );
    });
    child.stdin.on("error", () => {});
    return child;
  }

  handleStdout(child, chunk) {
    if (this.child !== child) {
      return;
    }
    this.stdoutBuffer += chunk;
    while (true) {
      const newline = this.stdoutBuffer.indexOf("\n");
      if (newline < 0) {
        if (Buffer.byteLength(this.stdoutBuffer, "utf8") > this.maximumMessageBytes) {
          this.failProcess(child, oversizedResponseError());
        }
        return;
      }
      const line = this.stdoutBuffer.slice(0, newline).replace(/\r$/, "");
      this.stdoutBuffer = this.stdoutBuffer.slice(newline + 1);
      if (Buffer.byteLength(line, "utf8") > this.maximumMessageBytes) {
        this.failProcess(child, oversizedResponseError());
        return;
      }
      if (!line) {
        this.failProcess(child, protocolError("Computer Use helper returned an empty response"));
        return;
      }
      if (!this.handleResponseLine(child, line)) {
        return;
      }
    }
  }

  handleResponseLine(child, line) {
    let response;
    try {
      response = JSON.parse(line);
    } catch {
      this.failProcess(child, protocolError("Computer Use helper returned invalid JSON"));
      return false;
    }
    const id = typeof response?.id === "string" ? response.id : "";
    const pending = this.pending.get(id);
    if (pending?.command === "use_app" && response.event === "app_launched" && response.ok === undefined) {
      try {
        pending.onApplicationLaunch(response.result);
        return true;
      } catch (error) {
        this.failProcess(child, protocolError(error.message));
        return false;
      }
    }
    if (!pending || typeof response.ok !== "boolean") {
      this.failProcess(child, protocolError("Computer Use helper returned an unmatched response"));
      return false;
    }
    this.pending.delete(id);
    cleanupPending(pending);
    if (pending.abortError) {
      pending.reject(pending.abortError);
      return true;
    }
    if (response.ok) {
      pending.resolve(response.result);
      return true;
    }
    const detail = response.error || {};
    pending.reject(new ComputerUseError(String(detail.message || "Computer Use request failed"), {
      code: String(detail.code || "computer_unavailable"),
      permission: String(detail.permission || ""),
      retryable: Boolean(detail.retryable),
      outcome: validOutcome(detail.outcome),
      pointerProgress: detail.pointerProgress,
    }));
    return true;
  }

  drainPointerRequest(id, error) {
    const pending = this.pending.get(id);
    if (!pending || pending.abortError) {
      return;
    }
    pending.abortError = error;
    clearTimeout(pending.timer);
    pending.timer = null;
    if (pending.signal && pending.abortListener) {
      pending.signal.removeEventListener("abort", pending.abortListener);
      pending.abortListener = null;
    }
    pending.drainTimer = setTimeout(() => {
      this.abortRequest(id, error);
    }, this.pointerDrainTimeoutMs);
  }

  abortRequest(id, error) {
    if (!this.pending.has(id)) {
      return;
    }
    const child = this.child;
    this.child = null;
    this.stdoutBuffer = "";
    for (const [pendingID, pending] of this.pending) {
      cleanupPending(pending);
      pending.reject(
        pendingID === id
          ? error
          : new ComputerUseError("Computer Use helper was stopped with another request", {
              code: "computer_helper_crashed",
              outcome: pending.outcome,
            }),
      );
    }
    this.pending.clear();
    terminateChild(child);
  }

  failProcess(child, error) {
    if (this.child !== child) {
      return;
    }
    this.child = null;
    this.stdoutBuffer = "";
    for (const pending of this.pending.values()) {
      cleanupPending(pending);
      pending.reject(withOutcome(error, pending.outcome));
    }
    this.pending.clear();
    terminateChild(child);
  }

  async stopProcess() {
    const child = this.child;
    this.child = null;
    this.stdoutBuffer = "";
    for (const pending of this.pending.values()) {
      cleanupPending(pending);
      pending.reject(cancelledError(pending.outcome));
    }
    this.pending.clear();
    if (!child || child.exitCode !== null) {
      return;
    }
    await new Promise((resolve) => {
      let timer = null;
      let settled = false;
      const finish = () => {
        if (settled) {
          return;
        }
        settled = true;
        clearTimeout(timer);
        resolve();
      };
      child.once("exit", finish);
      child.once("error", finish);
      child.stdin.end();
      timer = setTimeout(() => {
        terminateChild(child);
        finish();
      }, 2_000);
    });
  }
}

function validLaunchIdentity(identity, params) {
  return identity?.newlyLaunched === true && identity.bundleID === params.bundleID && params.pid == null
    && Number.isSafeInteger(identity.pid) && identity.pid > 0 && identity.pid <= 0x7fffffff;
}

function cleanupPending(pending) {
  clearTimeout(pending.timer);
  clearTimeout(pending.drainTimer);
  if (pending.signal && pending.abortListener) {
    pending.signal.removeEventListener("abort", pending.abortListener);
  }
}

function terminateChild(child) {
  if (child && child.exitCode === null && child.signalCode === null) {
    child.kill("SIGTERM");
  }
}

function cancelledError(outcome) {
  return new ComputerUseError("Computer Use request was cancelled", {
    code: "computer_action_cancelled",
    outcome,
  });
}

function uncertainOutcome(command) {
  return command === "use_app" || command === "quit_app" || command === "act" || command === "pointer" || command === "keyboard" || command === "reveal_window"
    ? "unknown"
    : "not_started";
}

function withOutcome(error, outcome) {
  if (!(error instanceof ComputerUseError) || error.outcome !== "unknown" || outcome === "unknown") {
    return error;
  }
  return new ComputerUseError(error.message, {
    code: error.code,
    permission: error.permission,
    retryable: error.retryable,
    outcome,
  });
}

function protocolError(message) {
  return new ComputerUseError(message, {
    code: "computer_helper_crashed",
    outcome: "unknown",
  });
}

function oversizedResponseError() {
  return new ComputerUseError("Computer Use helper response is too large", {
    code: "computer_helper_crashed",
    outcome: "unknown",
  });
}

function asComputerUseError(error, code, outcome) {
  if (error instanceof ComputerUseError) {
    return error;
  }
  return new ComputerUseError(String(error?.message || error || "Computer Use unavailable"), {
    code,
    outcome,
  });
}

function validOutcome(value) {
  return value === "not_started" || value === "completed" || value === "unknown"
    ? value
    : "unknown";
}

function positiveInteger(value, fallback) {
  return Number.isSafeInteger(value) && value > 0 ? value : fallback;
}

module.exports = { ComputerUseError, ComputerUseHost };
