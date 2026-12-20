// Only the native audio engine owns the microphone and speaker. The worklet
// joins its mono 24 kHz PCM to the WebRTC tracks, never to ctx.destination.
class LiveAudioBridge extends AudioWorkletProcessor {
  mic = [];
  offset = 0;
  queued = 0;
  speaker = new Int16Array(480);
  filled = 0;

  constructor() {
    super();
    this.port.onmessage = ({ data }) => {
      if (data === null) {
        this.mic = [];
        this.offset = this.queued = 0;
        return;
      }
      const pcm = new Int16Array(data);
      // VAD can flush pre-roll as a burst. Recover that time during silence.
      if (!pcm.length || (this.queued > 1920 && !pcm.some(Boolean))) return;
      this.mic.push(pcm);
      this.queued += pcm.length;
    };
  }

  process(inputs, outputs) {
    const out = outputs[0][0], remote = inputs[0][0];
    for (let i = 0; i < out.length; i++) {
      const head = this.mic[0];
      if (head) {
        out[i] = head[this.offset++] / 32768;
        this.queued--;
        if (this.offset === head.length) {
          this.mic.shift();
          this.offset = 0;
        }
      }
      const sample = remote?.[i] ?? 0;
      this.speaker[this.filled++] = Math.max(-32768, Math.min(32767, sample * 32768));
      if (this.filled === this.speaker.length) {
        const block = this.speaker.buffer;
        this.port.postMessage(block, [block]);
        this.speaker = new Int16Array(480);
        this.filled = 0;
      }
    }
    return true;
  }
}
registerProcessor("pudding-live-audio", LiveAudioBridge);
