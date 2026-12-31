/**
 * Lightweight 16 kHz mono 16-bit PCM WAV recorder (zero dependencies).
 *
 * Why: Brave/Chrome/Edge MediaRecorder emits audio/webm, which Gnani Prisma v3.0
 * rejects ("Supported formats: mp3, aac, ogg, m4a, flac, wav").
 * Encoding real PCM WAV works identically across Brave, Chrome, Edge, Firefox,
 * Safari, iOS, and Android at ~32 KB/sec (30s = ~960 KB, well under 4.5 MB).
 */

const TARGET_SAMPLE_RATE = 16000;

function downsample(float32, inputRate, outputRate) {
  if (inputRate === outputRate) return float32;
  const ratio = inputRate / outputRate;
  const outLength = Math.max(1, Math.round(float32.length / ratio));
  const result = new Float32Array(outLength);
  let offsetResult = 0;
  let offsetBuffer = 0;
  while (offsetResult < outLength) {
    const nextOffsetBuffer = Math.min(float32.length, Math.round((offsetResult + 1) * ratio));
    let accum = 0;
    let count = 0;
    for (let i = offsetBuffer; i < nextOffsetBuffer; i += 1) {
      accum += float32[i];
      count += 1;
    }
    result[offsetResult] = count > 0 ? accum / count : 0;
    offsetResult += 1;
    offsetBuffer = nextOffsetBuffer;
  }
  return result;
}

function encodeWav(samples, sampleRate) {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);
  const writeStr = (offset, str) => {
    for (let i = 0; i < str.length; i += 1) view.setUint8(offset + i, str.charCodeAt(i));
  };

  writeStr(0, "RIFF");
  view.setUint32(4, 36 + samples.length * 2, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // byte rate
  view.setUint16(32, 2, true); // block align
  view.setUint16(34, 16, true); // bits per sample
  writeStr(36, "data");
  view.setUint32(40, samples.length * 2, true);

  let offset = 44;
  for (let i = 0; i < samples.length; i += 1) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    offset += 2;
  }
  return new Blob([view], { type: "audio/wav" });
}

const QUIET_RMS_THRESHOLD = 0.004;

function computeRms(samples) {
  if (!samples || samples.length === 0) return 0;
  let sumSq = 0;
  for (let i = 0; i < samples.length; i += 1) {
    sumSq += samples[i] * samples[i];
  }
  return Math.sqrt(sumSq / samples.length);
}

export async function startWavRecorder() {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtx) {
    stream.getTracks().forEach((t) => t.stop());
    throw new Error("Audio recording is not supported in this browser.");
  }

  const ctx = new AudioCtx();
  if (ctx.state === "suspended") {
    try { await ctx.resume(); } catch {}
  }

  const source = ctx.createMediaStreamSource(stream);
  const processor = ctx.createScriptProcessor(4096, 1, 1);
  const chunks = [];
  const startedAt = Date.now();
  let stopped = false;

  processor.onaudioprocess = (event) => {
    if (stopped) return;
    const channelData = event.inputBuffer.getChannelData(0);
    chunks.push(new Float32Array(channelData));
  };

  source.connect(processor);
  processor.connect(ctx.destination);

  return {
    stop() {
      if (stopped) return { blob: new Blob([], { type: "audio/wav" }), mimeType: "audio/wav", durationMs: 0, rms: 0, isQuiet: true };
      stopped = true;
      const durationMs = Date.now() - startedAt;
      const inputRate = ctx.sampleRate || 44100;

      try { processor.disconnect(); } catch {}
      try { source.disconnect(); } catch {}
      stream.getTracks().forEach((t) => t.stop());
      ctx.close().catch(() => {});

      const totalLen = chunks.reduce((sum, c) => sum + c.length, 0);
      const merged = new Float32Array(totalLen);
      let pos = 0;
      for (const c of chunks) {
        merged.set(c, pos);
        pos += c.length;
      }
      const resampled = downsample(merged, inputRate, TARGET_SAMPLE_RATE);
      const rms = computeRms(resampled);
      const blob = encodeWav(resampled, TARGET_SAMPLE_RATE);
      return { blob, mimeType: "audio/wav", durationMs, rms, isQuiet: rms < QUIET_RMS_THRESHOLD };
    },
  };
}

export function bytesToBase64(uint8) {
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < uint8.length; i += chunk) {
    bin += String.fromCharCode(...uint8.subarray(i, i + chunk));
  }
  return btoa(bin);
}
