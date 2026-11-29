// A presentation clock, independent of provider chunk sizes and editor history.
// It sleeps when caught up; no RAF loop runs while the model is thinking.
export class EditAnimation {
  phase: "locating" | "fading" | "typing" | "waiting" | "done" = "locating";
  text = "";
  target: string | undefined;
  committed = false;
  complete = false;
  private since: number;
  readonly original: string;
  private reduced: boolean;
  constructor(original: string, now: number, reduced = false) { this.original = original; this.since = now; this.reduced = reduced; }
  start(now: number) { this.since = now; }

  receive(target: string, now: number) {
    if (this.phase === "typing" && this.text === this.target) this.since = now;
    if (!target.startsWith(this.text)) this.text = "";
    this.target = target;
  }

  advance(now: number): number | undefined {
    if (this.phase === "done") return;
    if (this.phase === "waiting") { if (this.committed) this.phase = "done"; return; }
    if (this.phase === "locating") {
      if (this.target === undefined) return;
      const remaining = (this.reduced ? 0 : 180) - (now - this.since);
      if (remaining > 0) return remaining;
      this.phase = this.original && !this.reduced ? "fading" : "typing";
      this.since = now;
    }
    if (this.phase === "fading") {
      const remaining = 220 - (now - this.since);
      if (remaining > 0) return remaining;
      this.phase = "typing"; this.since = now;
    }
    const target = this.target ?? "";
    if (this.reduced) this.text = target;
    if (this.text !== target) {
      // Normal text advances a few characters per tick. Large buffered replies
      // catch up in about a second, without delaying authoritative persistence.
      const elapsed = Math.max(0, now - this.since);
      const count = Math.floor(elapsed * Math.max(0.065, (target.length - this.text.length) / 350));
      if (count > 0) {
        let end = Math.min(target.length, this.text.length + count);
        if (end < target.length && /[\uD800-\uDBFF]/.test(target[end - 1])) end++;
        this.text = target.slice(0, end); this.since = now;
      }
      if (this.text !== target) return 30;
    }
    if (this.committed) this.phase = "done";
    else if (this.complete) this.phase = "waiting";
  }
}
