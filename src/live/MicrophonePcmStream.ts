import { hasLiveVoiceActivity } from "../domain/conversationLifecycle";
import { float32ToPcm16, pcm16ToBase64, resampleFloat32 } from "./pcm";

export class MicrophonePcmStream {
  private context?: AudioContext;
  private stream?: MediaStream;
  private source?: MediaStreamAudioSourceNode;
  private worklet?: AudioWorkletNode;
  private pending: number[] = [];

  constructor(
    private readonly onChunk: (base64: string) => void,
    private readonly onVoiceActivity?: () => void,
  ) {}

  async start(): Promise<void> {
    if (this.stream) return;
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    });
    this.context = new AudioContext();
    await this.context.audioWorklet.addModule("/pcm-worklet.js");
    await this.context.resume();
    this.source = this.context.createMediaStreamSource(this.stream);
    this.worklet = new AudioWorkletNode(this.context, "genkan-pcm-capture");
    const muted = this.context.createGain();
    muted.gain.value = 0;
    this.source.connect(this.worklet);
    this.worklet.connect(muted).connect(this.context.destination);
    this.worklet.port.onmessage = (event: MessageEvent<Float32Array>) => {
      const resampled = resampleFloat32(event.data, this.context?.sampleRate ?? 48_000, 16_000);
      for (const sample of resampled) this.pending.push(sample);
      while (this.pending.length >= 320) {
        const frame = new Float32Array(this.pending.splice(0, 320));
        let power = 0;
        for (const sample of frame) power += sample * sample;
        if (hasLiveVoiceActivity(Math.sqrt(power / frame.length))) this.onVoiceActivity?.();
        this.onChunk(pcm16ToBase64(float32ToPcm16(frame)));
      }
    };
  }

  async stop(): Promise<void> {
    this.worklet?.disconnect();
    this.source?.disconnect();
    for (const track of this.stream?.getTracks() ?? []) track.stop();
    this.pending = [];
    this.worklet = undefined;
    this.source = undefined;
    this.stream = undefined;
    if (this.context && this.context.state !== "closed") await this.context.close();
    this.context = undefined;
  }
}
