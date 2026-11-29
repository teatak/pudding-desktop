export function fileCopyApprovalFromPayload(payload: unknown) {
  if (!payload || typeof payload !== "object") return null;
  const data = payload as Record<string, unknown>;
  if (data.toolName !== "builtin_file_copy" || !data.fileCopy || typeof data.fileCopy !== "object") return null;
  const copy = data.fileCopy as Record<string, unknown>;
  const from = copy.from as Record<string, unknown> | undefined;
  const to = copy.to as Record<string, unknown> | undefined;
  if (typeof from?.path !== "string" || !from.path || typeof to?.path !== "string" || !to.path) return null;
  return {
    from: from.path,
    to: to.path,
    externalAccess: copy.externalAccess === true,
    externalDestination: to.external === true,
    replacesTarget: copy.replacesTarget === true,
    recursive: copy.recursive === true,
  };
}
