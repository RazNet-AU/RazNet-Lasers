export interface Waveform { peaks: Float32Array; duration: number }

export function computePeaks(buf: AudioBuffer, buckets: number): Waveform {
  const ch = buf.getChannelData(0);
  const ch2 = buf.numberOfChannels > 1 ? buf.getChannelData(1) : null;
  const peaks = new Float32Array(buckets);
  const step = Math.max(1, Math.floor(ch.length / buckets));
  for (let i = 0; i < buckets; i++) {
    let m = 0;
    const s = i * step, e = Math.min(ch.length, s + step);
    for (let j = s; j < e; j += 4) {
      const v = Math.abs(ch[j]) + (ch2 ? Math.abs(ch2[j]) : 0);
      if (v > m) m = v;
    }
    peaks[i] = Math.min(1, ch2 ? m / 2 : m);
  }
  return { peaks, duration: buf.duration };
}
