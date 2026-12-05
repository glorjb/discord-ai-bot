/**
 * Wraps raw signed 16-bit little-endian PCM bytes in a standard RIFF WAV header.
 */
export function pcmToWav(
  pcmBuffer: Buffer,
  sampleRate = 48000,
  channels = 2,
  bitsPerSample = 16
): Buffer {
  const byteRate = (sampleRate * channels * bitsPerSample) / 8;
  const blockAlign = (channels * bitsPerSample) / 8;
  const header = Buffer.alloc(44);

  header.write("RIFF", 0, "ascii");
  header.writeUInt32LE(36 + pcmBuffer.length, 4);
  header.write("WAVE", 8, "ascii");
  header.write("fmt ", 12, "ascii");
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write("data", 36, "ascii");
  header.writeUInt32LE(pcmBuffer.length, 40);

  return Buffer.concat([header, pcmBuffer]);
}

/**
 * Downsamples 48kHz stereo 16-bit LE PCM to clean 16kHz mono 16-bit LE PCM,
 * trims dead leading/trailing silence (keeping 120ms padding), and gently
 * normalizes quiet microphones so both Whisper and Gemini Live hear crisp speech.
 */
export function pcm48kStereoTo16kMonoPcm(pcmBuffer: Buffer): Buffer {
  // 1 stereo frame = 4 bytes (L16 + R16). 3 stereo frames = 12 bytes -> 1 mono 16kHz sample (2 bytes).
  const outSamples = Math.floor(pcmBuffer.length / 12);
  if (outSamples === 0) return Buffer.alloc(0);

  const mono = new Int16Array(outSamples);
  let peak = 0;

  for (let i = 0; i < outSamples; i++) {
    const base = i * 12;
    const s0 =
      (pcmBuffer.readInt16LE(base) + pcmBuffer.readInt16LE(base + 2)) * 0.5;
    const s1 =
      (pcmBuffer.readInt16LE(base + 4) + pcmBuffer.readInt16LE(base + 6)) * 0.5;
    const s2 =
      (pcmBuffer.readInt16LE(base + 8) + pcmBuffer.readInt16LE(base + 10)) * 0.5;
    const avg = Math.round((s0 + s1 + s2) / 3);
    const clamped = avg > 32767 ? 32767 : avg < -32768 ? -32768 : avg;
    mono[i] = clamped;
    const abs = clamped < 0 ? -clamped : clamped;
    if (abs > peak) peak = abs;
  }

  // Trim leading/trailing silence using 20ms frames (320 samples @ 16kHz), keeping 120ms cushion
  const frameSize = 320;
  const padSamples = 16000 * 0.12; // 120ms
  const silenceThreshold = Math.max(220, peak * 0.04);
  let firstActive = 0;
  let lastActive = outSamples;

  for (let i = 0; i < outSamples; i += frameSize) {
    let framePeak = 0;
    const end = Math.min(i + frameSize, outSamples);
    for (let j = i; j < end; j++) {
      const abs = mono[j] < 0 ? -mono[j] : mono[j];
      if (abs > framePeak) framePeak = abs;
    }
    if (framePeak >= silenceThreshold) {
      firstActive = Math.max(0, i - padSamples);
      break;
    }
  }

  for (let i = outSamples - frameSize; i >= firstActive; i -= frameSize) {
    let framePeak = 0;
    const start = Math.max(0, i);
    const end = Math.min(i + frameSize, outSamples);
    for (let j = start; j < end; j++) {
      const abs = mono[j] < 0 ? -mono[j] : mono[j];
      if (abs > framePeak) framePeak = abs;
    }
    if (framePeak >= silenceThreshold) {
      lastActive = Math.min(outSamples, end + padSamples);
      break;
    }
  }

  const trimmedLen = Math.max(0, lastActive - firstActive);
  if (trimmedLen === 0) return Buffer.alloc(0);

  // Gentle auto-gain for quiet microphones (target ~-3.5 dBFS, max 4.5x boost)
  const targetPeak = 22000;
  const gain =
    peak > 200 && peak < targetPeak
      ? Math.min(4.5, targetPeak / peak)
      : 1;

  const out = Buffer.allocUnsafe(trimmedLen * 2);
  for (let i = 0; i < trimmedLen; i++) {
    const v = Math.round(mono[firstActive + i] * gain);
    const clamped = v > 32767 ? 32767 : v < -32768 ? -32768 : v;
    out.writeInt16LE(clamped, i * 2);
  }
  return out;
}

/**
 * Downsamples 48kHz stereo 16-bit LE PCM to Whisper's native 16kHz mono WAV.
 * 6x smaller payload (faster uploads) and cleaner speech recognition.
 */
export function pcm48kStereoTo16kMonoWav(pcmBuffer: Buffer): Buffer {
  return pcmToWav(pcm48kStereoTo16kMonoPcm(pcmBuffer), 16000, 1, 16);
}
