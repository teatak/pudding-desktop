import { newClientID } from "@/lib/id";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRef } from "react";

import { APIError, deleteScheduledTask, runScheduledTask, updateScheduledTask, type ScheduledTaskView } from "@/api/client";
import { useI18n } from "@/i18n";
import { reportTaskError, scheduledTasksKey } from "@/lib/scheduledTasks";

type ScheduledTaskAction = "toggle" | "run" | "delete";

export function useScheduledTaskActions(
  token: string,
  task: ScheduledTaskView,
  onSuccess?: (kind: ScheduledTaskAction) => void,
) {
  const { t } = useI18n();
  const qc = useQueryClient();
  const manualRequestID = useRef<string | null>(null);
  return useMutation({
    mutationFn: async (kind: ScheduledTaskAction) => {
      if (kind === "run") {
        manualRequestID.current ??= newClientID();
        await runScheduledTask(token, task.id, manualRequestID.current);
      } else if (kind === "delete") {
        await deleteScheduledTask(token, task.id, task.revision);
      } else {
        await updateScheduledTask(token, task.id, {
          revision: task.revision,
          enabled: !task.enabled,
        });
      }
      return kind;
    },
    onSuccess: async (kind) => {
      manualRequestID.current = null;
      await qc.invalidateQueries({ queryKey: scheduledTasksKey });
      onSuccess?.(kind);
    },
    onError: (error) => {
      if (error instanceof APIError) manualRequestID.current = null;
      reportTaskError(error, t);
      return qc.invalidateQueries({ queryKey: scheduledTasksKey });
    },
  });
}
