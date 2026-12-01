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
 * Downsamples 48kHz stereo 16-bit LE PCM to Whisper's native 16kHz mono WAV.
 * 6x smaller payload (faster uploads) and cleaner speech recognition.
 */
export function pcm48kStereoTo16kMonoWav(pcmBuffer: Buffer): Buffer {
  // 1 stereo frame = 4 bytes (L16 + R16). 3 stereo frames = 12 bytes -> 1 mono 16kHz sample (2 bytes).
  const outSamples = Math.floor(pcmBuffer.length / 12);
  const mono = Buffer.allocUnsafe(outSamples * 2);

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
    mono.writeInt16LE(clamped, i * 2);
  }

  return pcmToWav(mono, 16000, 1, 16);
}
