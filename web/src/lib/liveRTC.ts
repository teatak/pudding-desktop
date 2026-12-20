import { apiURL } from "@/state/apiBase";
import workletURL from "./liveAudioBridge.js?worker&url";

export function supportsLiveRTC() {
  return typeof RTCPeerConnection !== "undefined" && typeof AudioWorkletNode !== "undefined" &&
    !!RTCRtpSender.getCapabilities("video")?.codecs.some(c => c.mimeType.toLowerCase() === "video/h264");
}

// A data-channel message must fit the negotiated SCTP limit, including JSON
// and base64. Resize only the inspection copy, never the attachment in chat.
async function fitToolResult(data: string, limit: number) {
  const encoder = new TextEncoder();
  const size = encoder.encode(data).length;
  if (size <= limit) return data;
  const { item, ...event } = JSON.parse(data);
  if (item?.type !== "function_call_output") throw new Error("Live event exceeds SCTP limit");
  const image = Array.isArray(item.output) && item.output.find((part: { type: string }) => part.type === "input_image");
  if (image?.image_url?.startsWith("data:image/jpeg;base64,")) {
    const original = new Image();
    original.src = image.image_url;
    await original.decode();
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d")!;
    for (let scale = Math.sqrt(limit / size); scale > 0.1; scale *= 0.75) {
      canvas.width = Math.max(1, Math.round(original.width * scale));
      canvas.height = Math.max(1, Math.round(original.height * scale));
      ctx.drawImage(original, 0, 0, canvas.width, canvas.height);
      image.image_url = canvas.toDataURL("image/jpeg", 0.82);
      const compact = JSON.stringify({ ...event, item });
      if (encoder.encode(compact).length <= limit) return compact;
    }
  }
  item.output = JSON.stringify({ error: "result_too_large", imageSent: false });
  return JSON.stringify({ ...event, item });
}

// The local bridge exchanges SDP first, then PCM (binary) and the provider's
// unchanged event protocol (text). Credentials and tool execution stay in Core.
export class LiveRTC {
  private bridge: WebSocket;
  private peer = new RTCPeerConnection();
  private audio?: AudioContext;
  private playout?: HTMLAudioElement;
  private video?: RTCRtpTransceiver;
  private events?: RTCDataChannel;
  private closed = false;

  constructor(token: string, id: string) {
    const url = new URL(apiURL("/assistant/live/rtc"), location.href);
    url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
    url.search = new URLSearchParams({ token, id }).toString();
    this.bridge = new WebSocket(url);
    this.bridge.binaryType = "arraybuffer";
    this.bridge.onopen = () => void this.negotiate().catch(this.close);
    this.bridge.onclose = this.close;
    this.peer.onconnectionstatechange = () => {
      if (this.peer.connectionState === "failed") this.close();
    };
  }

  private async negotiate() {
    const { bridge, peer } = this;
    const audio = this.audio = new AudioContext({ sampleRate: 24000, latencyHint: "interactive" });
    await Promise.all([audio.audioWorklet.addModule(workletURL), audio.resume()]);
    if (this.closed) return;
    const node = new AudioWorkletNode(audio, "pudding-live-audio", {
      outputChannelCount: [1], channelCount: 1, channelCountMode: "explicit",
    });
    const mic = audio.createMediaStreamDestination();
    node.connect(mic);
    peer.addTrack(mic.stream.getAudioTracks()[0], mic.stream);
    peer.ontrack = ({ track }) => {
      if (track.kind !== "audio") return;
      // Chromium only starts pulling remote WebRTC audio once the receiver
      // has a media sink. Keep it muted so only native echo-aware playout is heard.
      const remote = new MediaStream([track]);
      const sink = this.playout = new Audio();
      sink.muted = true;
      sink.autoplay = true;
      sink.srcObject = remote;
      audio.createMediaStreamSource(remote).connect(node);
    };
    // The offer must include video even when no device is in use.
    this.video = peer.addTransceiver("video", { direction: "sendonly" });
    const events = this.events = peer.createDataChannel("oai-events");
    events.onclose = this.close;
    let started = false;
    events.onmessage = ({ data }) => {
      if (bridge.readyState !== WebSocket.OPEN) return;
      bridge.send(data);
      started = true;
    };
    node.port.onmessage = ({ data }) => {
      if (started && bridge.readyState === WebSocket.OPEN) bridge.send(data);
    };
    // Preserve function_call_output → response.create ordering even while
    // decoding a large still. PCM takes the independent worklet path.
    let commands = Promise.resolve();
    bridge.onmessage = ({ data }) => {
      if (data instanceof ArrayBuffer) {
        node.port.postMessage(data, [data]);
      } else if (!peer.remoteDescription) {
        void peer.setRemoteDescription({ type: "answer", sdp: data }).catch(this.close);
      } else if (events.readyState === "open") {
        if (JSON.parse(data).type === "session.input_audio.mute") node.port.postMessage(null);
        commands = commands.then(async () => {
          const message = await fitToolResult(data, peer.sctp!.maxMessageSize);
          if (events.readyState === "open") events.send(message);
        }).catch(this.close);
      }
    };
    const offer = await peer.createOffer();
    await peer.setLocalDescription(offer);
    bridge.send(offer.sdp!);
  }

  get canShare() {
    return !this.closed && this.video?.currentDirection === "sendonly";
  }

  async share(track: MediaStreamTrack | null, source?: "camera" | "screen") {
    if (!this.video || !this.canShare) throw new Error("Live video unavailable");
    await this.video.sender.replaceTrack(track);
    if (this.events?.readyState !== "open") return;
    // Stopping the track does not clear the provider's previous visual context.
    const message = track
      ? `The caller is now sharing their ${source}. Use only new frames for the current view.`
      : "Sharing stopped. Treat all earlier images as history. There is no current live view.";
    this.events.send(JSON.stringify({
      type: "session.instructions.append", event_id: crypto.randomUUID(), delegation_id: null,
      content: message + " Do not announce this change.",
    }));
  }

  close = () => {
    if (this.closed) return;
    this.closed = true;
    this.bridge.close();
    if (this.playout) this.playout.srcObject = null;
    this.peer.close();
    void this.audio?.close();
  };
}
