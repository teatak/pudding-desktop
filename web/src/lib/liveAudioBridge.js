// Mono 24 kHz PCM bridge. On macOS the peer is the provider's WebRTC
// track. On Windows it's the local device, with the directions reversed.
class LiveAudioBridge extends AudioWorkletProcessor {
  mic = [];
  offset = 0;
  queued = 0;
  speaker = new Int16Array(480);
  filled = 0;

  constructor(options) {
    super();
    const device = options?.processorOptions?.device;
    // Dictation waits for the ready chime. Keep it and the 80 ms tail
    // completely out of the ASR pre-roll, using the actual playback clock.
    this.skip = options?.processorOptions?.dictation ? Infinity : 0;
    this.port.onmessage = ({ data }) => {
      if (device && data === "input_changed") {
        // Order the route boundary with captured PCM, without clearing playback.
        this.filled = 0;
        this.port.postMessage(data);
        return;
      }
      if (data === null) {
        this.mic = [];
        this.offset = this.queued = 0;
        return;
      }
      const pcm = new Int16Array(data);
      if (!pcm.length) return;
      if (this.skip === Infinity) this.skip = pcm.length + 1920;
      if (device) {
        // Don't play stale replies after the renderer unblocks.
        if (this.queued >= 2880) {
          this.queued -= this.mic.shift().length - this.offset;
          this.offset = 0;
        }
      } else if (this.queued > 1920 && !pcm.some(Boolean)) {
        // VAD can flush pre-roll as a burst. Recover that time during silence.
        return;
      }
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
      if (this.skip > 0) {
        this.skip--;
        continue;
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
