import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { AppError, readTtsKey, ttsConfig } from './config.ts';
import { eventData } from '../shared/event-stream.ts';
import type { SpeechEvent } from '../shared/speech.ts';

const retentionMs = 7 * 24 * 60 * 60 * 1000;
const style = '请用标准普通话，以清晰、温和、自然的授课语气朗读。语速适中，在段落之间适当停顿。忠实朗读原文，不增删、不解释。';
export type SpeechSynthesizer = (text: string, signal: AbortSignal, voice?: string) => Promise<Buffer>;
export type SpeechStreamSynthesizer = (text: string, signal: AbortSignal, voice?: string) => AsyncIterable<Buffer>;

export function isWav(bytes: Buffer): boolean {
  return bytes.length > 44 && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WAVE';
}
export function pcmWav(pcm: Buffer): Buffer {
  if (!pcm.length || pcm.length % 2) throw new AppError('TTS_AUDIO', '朗读服务返回的音频无法播放，请重试。', 502);
  const header = Buffer.alloc(44);
  header.write('RIFF'); header.writeUInt32LE(pcm.length + 36, 4); header.write('WAVEfmt ', 8);
  header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20); header.writeUInt16LE(1, 22);
  header.writeUInt32LE(24000, 24); header.writeUInt32LE(48000, 28); header.writeUInt16LE(2, 32); header.writeUInt16LE(16, 34);
  header.write('data', 36); header.writeUInt32LE(pcm.length, 40); return Buffer.concat([header, pcm]);
}
function providerError(error: unknown, signal: AbortSignal, timeout: AbortSignal): Error {
  if (signal.aborted) return new AppError('TTS_CANCELLED', '已停止朗读。', 499);
  if (timeout.aborted) return new AppError('TTS_TIMEOUT', '朗读生成超时，请稍后重试。', 504);
  if (error instanceof AppError) return error;
  return new AppError('TTS_CONNECTION', '无法连接朗读服务，请稍后重试。', 502);
}
async function requestMimo(text: string, voice: string, streaming: boolean, signal: AbortSignal) {
  const response = await fetch(`${ttsConfig.baseUrl.replace(/\/$/, '')}/chat/completions`, {
    method: 'POST', signal,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${readTtsKey()}` },
    body: JSON.stringify({ model: ttsConfig.model, messages: [{ role: 'user', content: style }, { role: 'assistant', content: text }],
      audio: { format: streaming ? 'pcm16' : 'wav', voice }, ...(streaming ? { stream: true } : {}) }),
  });
  if (!response.ok) {
    await response.body?.cancel();
    if ([401, 403].includes(response.status)) throw new AppError('TTS_AUTH', '朗读服务密钥无效或没有模型访问权限，请检查服务端配置。', 503);
    if (response.status === 402) throw new AppError('TTS_BALANCE', '朗读服务额度不足，请检查 MiMo 账户。', 503);
    if (response.status === 429) throw new AppError('TTS_RATE_LIMIT', '朗读服务暂时繁忙或额度受限，请稍后重试。', 429);
    throw new AppError('TTS_PROVIDER', '朗读服务暂时无法生成音频，请稍后重试。', 502);
  }
  return response;
}
function decodeAudio(encoded: unknown): Buffer {
  if (typeof encoded !== 'string' || !encoded.length || !/^[A-Za-z0-9+/=\s]+$/.test(encoded)) throw new AppError('TTS_AUDIO', '朗读服务没有返回有效音频，请重试。', 502);
  return Buffer.from(encoded, 'base64');
}
export async function synthesizeMimo(text: string, signal: AbortSignal, voice = ttsConfig.voice): Promise<Buffer> {
  const timeout = AbortSignal.timeout(ttsConfig.timeoutMs);
  try {
    const response = await requestMimo(text, voice, false, AbortSignal.any([signal, timeout]));
    const result = await response.json() as { choices?: { finish_reason?: string; message?: { audio?: { data?: string } } }[] };
    const choice = result.choices?.[0];
    if (choice?.finish_reason === 'length') throw new AppError('TTS_TRUNCATED', '这段朗读未能完整生成，请重试。', 502);
    const bytes = decodeAudio(choice?.message?.audio?.data);
    if (!isWav(bytes)) throw new AppError('TTS_AUDIO', '朗读服务返回的音频无法播放，请重试。', 502);
    return bytes;
  } catch (error) { throw providerError(error, signal, timeout); }
}
export async function* synthesizeMimoStream(text: string, signal: AbortSignal, voice = ttsConfig.voice): AsyncGenerator<Buffer> {
  const timeout = AbortSignal.timeout(ttsConfig.timeoutMs);
  try {
    const response = await requestMimo(text, voice, true, AbortSignal.any([signal, timeout]));
    if (!response.body) throw new AppError('TTS_AUDIO', '朗读服务没有返回音频流，请重试。', 502);
    let completed = false, bytes = 0;
    for await (const data of eventData(response.body)) {
      if (data === '[DONE]') { completed = true; break; }
      const event = JSON.parse(data);
      if (event.error) throw new AppError('TTS_PROVIDER', '朗读服务暂时无法生成音频，请稍后重试。', 502);
      const choice = event.choices?.[0];
      if (choice?.finish_reason === 'length') throw new AppError('TTS_TRUNCATED', '这段朗读未能完整生成，请重试。', 502);
      if (choice?.delta?.audio?.data) {
        const chunk = decodeAudio(choice.delta.audio.data); bytes += chunk.length;
        if (bytes > 64 * 1024 * 1024) throw new AppError('TTS_AUDIO', '这段朗读过长，请重试。', 502);
        yield chunk;
      }
    }
    if (!completed || !bytes || bytes % 2) throw new AppError('TTS_INCOMPLETE', '语音流已中断，请重新朗读。', 502);
  } catch (error) { throw providerError(error, signal, timeout); }
}

interface Pending {
  promise: Promise<Buffer>; controller: AbortController; users: number; streaming: boolean;
  chunks: Buffer[]; done: boolean; listeners: Set<() => void>;
}
export class SpeechService {
  private pending = new Map<string, Pending>();
  private cleanupTask?: Promise<void>;
  private timer: ReturnType<typeof setInterval>;
  constructor(private directory = ttsConfig.cacheDir, private synthesize: SpeechSynthesizer = synthesizeMimo,
    private synthesizeStream: SpeechStreamSynthesizer = synthesizeMimoStream) {
    void this.cleanup().catch(() => {});
    this.timer = setInterval(() => { void this.cleanup().catch(() => {}); }, 60 * 60 * 1000); this.timer.unref();
  }
  close() { clearInterval(this.timer); for (const job of this.pending.values()) job.controller.abort(); }
  cleanup(): Promise<void> {
    return this.cleanupTask ??= (async () => {
      await mkdir(this.directory, { recursive: true });
      const files = await readdir(this.directory);
      await Promise.all(files.filter(f => /^[a-f0-9]{64}\.wav$/.test(f) || /^[a-f0-9]{64}\.[a-f0-9-]+\.tmp$/.test(f)).map(async file => {
        const filename = path.join(this.directory, file);
        try { if (Date.now() - (await stat(filename)).mtimeMs >= retentionMs) await rm(filename, { force: true }); } catch { /* Cache replaced concurrently. */ }
      }));
    })().finally(() => { this.cleanupTask = undefined; });
  }
  private key(text: string, voice: string) { return createHash('sha256').update(JSON.stringify([ttsConfig.baseUrl, ttsConfig.model, voice, style, text])).digest('hex'); }
  private async cached(key: string): Promise<Buffer | undefined> {
    const filename = path.join(this.directory, `${key}.wav`);
    try {
      if (Date.now() - (await stat(filename)).mtimeMs < retentionMs) { const bytes = await readFile(filename); if (isWav(bytes)) return bytes; }
    } catch { /* Cache miss; regenerate. */ }
  }
  private acquire(text: string, voice: string, streaming: boolean) {
    const key = this.key(text, voice);
    let job = this.pending.get(key);
    if (!job) {
      if (this.pending.size >= 2) throw new AppError('TTS_BUSY', '已有朗读正在生成，请稍后重试。', 429);
      job = { controller: new AbortController(), users: 0, streaming, chunks: [], done: false, listeners: new Set(), promise: undefined! };
      this.pending.set(key, job);
      const current = job;
      job.promise = this.generate(text, voice, key, job).finally(() => {
        current.done = true; current.listeners.forEach(wake => wake());
        if (this.pending.get(key) === current) this.pending.delete(key);
      });
      void job.promise.catch(() => {});
    }
    job.users++;
    const current = job;
    return { job, release: () => {
      current.users--;
      if (!current.users && !current.done) { if (this.pending.get(key) === current) this.pending.delete(key); current.controller.abort(); }
    } };
  }
  private wait(job: Pending, signal: AbortSignal, complete = false): Promise<void> {
    return new Promise((resolve, reject) => {
      const clean = () => { job.listeners.delete(wake); signal.removeEventListener('abort', abort); };
      const wake = () => { clean(); resolve(); };
      const abort = () => { clean(); reject(new AppError('TTS_CANCELLED', '已停止朗读。', 499)); };
      signal.addEventListener('abort', abort, { once: true });
      if (signal.aborted) { abort(); return; }
      if (complete) void job.promise.then(wake, wake); else job.listeners.add(wake);
      if (job.done) wake();
    });
  }
  async audio(text: string, signal: AbortSignal, voice = ttsConfig.voice): Promise<Buffer> {
    signal.throwIfAborted(); const cached = await this.cached(this.key(text, voice)); signal.throwIfAborted();
    if (cached) return cached;
    const { job, release } = this.acquire(text, voice, false);
    try { await this.wait(job, signal, true); signal.throwIfAborted(); return await job.promise; } finally { release(); }
  }
  async *stream(text: string, signal: AbortSignal, voice = ttsConfig.voice): AsyncGenerator<SpeechEvent> {
    signal.throwIfAborted(); const cached = await this.cached(this.key(text, voice)); signal.throwIfAborted();
    if (cached) { yield { type: 'cached', data: cached.toString('base64') }; return; }
    const { job, release } = this.acquire(text, voice, true);
    try {
      if (!job.streaming) { await this.wait(job, signal, true); signal.throwIfAborted(); yield { type: 'cached', data: (await job.promise).toString('base64') }; return; }
      let index = 0;
      while (true) {
        signal.throwIfAborted();
        while (index < job.chunks.length) { signal.throwIfAborted(); yield { type: 'audio', data: job.chunks[index++].toString('base64') }; }
        if (job.done) { await job.promise; return; }
        await this.wait(job, signal);
      }
    } finally { release(); }
  }
  private async generate(text: string, voice: string, key: string, job: Pending): Promise<Buffer> {
    const signal = job.controller.signal;
    let bytes: Buffer;
    if (job.streaming) {
      for await (const chunk of this.synthesizeStream(text, signal, voice)) {
        signal.throwIfAborted(); job.chunks.push(chunk); job.listeners.forEach(wake => wake());
      }
      bytes = pcmWav(Buffer.concat(job.chunks));
    } else bytes = await this.synthesize(text, signal, voice);
    signal.throwIfAborted();
    if (!isWav(bytes)) throw new AppError('TTS_AUDIO', '朗读服务返回的音频无法播放，请重试。', 502);
    await mkdir(this.directory, { recursive: true });
    const temporary = path.join(this.directory, `${key}.${randomUUID()}.tmp`);
    try { await writeFile(temporary, bytes); signal.throwIfAborted(); await rename(temporary, path.join(this.directory, `${key}.wav`)); }
    finally { await rm(temporary, { force: true }); }
    return bytes;
  }
}
