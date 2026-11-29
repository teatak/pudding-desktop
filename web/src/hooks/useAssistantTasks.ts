import { useEffect, useRef } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { request } from "@/api/client";
import { assistantTasksResponse } from "@/contracts/api";
import { queryKeys } from "@/api/queryKeys";
import { hasAPIAuthentication } from "@/state/apiTransport";

export function useAssistantTasks(token: string, sessionID: string, enabled = true) {
  const client = useQueryClient();
  const query = useQuery({
    queryKey: queryKeys.assistantTasks(sessionID),
    queryFn: () => request(token, `/sessions/${encodeURIComponent(sessionID)}/assistant-tasks`, assistantTasksResponse),
    enabled: enabled && Boolean(sessionID && hasAPIAuthentication(token)),
    refetchInterval: query => query.state.data?.tasks.some(task => task.status === "queued" || task.status === "running") ? 3000 : false,
  });
  const previousRef = useRef<{ sessionID: string; signature: string } | null>(null);
  useEffect(() => {
    const tasks = query.data?.tasks;
    if (!tasks) return;
    const signature = tasks.map(task => `${task.taskID}:${task.sessionID}:${task.status}:${task.turnID}`).join("|");
    const previous = previousRef.current;
    previousRef.current = { sessionID, signature };
    // 仅在同一会话内任务快照真实变化时失效会话摘要，避免进入助手会话时重复刷新左侧列表。
    if (!previous || previous.sessionID !== sessionID || previous.signature === signature || tasks.length === 0) return;
    // A worker may settle while the assistant is still speaking. Refresh the
    // sidebar's canonical source marker without waiting for its next reply.
    void client.invalidateQueries({ queryKey: queryKeys.sessions() });
    for (const task of tasks) void client.invalidateQueries({ queryKey: queryKeys.session(task.sessionID), exact: true });
  }, [client, query.data, sessionID]);
  return query;
}
