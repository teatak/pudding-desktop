import type { QueryClient } from "@tanstack/react-query";
import { createProject, mergeProjects, type Project } from "@/api/client";
import { newClientID } from "./id";

type CreateInput = { name?: string; rootDirs: string[] };
export type MergeInput = {
  targetProjectID: string; sourceProjectID: string; name: string; rootDirs: string[];
  expectedTargetUpdatedAt: string; expectedSourceUpdatedAt: string;
};
type Attempt = { requestID: string; pending?: Promise<Project> };
const clients = new WeakMap<QueryClient, Map<string, Attempt>>();
function attempts(client: QueryClient) {
  let map = clients.get(client);
  if (!map) { map = new Map(); clients.set(client, map); }
  return map;
}
const createKey = (token: string, input: CreateInput) => JSON.stringify([token, "create", input.name?.trim() || "", input.rootDirs]);
export const hasProjectCreationAttempt = (client: QueryClient, token: string, input: CreateInput) => attempts(client).has(createKey(token, input));
export const forgetProjectCreationAttempt = (client: QueryClient, token: string, input: CreateInput) => attempts(client).delete(createKey(token, input));
function run(client: QueryClient, key: string, request: (id: string) => Promise<Project>) {
  const map = attempts(client);
  let attempt = map.get(key);
  if (!attempt) { attempt = { requestID: newClientID() }; map.set(key, attempt); }
  if (!attempt.pending) {
    const current = attempt;
    current.pending = request(current.requestID).then(result => {
      if (map.get(key) === current) map.delete(key);
      return result;
    }).finally(() => { current.pending = undefined; });
  }
  return attempt.pending!;
}
export function createProjectOnce(client: QueryClient, token: string, input: CreateInput) {
  return run(client, createKey(token, input), clientRequestID => createProject(token, { ...input, clientRequestID }));
}
export function mergeProjectsOnce(client: QueryClient, token: string, input: MergeInput) {
  const { targetProjectID, ...body } = input;
  return run(client, JSON.stringify([token, "merge", input]), clientRequestID => mergeProjects(token, targetProjectID, { ...body, clientRequestID }));
}
