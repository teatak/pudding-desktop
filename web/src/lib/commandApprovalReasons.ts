// Only server-defined reason codes are shown; no environment values or raw
// command output are retained by the local approval counters.
export const commandApprovalReasonKeys = {
  ask_mode: "commandApproval.reason.ask",
  dynamic_command: "commandApproval.reason.dynamic",
  sensitive_command: "commandApproval.reason.sensitive",
  download_and_execute: "commandApproval.reason.download",
  custom_environment: "commandApproval.reason.environment",
  destructive_command: "commandApproval.reason.destructive",
  host_execution: "commandApproval.reason.host",
  outside_project: "commandApproval.reason.outside",
} as const;

export function commandApprovalReasonKey(reason: string) {
  return Object.hasOwn(commandApprovalReasonKeys, reason)
    ? commandApprovalReasonKeys[reason as keyof typeof commandApprovalReasonKeys]
    : null;
}

export function commandApprovalReasonLabels(payload: unknown, t: (key: string) => string, showDiagnostics: boolean): string[] {
  if (!payload || typeof payload !== "object") return [];
  const data = payload as Record<string, unknown>;
  if (data.toolName !== "builtin_command_run") return [];
  const triggers = data.commandApprovalTriggers && typeof data.commandApprovalTriggers === "object"
    ? data.commandApprovalTriggers as Record<string, unknown> : {};
  const reasons = showDiagnostics && Array.isArray(data.approvalReasons) ? data.approvalReasons : [];
  return [...new Set([...Object.keys(triggers), ...reasons])].flatMap((reason) => {
    const key = typeof reason === "string" ? commandApprovalReasonKey(reason) : null;
    if (!key) return [];
    const subjects = triggers[reason];
    const names = Array.isArray(subjects) ? subjects.filter((name): name is string => typeof name === "string" && name.length > 0) : [];
    if (names.length) return [`${t(key)} · ${names.join(", ")}`];
    return reasons.includes(reason) ? [t(key)] : [];
  });
}

export const commandReuseMissReasonKeys = {
  no_matching_grant: "commandApproval.reuse.noGrant",
  unsupported_invocation: "commandApproval.reuse.unsupported",
  arguments_changed: "commandApproval.reuse.arguments",
  environment_changed: "commandApproval.reuse.environment",
  scope_changed: "commandApproval.reuse.scope",
  executable_changed: "commandApproval.reuse.executable",
  directory_changed: "commandApproval.reuse.directory",
  authorization_revoked: "commandApproval.reuse.revoked",
} as const;

export function commandReuseMissReasonKey(reason: string) {
  return Object.hasOwn(commandReuseMissReasonKeys, reason)
    ? commandReuseMissReasonKeys[reason as keyof typeof commandReuseMissReasonKeys] : null;
}

export function commandReuseMissReasonLabel(payload: unknown, t: (key: string) => string): string | null {
  if (!payload || typeof payload !== "object") return null;
  const data = payload as Record<string, unknown>;
  if (data.toolName !== "builtin_command_run" || typeof data.sessionGrantMissReason !== "string") return null;
  const key = commandReuseMissReasonKey(data.sessionGrantMissReason);
  return key ? t(key) : null;
}
