import { base64ToPcm16 } from "./pcm";

type IdleWaiter = () => void;

export class PcmPlaybackQueue {
  private nextStartAt = 0;
  private sources = new Set<AudioBufferSourceNode>();
  private waiters = new Set<IdleWaiter>();

  constructor(
    private readonly context: AudioContext,
    private readonly sampleRate = 24_000,
  ) {}

  async resume(): Promise<void> {
    if (this.context.state === "suspended") await this.context.resume();
  }

  enqueueBase64(value: string): void {
    const pcm = base64ToPcm16(value);
    if (!pcm.length) return;
    const buffer = this.context.createBuffer(1, pcm.length, this.sampleRate);
    const channel = buffer.getChannelData(0);
    for (let index = 0; index < pcm.length; index += 1) channel[index] = pcm[index] / 0x8000;
    const source = this.context.createBufferSource();
    source.buffer = buffer;
    source.connect(this.context.destination);
    const startAt = Math.max(this.context.currentTime + 0.01, this.nextStartAt);
    this.nextStartAt = startAt + buffer.duration;
    this.sources.add(source);
    source.addEventListener(
      "ended",
      () => {
        this.sources.delete(source);
        if (!this.sources.size) this.resolveIdle();
      },
      { once: true },
    );
    source.start(startAt);
  }

  clear(): void {
    for (const source of this.sources) {
      try {
        source.stop();
      } catch {
        // A source may already have ended between iteration and stop.
      }
    }
    this.sources.clear();
    this.nextStartAt = this.context.currentTime;
    this.resolveIdle();
  }

  async whenIdle(): Promise<void> {
    if (!this.sources.size) return;
    await new Promise<void>((resolve) => this.waiters.add(resolve));
  }

  async close(): Promise<void> {
    this.clear();
    if (this.context.state !== "closed") await this.context.close();
  }

  private resolveIdle(): void {
    for (const resolve of this.waiters) resolve();
    this.waiters.clear();
  }
}
