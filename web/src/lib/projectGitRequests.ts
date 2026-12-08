import type { QueryClient } from "@tanstack/react-query";
import { APIError, commitProjectGit, createProjectGitBranch, type ProjectGitStatus } from "@/api/client";
import { newClientID } from "./id";

type CommitInput = { message: string; stageAll: boolean; amend?: boolean; expectedRevision: string };
type BranchInput = { name: string; expectedRevision: string };
type Attempt = { clientRequestID: string; input: CommitInput | BranchInput; pending?: Promise<ProjectGitStatus> };
const clients = new WeakMap<QueryClient, Map<string, Attempt>>();
function attempts(client: QueryClient) {
  let map = clients.get(client);
  if (!map) { map = new Map(); clients.set(client, map); }
  return map;
}
const key = (token: string, sessionID: string, rootID: string, kind: string) => JSON.stringify([token, sessionID, rootID, kind]);
export function gitCommitAttempt(client: QueryClient, token: string, sessionID: string, rootID: string) {
  return attempts(client).get(key(token, sessionID, rootID, "commit"))?.input as CommitInput | undefined;
}
export function forgetGitAttempt(client: QueryClient, token: string, sessionID: string, rootID: string, kind: "commit" | "branch") {
  attempts(client).delete(key(token, sessionID, rootID, kind));
}
function run(client: QueryClient, token: string, sessionID: string, rootID: string, kind: "commit" | "branch", input: CommitInput | BranchInput) {
  const map = attempts(client), identity = key(token, sessionID, rootID, kind);
  let attempt = map.get(identity);
  if (attempt && "name" in input && "name" in attempt.input && input.name !== attempt.input.name) {
    map.delete(identity); attempt = undefined;
  }
  if (!attempt) { attempt = { clientRequestID: newClientID(), input: { ...input } }; map.set(identity, attempt); }
  if (!attempt.pending) {
    const current = attempt;
    const body = { clientRequestID: current.clientRequestID, expectedRevision: current.input.expectedRevision };
    const request = "message" in current.input
      ? commitProjectGit(token, sessionID, rootID, current.input.message, current.input.stageAll, body, current.input.amend)
      : createProjectGitBranch(token, sessionID, rootID, current.input.name, body);
    current.pending = request.then(result => {
      if (map.get(identity) === current) map.delete(identity);
      return result;
    }).catch(error => {
      // A reviewed-state conflict requires a fresh user action after refreshing
      // the repository. Network failures retain the exact original request.
      if (error instanceof APIError && error.code === "git_state_conflict" && map.get(identity) === current) map.delete(identity);
      throw error;
    }).finally(() => { current.pending = undefined; });
  }
  return attempt.pending!;
}
export function commitGitOnce(client: QueryClient, token: string, sessionID: string, rootID: string, input: CommitInput) {
  return run(client, token, sessionID, rootID, "commit", input);
}
export function createGitBranchOnce(client: QueryClient, token: string, sessionID: string, rootID: string, input: BranchInput) {
  return run(client, token, sessionID, rootID, "branch", input);
}
