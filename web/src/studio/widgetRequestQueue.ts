export class WidgetRequestError extends Error {
  readonly code: string;
  constructor(code: string, message: string) { super(message); this.code = code; }
}

type Job = {
  controller: AbortController;
  start: () => void;
  cancel: () => void;
};

// One bounded FIFO per mounted guest. Cancelled execution retains its slot until
// the underlying work settles; queued cancellation never dispatches that work.
export function createWidgetRequestQueue(concurrency: number, maxQueued = 64) {
  const jobs = new Map<string, Job>();
  const waiting: string[] = [];
  let active = 0;
  const drain = () => {
    while (active < concurrency && waiting.length) jobs.get(waiting.shift()!)!.start();
  };
  return {
    has: (id: string) => jobs.has(id),
    run<T>(id: string, work: (signal: AbortSignal) => Promise<T>, started: () => void): Promise<T> {
      if (active >= concurrency && waiting.length >= maxQueued)
        return Promise.reject(new WidgetRequestError("request_queue_full", "Widget request queue is full; wait for current requests to finish"));
      return new Promise((resolve, reject) => {
        let running = false;
        const controller = new AbortController();
        const job: Job = {
          controller,
          start: () => {
            running = true;
            active++;
            Promise.resolve().then(() => {
              controller.signal.throwIfAborted();
              started();
              return work(controller.signal);
            }).then(resolve, reject).finally(() => { jobs.delete(id); active--; drain(); });
          },
          cancel: () => {
            controller.abort();
            if (running) return;
            waiting.splice(waiting.indexOf(id), 1);
            jobs.delete(id);
            reject(controller.signal.reason);
          },
        };
        jobs.set(id, job);
        waiting.push(id);
        drain();
      });
    },
    cancel(id: string) { jobs.get(id)?.cancel(); },
    cancelAll() { for (const job of [...jobs.values()]) job.cancel(); },
  };
}
