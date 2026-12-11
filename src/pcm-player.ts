interface Segment { buffer: AudioBuffer; offset: number; start: number; source?: AudioBufferSourceNode }

/** Schedule arriving 24kHz PCM16 mono chunks on one audio clock. */
export class PcmPlayer {
  private context: AudioContext;
  private segments: Segment[] = [];
  private tail = 0;
  private byte?: number;
  private rate: number;
  private finished = false;
  private stopped = false;
  private paused = false;
  private resolve?: () => void;
  private reject?: (error: Error) => void;
  constructor(rate: number, private status: (status: 'loading' | 'playing' | 'paused') => void) {
    this.rate = rate;
    this.context = new AudioContext();
    // Start within the user's click where possible; blocked contexts remain resumable.
    void this.context.resume().catch(() => {});
  }
  append(bytes: Uint8Array) {
    if (this.stopped) return;
    this.finished = false;
    if (this.byte !== undefined) { const merged = new Uint8Array(bytes.length + 1); merged[0] = this.byte; merged.set(bytes, 1); bytes = merged; this.byte = undefined; }
    if (bytes.length % 2) { this.byte = bytes[bytes.length - 1]; bytes = bytes.subarray(0, bytes.length - 1); }
    if (!bytes.length) return;
    const buffer = this.context.createBuffer(1, bytes.length / 2, 24000), channel = buffer.getChannelData(0);
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    for (let i = 0; i < channel.length; i++) channel[i] = view.getInt16(i * 2, true) / 32768;
    const segment: Segment = { buffer, offset: 0, start: 0 };
    this.segments.push(segment); this.schedule(segment);
    this.status(!this.paused && this.context.state === 'running' ? 'playing' : 'paused');
  }
  private schedule(segment: Segment) {
    const source = this.context.createBufferSource(); source.buffer = segment.buffer; source.playbackRate.value = this.rate;
    source.connect(this.context.destination); segment.source = source;
    segment.start = Math.max(this.context.currentTime + 0.025, this.tail);
    this.tail = segment.start + (segment.buffer.duration - segment.offset) / this.rate;
    source.onended = () => {
      source.disconnect();
      if (segment.source !== source || this.stopped) return;
      this.segments = this.segments.filter(item => item !== segment);
      if (!this.segments.length) { if (this.finished) this.resolve?.(); else this.status(this.paused ? 'paused' : 'loading'); }
    };
    source.start(segment.start, segment.offset);
  }
  pause() {
    if (this.stopped) return;
    this.paused = true; void this.context.suspend().catch(() => {}); this.status('paused');
  }
  async resume() {
    await this.context.resume();
    this.paused = false;
    if (!this.stopped) this.status(this.segments.length ? 'playing' : 'loading');
  }
  setRate(rate: number) {
    const now = this.context.currentTime, previous = this.rate;
    this.rate = rate; this.tail = now;
    const remaining: Segment[] = [];
    for (const item of this.segments) {
      item.offset += Math.max(0, now - item.start) * previous;
      const source = item.source; item.source = undefined; source?.stop(); source?.disconnect();
      if (item.offset < item.buffer.duration) remaining.push(item);
    }
    this.segments = remaining;
    for (const item of remaining) this.schedule(item);
    if (!remaining.length && this.finished) this.resolve?.();
  }
  async finish() {
    if (this.byte !== undefined) throw new Error('语音流不完整，请重新朗读。');
    this.finished = true;
    if (this.stopped) throw new DOMException('Stopped', 'AbortError');
    if (this.segments.length) {
      try { await new Promise<void>((resolve, reject) => { this.resolve = resolve; this.reject = reject; }); }
      finally { this.resolve = undefined; this.reject = undefined; }
    }
  }
  stop() {
    if (this.stopped) return;
    this.stopped = true;
    for (const item of this.segments) { item.source?.stop(); item.source?.disconnect(); }
    this.segments = []; this.reject?.(new DOMException('Stopped', 'AbortError'));
    void this.context.close().catch(() => {});
  }
}
