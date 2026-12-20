import { APIError } from "@/api/client";
import { apiURL } from "@/state/apiBase";
import workletURL from "./liveAudioBridge.js?worker&url";

// The device belongs to a call or to a conversation input binding, independent
// of the visible page. Core owns VAD, transcription and playback order.
export class LiveDesktopAudio {
  private mic?: MediaStreamTrack;
  private audio?: AudioContext;
  private node?: AudioWorkletNode;
  private socket?: WebSocket;
  private closed = false;

  get connected() {
    return !this.closed && this.socket?.readyState === WebSocket.OPEN;
  }

  async open(dictation = false) {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: false },
        video: false,
      });
      // The user can hang up while Windows is asking for permission.
      if (this.closed) {
        stream.getTracks().forEach(track => track.stop());
        return;
      }
      const [mic] = stream.getAudioTracks();
      this.mic = mic;
      mic.onended = this.close;
      const audio = this.audio = new AudioContext({ sampleRate: 24000, latencyHint: "interactive" });
      await Promise.all([audio.audioWorklet.addModule(workletURL), audio.resume()]);
      if (this.closed || mic.readyState === "ended") throw new APIError(0, "live_device");
      const node = this.node = new AudioWorkletNode(audio, "pudding-live-audio", {
        channelCount: 1, channelCountMode: "explicit", outputChannelCount: [1],
        processorOptions: { device: true, dictation },
      });
      node.onprocessorerror = this.close;
      audio.createMediaStreamSource(stream).connect(node);
      node.connect(audio.destination);
    } catch (error) {
      this.close();
      const denied = error instanceof DOMException && (error.name === "NotAllowedError" || error.name === "SecurityError");
      throw new APIError(0, denied ? "live_permission" : "live_device");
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
      if (socket.readyState !== WebSocket.OPEN || socket.bufferedAmount >= 960 * 6) return;
      // Continue clocking the speaker while muted, even for a partially filled block.
      socket.send(this.mic?.enabled ? data : silence);
    };
    return socket;
  }

  setMuted(muted: boolean) {
    if (this.mic) this.mic.enabled = !muted;
  }

  close = () => {
    if (this.closed) return;
    this.closed = true;
    this.mic?.stop();
    this.socket?.close();
    this.node?.port.close();
    this.node?.disconnect();
    void this.audio?.close();
  };
}
