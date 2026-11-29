import type { WidgetRun } from "@/contracts/widget";

// Recovery replaces only the activity lease. It never reloads the guest,
// replays work. The caller separately resumes a replaced lease only when the
// activity was running before the outage. A live lease keeps its status.
export async function recoverWidgetActivity(operations: {
  read: () => Promise<WidgetRun>;
  reopen: () => Promise<WidgetRun | null>;
  unavailable: (error: unknown) => boolean;
}): Promise<WidgetRun> {
  let run: WidgetRun;
  try {
    run = await operations.read();
  } catch (error) {
    if (!operations.unavailable(error)) throw error;
    const restored = await operations.reopen();
    if (!restored) throw new Error("Widget activity could not be restored");
    run = restored;
  }
  return run;
}

export function recoveredPlayersConnected(run: WidgetRun, clients: { id: string; connected: boolean }[]): boolean {
  return run.participants.every(player => !player.externalID ||
    clients.some(client => client.id === player.externalID && client.connected));
}
