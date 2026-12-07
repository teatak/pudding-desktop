import { APIError } from "@/api/client";

export function projectBrowserError(error: unknown, t: (key: string) => string) {
  if (error instanceof APIError) {
    if (error.code === "workspace_busy") return t("project.workspaceBusy");
    if (error.code === "project_path_not_found" || error.code === "project_file_not_found") {
      return t("project.browserFileUnavailable");
    }
    if (error.code === "path_not_authorized" || error.code === "invalid_project_root") return t("project.browserFileAccessDenied");
    if (error.code === "session_has_no_project") {
      return t("project.browserNoProject");
    }
    if (error.code === "project_file_not_text" || error.code === "project_file_not_regular" || error.code === "project_resource_not_previewable") {
      return t("project.browserUnsupportedFile");
    }
    if (error.code === "project_file_too_large") {
      return t("project.browserFileTooLarge");
    }
    if (error.code === "project_entry_exists") {
      return t("project.browserEntryExists");
    }
    if (error.code === "project_entry_invalid_name") {
      return t("project.browserInvalidName");
    }
    if (error.code === "project_file_revision_conflict") {
      return t("project.browserExternalChange");
    }
    if ([
      "git_commit_failed",
      "git_commit_message_required",
      "git_conflicts",
      "git_discard_failed",
      "git_init_failed",
      "git_no_staged_changes",
      "git_no_upstream",
      "git_publish_failed",
      "git_remote_unavailable",
      "git_stage_failed",
      "git_sync_failed",
      "git_unstage_failed",
      "git_branch_create_failed",
      "git_branch_delete_failed",
      "git_branch_list_failed",
      "git_branch_rename_failed",
      "git_branch_switch_failed",
      "git_invalid_branch",
    ].includes(error.code)) {
      return t("project.gitOperationFailed");
    }
    if (error.code.startsWith("git_") || error.code === "not_git_repository" || error.code === "repository_outside_project") {
      return t("project.gitLoadFailed");
    }
  }
  return t("project.browserLoadFailed");
}

export function projectGitReadError(error: unknown, t: (key: string) => string) {
  if (error instanceof APIError && error.code === "session_has_no_project") {
    return t("project.browserNoProject");
  }
  return t("project.gitLoadFailed");
}

const gitOperationErrorKeys: Record<string, string> = {
  git_no_upstream: "project.gitNoUpstreamError",
  git_conflicts: "project.gitConflictsError",
  git_remote_unavailable: "project.gitRemoteUnavailable",
  timed_out: "project.gitTimedOut",
  cancelled: "project.gitCancelled",
  git_unavailable: "project.gitExecutableUnavailable",
  git_fetch_failed: "project.gitRemoteCheckFailed",
  git_pull_failed: "project.gitPullFailed",
  git_push_failed: "project.gitPushFailed",
  git_publish_failed: "project.gitPublishFailed",
  git_sync_failed: "project.gitSyncFailed",
  git_commit_failed: "project.gitCommitFailed",
  git_commit_message_required: "project.gitCommitMessageRequired",
  git_no_staged_changes: "project.gitNoStagedChanges",
};

export function projectGitOperationError(error: unknown, t: (key: string) => string) {
  if (error instanceof APIError && error.code === "workspace_busy") return t("project.workspaceBusy");
  if (error instanceof APIError && ["git_state_conflict", "git_receipt_failed", "git_request_conflict"].includes(error.code)) {
    return t("project.gitReviewRequired");
  }
  if (error instanceof APIError && error.code === "session_has_no_project") {
    return t("project.browserNoProject");
  }
  const key = error instanceof APIError && Object.hasOwn(gitOperationErrorKeys, error.code)
    ? gitOperationErrorKeys[error.code]
    : "project.gitOperationFailed";
  const message = t(key);
  // Core supplies the Git diagnostic with remote credentials removed.
  const detail = error instanceof APIError ? error.detail?.trim() : undefined;
  return detail && detail !== message ? `${message}\n${detail}` : message;
}
