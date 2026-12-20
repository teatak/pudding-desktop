import { APIError } from "@/api/client";
import { apiURL } from "@/state/apiBase";
import workletURL from "./liveAudioBridge.js?worker&url";

const microphone = () => navigator.mediaDevices.getUserMedia({
  audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: false },
  video: false,
});

async function defaultInput() {
  const devices = await navigator.mediaDevices.enumerateDevices();
  const input = devices.find(device => device.kind === "audioinput");
  // Chromium's "default" deviceId stays the same when Windows changes the route.
  return input?.groupId || (input?.deviceId === "default" ? input.label : input?.deviceId);
}

// The device belongs to a call or to a conversation input binding, independent
// of the visible page. Core owns VAD, transcription and playback order.
export class LiveDesktopAudio {
  private mic?: MediaStreamTrack;
  private source?: MediaStreamAudioSourceNode;
  private muted = false;
  private route?: string;
  private refreshTimer?: ReturnType<typeof setTimeout>;
  private refreshing = false;
  private refreshPending = false;
  private audio?: AudioContext;
  private node?: AudioWorkletNode;
  private socket?: WebSocket;
  private closed = false;

  get connected() {
    return !this.closed && this.socket?.readyState === WebSocket.OPEN;
  }

  async open(dictation = false) {
    try {
      const stream = await microphone();
      // The user can hang up while Windows is asking for permission.
      if (this.closed) {
        stream.getTracks().forEach(track => track.stop());
        return;
      }
      const [mic] = stream.getAudioTracks();
      this.mic = mic;
      mic.enabled = !this.muted;
      mic.onended = dictation ? this.close : this.routeChanged;
      const audio = this.audio = new AudioContext({ sampleRate: 24000, latencyHint: "interactive" });
      await Promise.all([audio.audioWorklet.addModule(workletURL), audio.resume()]);
      if (this.closed || mic.readyState === "ended") throw new APIError(0, "live_device");
      const node = this.node = new AudioWorkletNode(audio, "pudding-live-audio", {
        channelCount: 1, channelCountMode: "explicit", outputChannelCount: [1],
        processorOptions: { device: true, dictation },
      });
      node.onprocessorerror = this.close;
      this.source = audio.createMediaStreamSource(stream);
      this.source.connect(node);
      node.connect(audio.destination);
      if (!dictation) {
        this.route = await defaultInput();
        if (!this.closed) navigator.mediaDevices.addEventListener("devicechange", this.routeChanged);
      }
    } catch (error) {
      this.close();
      const denied = error instanceof DOMException && (error.name === "NotAllowedError" || error.name === "SecurityError");
      throw new APIError(0, denied ? "live_permission" : "live_device");
    }
  }

  private routeChanged = () => {
    if (this.closed) return;
    if (this.refreshing) {
      this.refreshPending = true;
      return;
    }
    clearTimeout(this.refreshTimer);
    this.refreshTimer = setTimeout(() => void this.refreshInput(0), 120);
  };

  // Rebind only the microphone. The output, worklet clock and call stay live
  // while Windows enumerates the replacement, including during a mute.
  private async refreshInput(attempt: number) {
    const { audio, node, mic } = this;
    if (this.closed || !audio || !node || !mic) return;
    this.refreshing = true;
    let next: MediaStreamTrack | undefined;
    try {
      const route = await defaultInput();
      if (this.closed || (mic.readyState !== "ended" && this.route === route)) return;
      const stream = await microphone();
      [next] = stream.getAudioTracks();
      if (this.closed) return;
      next.enabled = !this.muted;
      const source = audio.createMediaStreamSource(stream);
      source.connect(node);
      this.source?.disconnect();
      mic.onended = null;
      mic.stop();
      this.source = source;
      this.mic = next;
      next.onended = this.routeChanged;
      this.route = route;
      node.port.postMessage("input_changed");
    } catch (error) {
      if (this.closed) return;
      if (error instanceof DOMException && error.name === "NotAllowedError") {
        this.close();
      } else if (attempt < 4) {
        this.refreshTimer = setTimeout(() => void this.refreshInput(attempt + 1), 250 * 2 ** attempt);
      } else if (mic.readyState === "ended") {
        this.close();
      }
    } finally {
      if (next && next !== this.mic) next.stop();
      this.refreshing = false;
      if (this.refreshPending) {
        this.refreshPending = false;
        this.routeChanged();
      }
    }
  }

  connect(token: string, id: string) {
    if (this.closed || this.socket || !this.node) return;
    const socket = this.connectSocket("/assistant/live/audio", { token, id }, this.node.port);
    socket.onclose = this.close;
    socket.onmessage = ({ data }) => this.node?.port.postMessage(data, [data]);
  }

  async connectInput(token: string, sessionID: string, mode: string) {
    await this.open(true);
    if (this.closed || !this.node) throw new APIError(0, "live_device");
    const { port } = this.node;
    const path = `/sessions/${encodeURIComponent(sessionID)}/audio/stream`;
    const socket = this.connectSocket(path, { token, mode }, port);
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new APIError(0, "audio_binding_failed")), 30000);
      socket.onclose = () => {
        clearTimeout(timer);
        this.close();
        reject(new APIError(0, "live_device"));
      };
      // Core replies only after binding the session and loading the recognizer.
      socket.onmessage = ({ data }) => {
        clearTimeout(timer);
        if (typeof data === "string") {
          reject(new APIError(0, data));
          return;
        }
        socket.onclose = this.close;
        socket.onmessage = null;
        port.postMessage(data, [data]);
        resolve();
      };
    });
  }

  private connectSocket(path: string, params: Record<string, string>, port: MessagePort) {
    const url = new URL(apiURL(path), location.href);
    url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
    url.search = new URLSearchParams(params).toString();
    const socket = this.socket = new WebSocket(url);
    const silence = new ArrayBuffer(960);
    socket.binaryType = "arraybuffer";
    port.onmessage = ({ data }) => {
      if (socket.readyState !== WebSocket.OPEN) return;
      if (data === "input_changed") {
        socket.send(data);
        return;
      }
      if (socket.bufferedAmount >= 960 * 6) return;
      // Continue clocking the speaker while muted, even for a partially filled block.
      socket.send(this.mic?.enabled && this.mic.readyState !== "ended" ? data : silence);
    };
    return socket;
  }

  setMuted(muted: boolean) {
    this.muted = muted;
    if (this.mic) this.mic.enabled = !muted;
  }

  close = () => {
    if (this.closed) return;
    this.closed = true;
    clearTimeout(this.refreshTimer);
    if (this.mic?.onended === this.routeChanged) navigator.mediaDevices.removeEventListener("devicechange", this.routeChanged);
    if (this.mic) this.mic.onended = null;
    this.mic?.stop();
    this.socket?.close();
    this.node?.port.close();
    this.node?.disconnect();
    void this.audio?.close();
  };
}
