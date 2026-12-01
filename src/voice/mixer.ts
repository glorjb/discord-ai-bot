import { Readable } from "node:stream";

const FRAME_BYTES = 3840; // 20ms of 48kHz stereo 16-bit LE PCM
const FRAME_NS = 20_000_000n; // Exact 20ms in nanoseconds
const DUCK_MULTIPLIER = 0.18;

/**
 * Lightweight chunk-queue PCM buffer to avoid repeated Buffer.concat() allocations
 * on every 20ms audio frame.
 */
class PcmQueue {
  private chunks: Buffer[] = [];
  private headOffset = 0;
  private totalBytes = 0;

  public get length(): number {
    return this.totalBytes;
  }

  public push(chunk: Buffer): void {
    if (chunk.length === 0) return;
    this.chunks.push(chunk);
    this.totalBytes += chunk.length;
  }

  public clear(): void {
    this.chunks = [];
    this.headOffset = 0;
    this.totalBytes = 0;
  }

  public consume(bytes: number): Buffer {
    if (this.totalBytes === 0) return Buffer.alloc(0);
    const toRead = Math.min(bytes, this.totalBytes);
    const out = Buffer.allocUnsafe(toRead);
    let written = 0;

    while (written < toRead && this.chunks.length > 0) {
      const head = this.chunks[0];
      const available = head.length - this.headOffset;
      const take = Math.min(available, toRead - written);
      head.copy(out, written, this.headOffset, this.headOffset + take);
      written += take;
      this.headOffset += take;
      this.totalBytes -= take;

      if (this.headOffset >= head.length) {
        this.chunks.shift();
        this.headOffset = 0;
      }
    }

    return out;
  }
}

/**
 * Drift-compensated real-time 2-channel PCM mixer (music + voice overlay).
 * Uses process.hrtime.bigint() so Windows' 15.6ms timer granularity never causes
 * frame underruns or choppy audio, and smoothly ducks music while voice plays.
 */
export class AudioMixer extends Readable {
  private musicQueue = new PcmQueue();
  private voiceQueue = new PcmQueue();
  private musicGain = 0.35;
  private currentDuck = 1.0;
  private musicPaused = false;
  private timer: NodeJS.Timeout | null = null;
  private nextFrameTimeNs: bigint = 0n;
  private musicEnded = false;
  private onMusicDrain: (() => void) | null = null;
  private onVoiceDrain: (() => void) | null = null;
  private destroyedMixer = false;

  constructor(initialMusicVolumePercent = 35) {
    super({ highWaterMark: FRAME_BYTES * 16 });
    this.setMusicVolume(initialMusicVolumePercent);
    this.startLoop();
  }

  public setMusicVolume(percent: number): void {
    const clamped = Math.max(0, Math.min(100, percent));
    this.musicGain = clamped / 100;
  }

  public setMusicPaused(paused: boolean): void {
    this.musicPaused = paused;
  }

  public isMusicPaused(): boolean {
    return this.musicPaused;
  }

  public isVoiceActive(): boolean {
    return this.voiceQueue.length > 0;
  }

  public isMusicActive(): boolean {
    return this.musicQueue.length > 0 && !this.musicPaused;
  }

  public getMusicBufferBytes(): number {
    return this.musicQueue.length;
  }

  public pushMusicPcm(chunk: Buffer): void {
    this.musicEnded = false;
    this.musicQueue.push(chunk);
  }

  public markMusicStreamEnded(onDrained?: () => void): void {
    this.musicEnded = true;
    this.onMusicDrain = onDrained ?? null;
    if (this.musicQueue.length === 0 && this.onMusicDrain) {
      const cb = this.onMusicDrain;
      this.onMusicDrain = null;
      cb();
    }
  }

  public clearMusic(): void {
    this.musicQueue.clear();
    this.musicEnded = false;
    this.musicPaused = false;
    this.onMusicDrain = null;
  }

  public pushVoicePcm(chunk: Buffer): void {
    this.voiceQueue.push(chunk);
  }

  public setOnVoiceDrained(cb: (() => void) | null): void {
    this.onVoiceDrain = cb;
    if (this.voiceQueue.length === 0 && this.onVoiceDrain) {
      const fn = this.onVoiceDrain;
      this.onVoiceDrain = null;
      fn();
    }
  }

  public clearVoice(): void {
    this.voiceQueue.clear();
    if (this.onVoiceDrain) {
      const fn = this.onVoiceDrain;
      this.onVoiceDrain = null;
      fn();
    }
  }

  public destroyMixer(): void {
    this.destroyedMixer = true;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    this.clearMusic();
    this.clearVoice();
    this.push(null);
  }

  private startLoop(): void {
    // Pre-seed 2 frames ahead so Discord's AudioPlayer never starves on Windows
    this.nextFrameTimeNs = process.hrtime.bigint() - FRAME_NS * 2n;

    // Wake every 10ms and emit the exact number of 20ms frames elapsed (drift-free 50.00 FPS)
    this.timer = setInterval(() => {
      if (this.destroyedMixer) return;
      const now = process.hrtime.bigint();
      let emitted = 0;

      // Cap burst at 5 frames (100ms) in case of a system sleep/pause
      if (now - this.nextFrameTimeNs > FRAME_NS * 5n) {
        this.nextFrameTimeNs = now - FRAME_NS * 2n;
      }

      while (this.nextFrameTimeNs <= now && emitted < 5) {
        this.emitMixedFrame();
        this.nextFrameTimeNs += FRAME_NS;
        emitted += 1;
      }
    }, 10);
  }

  private emitMixedFrame(): void {
    // Prevent unbounded Node Readable buffer buildup if AudioPlayer ever stalls
    if (this.readableLength > FRAME_BYTES * 25) {
      return;
    }

    const hasVoice = this.voiceQueue.length > 0;
    const hasMusic = !this.musicPaused && this.musicQueue.length > 0;

    const targetDuck = hasVoice ? DUCK_MULTIPLIER : 1.0;
    this.currentDuck +=
      (targetDuck - this.currentDuck) * (hasVoice ? 0.35 : 0.12);

    if (!hasVoice && !hasMusic) {
      this.push(Buffer.alloc(FRAME_BYTES));
      return;
    }

    const out = Buffer.alloc(FRAME_BYTES);
    const musicChunk = hasMusic ? this.musicQueue.consume(FRAME_BYTES) : null;
    const voiceChunk = hasVoice ? this.voiceQueue.consume(FRAME_BYTES) : null;
    const effectiveMusicGain = this.musicGain * this.currentDuck;

    for (let i = 0; i < FRAME_BYTES; i += 2) {
      let mixed = 0;
      if (musicChunk && i + 1 < musicChunk.length) {
        mixed += musicChunk.readInt16LE(i) * effectiveMusicGain;
      }
      if (voiceChunk && i + 1 < voiceChunk.length) {
        mixed += voiceChunk.readInt16LE(i);
      }

      if (mixed > 32767) mixed = 32767;
      else if (mixed < -32768) mixed = -32768;
      out.writeInt16LE(mixed | 0, i);
    }

    this.push(out);

    if (this.musicEnded && this.musicQueue.length === 0 && this.onMusicDrain) {
      const cb = this.onMusicDrain;
      this.onMusicDrain = null;
      this.musicEnded = false;
      cb();
    }

    if (this.voiceQueue.length === 0 && this.onVoiceDrain) {
      const cb = this.onVoiceDrain;
      this.onVoiceDrain = null;
      cb();
    }
  }

  public override _read(): void {
    // Driven by drift-compensated hrtime loop
  }
}
