import { Readable } from "node:stream";

const FRAME_BYTES = 3840; // 20ms of 48kHz stereo 16-bit LE PCM
const FRAME_MS = 20;
const DUCK_MULTIPLIER = 0.18;

/**
 * Lightweight real-time 2-channel PCM mixer (music + voice overlay).
 * Automatically ducks music to ~18% volume while voice (TTS / greetings) plays,
 * then restores full music volume seamlessly without stopping or restarting tracks.
 */
export class AudioMixer extends Readable {
  private musicBuffer: Buffer = Buffer.alloc(0);
  private voiceBuffer: Buffer = Buffer.alloc(0);
  private musicGain = 0.35;
  private currentDuck = 1.0;
  private musicPaused = false;
  private timer: NodeJS.Timeout | null = null;
  private musicEnded = false;
  private onMusicDrain: (() => void) | null = null;
  private onVoiceDrain: (() => void) | null = null;

  constructor(initialMusicVolumePercent = 35) {
    super({ highWaterMark: FRAME_BYTES * 8 });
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
    return this.voiceBuffer.length > 0;
  }

  public isMusicActive(): boolean {
    return this.musicBuffer.length > 0 && !this.musicPaused;
  }

  public getMusicBufferBytes(): number {
    return this.musicBuffer.length;
  }

  public pushMusicPcm(chunk: Buffer): void {
    this.musicEnded = false;
    this.musicBuffer =
      this.musicBuffer.length === 0
        ? chunk
        : Buffer.concat([this.musicBuffer, chunk]);
  }

  public markMusicStreamEnded(onDrained?: () => void): void {
    this.musicEnded = true;
    this.onMusicDrain = onDrained ?? null;
    if (this.musicBuffer.length === 0 && this.onMusicDrain) {
      const cb = this.onMusicDrain;
      this.onMusicDrain = null;
      cb();
    }
  }

  public clearMusic(): void {
    this.musicBuffer = Buffer.alloc(0);
    this.musicEnded = false;
    this.musicPaused = false;
    this.onMusicDrain = null;
  }

  public pushVoicePcm(chunk: Buffer): void {
    this.voiceBuffer =
      this.voiceBuffer.length === 0
        ? chunk
        : Buffer.concat([this.voiceBuffer, chunk]);
  }

  public setOnVoiceDrained(cb: (() => void) | null): void {
    this.onVoiceDrain = cb;
    if (this.voiceBuffer.length === 0 && this.onVoiceDrain) {
      const fn = this.onVoiceDrain;
      this.onVoiceDrain = null;
      fn();
    }
  }

  public clearVoice(): void {
    this.voiceBuffer = Buffer.alloc(0);
    if (this.onVoiceDrain) {
      const fn = this.onVoiceDrain;
      this.onVoiceDrain = null;
      fn();
    }
  }

  public destroyMixer(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    this.clearMusic();
    this.clearVoice();
    this.push(null);
  }

  private startLoop(): void {
    this.timer = setInterval(() => {
      this.emitMixedFrame();
    }, FRAME_MS);
  }

  private emitMixedFrame(): void {
    const hasVoice = this.voiceBuffer.length > 0;
    const hasMusic = !this.musicPaused && this.musicBuffer.length > 0;

    // Smooth ducking ramp (fast duck down, gentle release up)
    const targetDuck = hasVoice ? DUCK_MULTIPLIER : 1.0;
    this.currentDuck +=
      (targetDuck - this.currentDuck) * (hasVoice ? 0.35 : 0.12);

    if (!hasVoice && !hasMusic) {
      // Push silent frame to keep AudioPlayer smoothly alive
      this.push(Buffer.alloc(FRAME_BYTES));
      return;
    }

    const out = Buffer.alloc(FRAME_BYTES);
    const musicChunk = hasMusic ? this.consumeMusic(FRAME_BYTES) : null;
    const voiceChunk = hasVoice ? this.consumeVoice(FRAME_BYTES) : null;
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

    if (this.musicEnded && this.musicBuffer.length === 0 && this.onMusicDrain) {
      const cb = this.onMusicDrain;
      this.onMusicDrain = null;
      this.musicEnded = false;
      cb();
    }

    if (this.voiceBuffer.length === 0 && this.onVoiceDrain) {
      const cb = this.onVoiceDrain;
      this.onVoiceDrain = null;
      cb();
    }
  }

  private consumeMusic(bytes: number): Buffer {
    if (this.musicBuffer.length <= bytes) {
      const out = this.musicBuffer;
      this.musicBuffer = Buffer.alloc(0);
      return out;
    }
    const out = this.musicBuffer.subarray(0, bytes);
    this.musicBuffer = this.musicBuffer.subarray(bytes);
    return out;
  }

  private consumeVoice(bytes: number): Buffer {
    if (this.voiceBuffer.length <= bytes) {
      const out = this.voiceBuffer;
      this.voiceBuffer = Buffer.alloc(0);
      return out;
    }
    const out = this.voiceBuffer.subarray(0, bytes);
    this.voiceBuffer = this.voiceBuffer.subarray(bytes);
    return out;
  }

  public override _read(): void {
    // Frames are pushed on a steady 20ms interval
  }
}
