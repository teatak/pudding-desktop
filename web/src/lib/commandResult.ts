type CommandResult = Record<string, unknown> | null;
type Translator = (key: string) => string;

export function commandExitCode(output: CommandResult | undefined) {
  const code = output?.exitCode ?? output?.exit_code;
  return typeof code === "number" && Number.isInteger(code) && code >= 0 ? code : undefined;
}

export function commandExitLabel(code: number | undefined, t: Translator) {
  if (code == null) return "";
  return code === 0 ? t("transcript.codeSucceeded") : t("transcript.codeExitCode").replace("{code}", String(code));
}

// Some agents mark the tool as failed for any non-zero process exit. Only
// neutralize the exit itself, never an explicit execution or permission error.
export function hasNormalCommandExit(output: CommandResult) {
  return output != null && commandExitCode(output) != null &&
    !output.running && !output.timedOut && !output.timed_out && !output.cancelled && !output.signal && !output.sandboxDenied &&
    ["", "exited", "non_zero_exit"].includes(readString(output, "reason")) &&
    ["", "exited", "non_zero_exit", "completed", "failed"].includes(readString(output, "status"));
}

// Tool completion is separate from process success. All command surfaces use
// these facts and priorities, including explicit stops before their kill signal.
export function commandResultLabel(output: CommandResult, t: Translator): string {
  if (output?.ok === false && output.status === "denied") return t("transcript.approvalDenied");
  if (output?.running === true || output?.status === "running") return t("transcript.codeProcessStatus.running");
  if (output?.timedOut === true || output?.reason === "timed_out") return t("transcript.codeTimedOut");
  if (output?.cancelled === true || output?.reason === "cancelled" || output?.reason === "turn_finished") return t("transcript.codeCancelled");
  if (output?.reason === "start_failed" || hasProcessCleanupFailure(output)) return t("transcript.toolFailed");
  const signal = readString(output, "signal");
  if (signal) return t("transcript.codeSignalExit").replace("{signal}", signal);
  if (output?.sandboxDenied === true) return t("transcript.codeSandboxDenied");
  const exitCode = typeof output?.exitCode === "number" && Number.isFinite(output.exitCode) ? output.exitCode : undefined;
  if (exitCode != null && exitCode < 0) return t("transcript.codeAbnormalExit");
  if (exitCode === 0 && hasPipelineVerificationWarning(output)) return t("transcript.codeVerificationUnconfirmed");
  const kind = readString(output, "verificationKind");
  const status = readString(output, "verificationStatus");
  if (kind && status) {
    const effectiveStatus = exitCode != null && exitCode !== 0 ? "failed" : status;
    const statusKey = effectiveStatus === "timed_out" ? "timedOut" : effectiveStatus;
    return t(`transcript.codeVerificationStatus.${statusKey}`).replace("{kind}", t(`transcript.codeVerificationKind.${kind}`));
  }
  if (exitCode != null) return commandExitLabel(exitCode, t);
  if (output?.ok === false) return t("transcript.toolFailed");
  return output ? t("transcript.codeProcessStatus.exited") : t("transcript.codeRunning");
}

export function isBackgroundProcessStopped(output: CommandResult) {
  return ["stopped", "session_closed", "daemon_closed"].includes(readString(output, "status") || readString(output, "reason"));
}

export function hasProcessCleanupFailure(output: CommandResult) {
  return output?.reason === "process_cleanup_failed" || output?.status === "process_cleanup_failed";
}

export function backgroundProcessResultLabel(output: CommandResult, t: Translator) {
  if (output?.running === true || output?.status === "running") return t("transcript.codeProcessStatus.running");
  if (isBackgroundProcessStopped(output)) return t(`transcript.codeProcessStatus.${readString(output, "status") || readString(output, "reason")}`);
  return commandResultLabel(output, t);
}

export function hasPipelineVerificationWarning(output: CommandResult) {
  const warning = output?.verificationWarning;
  return warning != null && typeof warning === "object" && "code" in warning && warning.code === "pipeline_exit_status";
}

export function hasIncompleteTestVerification(output: CommandResult) {
  return output?.exitCode === 0 && !output?.timedOut && !output?.cancelled && !output?.running && !output?.signal
    && output?.verificationKind === "test"
    && ["no_tests", "all_skipped", "collected", "completed"].includes(readString(output, "verificationStatus"));
}

function readString(output: CommandResult, key: string) {
  return typeof output?.[key] === "string" ? output[key] : "";
}
