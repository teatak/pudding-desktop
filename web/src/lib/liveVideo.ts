import { sendLiveFrame, type LiveState } from "@/api/assistantLive";
import { APIError } from "@/api/client";
import { LiveRTC } from "./liveRTC";

export type VideoSource = "camera" | "screen";
export type VideoState = {
  source?: VideoSource;
  stream?: MediaStream;
  pending?: VideoSource;
  error?: VideoSource;
};

function stopTracks(stream: MediaStream) {
  for (const track of stream.getTracks()) track.stop();
}

// This decoder stays alive while the call is collapsed. Keep one JPEG in
// flight, and sample the newest frame instead of queuing stale screen content.
function sendFrames(stream: MediaStream, token: string, id: string, failed: () => void) {
  const controller = new AbortController();
  const { signal } = controller;
  const player = document.createElement("video");
  player.muted = true;
  player.playsInline = true;
  player.srcObject = stream;
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d", { alpha: false })!;
  const jpeg = (quality: number) => new Promise<Blob | null>(done => canvas.toBlob(done, "image/jpeg", quality));
  let timer: ReturnType<typeof setTimeout>;
  async function sample() {
    if (signal.aborted) return;
    const start = performance.now();
    try {
      const { videoWidth: w, videoHeight: h } = player;
      if (w && h && player.readyState >= 2) {
        const scale = Math.min(1, 1280 / Math.max(w, h));
        const width = Math.round(w * scale), height = Math.round(h * scale);
        if (width !== canvas.width) canvas.width = width;
        if (height !== canvas.height) canvas.height = height;
        ctx.drawImage(player, 0, 0, width, height);
        let frame = await jpeg(0.76);
        if (frame && frame.size > 512 * 1024) frame = await jpeg(0.46);
        if (!frame) throw new Error("Video encoding failed");
        if (!signal.aborted) await sendLiveFrame(token, id, frame, signal);
      }
    } catch (err) {
      if (!signal.aborted && !(err instanceof APIError && err.code === "live_busy")) {
        failed();
        return;
      }
    }
    if (!signal.aborted) timer = setTimeout(sample, Math.max(0, 1050 - (performance.now() - start)));
  }
  void player.play().then(sample, () => { if (!signal.aborted) failed(); });
  return () => {
    controller.abort();
    clearTimeout(timer);
    player.srcObject = null;
  };
}

// Capture belongs to the call, not to a panel that unmounts on navigation.
export class LiveVideo {
  private token: string;
  private publish: (view: VideoState) => void;
  private rtc?: LiveRTC;
  private view: VideoState = {};
  private stopFrames?: () => void;
  private pending?: symbol;

  constructor(token: string, publish: (view: VideoState) => void) {
    this.token = token;
    this.publish = publish;
  }

  update(state: LiveState) {
    if (state.phase === "connecting" && state.video === "webrtc" && !this.rtc) {
      this.rtc = new LiveRTC(this.token, state.id);
    }
    if (state.phase !== "connected" || !state.video) this.stop();
    // A model-requested hangup disables video before the farewell finishes.
    // Keep the audio bridge until Core finishes playout and closes the call.
    if (state.phase === "reconnecting") this.close();
    if (state.phase === "connected" && state.video === "webrtc" && !this.rtc?.canShare) {
      return { ...state, video: undefined };
    }
    return state;
  }

  async toggle(source: VideoSource, state: LiveState) {
    if (this.view.source === source || this.view.pending === source) {
      this.stop();
      return;
    }
    if (this.pending || state.phase !== "connected" || !state.video) return;
    const ticket = this.pending = Symbol();
    this.publish(this.view = { ...this.view, pending: source, error: undefined });
    let stream: MediaStream | undefined;
    try {
      stream = source === "screen"
        ? await navigator.mediaDevices.getDisplayMedia({ audio: false, video: { frameRate: { ideal: 5, max: 10 } } })
        : await navigator.mediaDevices.getUserMedia({ audio: false, video: {
          width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 15, max: 24 },
        } });
      if (this.pending !== ticket) return stopTracks(stream);
      const track = stream.getVideoTracks()[0];
      if (state.video === "webrtc") await this.rtc!.share(track, source);
      if (this.pending !== ticket) return stopTracks(stream);
      this.release();
      this.pending = undefined;
      this.publish(this.view = { source, stream });
      track.onended = () => this.stop();
      if (track.readyState === "ended") return this.stop();
      if (state.video === "frames") {
        this.stopFrames = sendFrames(stream, this.token, state.id, () => this.stop(source));
      }
    } catch (err) {
      if (stream) stopTracks(stream);
      if (this.pending !== ticket) return;
      this.pending = undefined;
      const cancelled = source === "screen" && err instanceof DOMException && ["NotAllowedError", "AbortError"].includes(err.name);
      this.publish(this.view = { ...this.view, pending: undefined, error: cancelled ? undefined : source });
    }
  }

  private release() {
    this.stopFrames?.();
    this.stopFrames = undefined;
    if (this.view.stream) stopTracks(this.view.stream);
  }

  stop = (error?: VideoSource) => {
    if (!this.pending && !this.view.stream) return;
    this.pending = undefined;
    this.release();
    if (this.rtc && this.view.stream) void this.rtc.share(null).catch(() => {
      // The device is already stopped. A peer closed by hangup cannot detach.
    });
    this.publish(this.view = { error });
  };

  close = () => {
    this.stop();
    this.rtc?.close();
    this.rtc = undefined;
  };
}
