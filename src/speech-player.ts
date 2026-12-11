import type { SpeechEvent, SpeechManifest, SpeechTarget, SpeechVoice } from '../shared/speech';
import { eventData } from '../shared/event-stream';
import { PcmPlayer } from './pcm-player';
import { accountHeaders, checkAccess } from './api';

export type SpeechSelection = SpeechTarget & { sessionId: string };
export interface SpeechState {
  target?: SpeechSelection; status: 'idle' | 'loading' | 'playing' | 'paused' | 'ended' | 'error';
  part: number; total: number; rate: number; message: string;
}
export const initialSpeechState: SpeechState = { status: 'idle', part: 0, total: 0, rate: 1, message: '' };
export function sameSpeech(a: SpeechSelection | undefined, b: SpeechSelection): boolean {
  return a?.sessionId === b.sessionId && a.kind === b.kind && a.id === b.id;
}

export class SpeechPlayer {
  state: SpeechState = { ...initialSpeechState };
  private controller?: AbortController;
  private audio?: HTMLAudioElement;
  private url?: string;
  private pcm?: PcmPlayer;
  private options: { voice: SpeechVoice; streaming: boolean } = { voice: '茉莉', streaming: true };
  constructor(private changed: (state: SpeechState) => void, private audioFactory = () => new Audio()) {}
  private update(patch: Partial<SpeechState>) { this.state = { ...this.state, ...patch }; this.changed(this.state); }
  stop() {
    this.controller?.abort(); this.controller = undefined;
    this.pcm?.stop(); this.pcm = undefined;
    this.pcmActive = false;
    if (this.audio) { this.audio.pause(); this.audio.removeAttribute('src'); this.audio.load(); this.audio = undefined; }
    if (this.url) { URL.revokeObjectURL(this.url); this.url = undefined; }
    this.update({ status: 'idle', target: undefined, part: 0, total: 0, message: '' });
  }
  setRate(rate: number) {
    if (![0.75, 1, 1.25, 1.5, 2].includes(rate)) return;
    if (this.audio) this.audio.playbackRate = rate;
    this.pcm?.setRate(rate);
    this.update({ rate });
  }
  pause() {
    if (this.state.status !== 'playing') return;
    if (this.pcmActive) this.pcm?.pause(); else this.audio?.pause(); this.update({ status: 'paused' });
  }
  configure(options: { voice: SpeechVoice; streaming: boolean }) { this.options = { ...options }; }
  async resume() {
    const audio = this.audio, signal = this.controller?.signal;
    if (!audio || !signal || signal.aborted) return;
    try { if (this.pcmActive) await this.pcm?.resume(); else await audio.play(); if (!signal.aborted) this.update({ status: 'playing', message: '' }); }
    catch { if (!signal.aborted) this.update({ status: 'paused', message: '浏览器暂未允许播放，请再次点击继续朗读。' }); }
  }
  async start(target: SpeechSelection) {
    this.stop();
    const options = { ...this.options };
    const controller = new AbortController(), signal = controller.signal;
    this.controller = controller;
    this.update({ target, status: 'loading' });
    const endpoint = `/api/sessions/${encodeURIComponent(target.sessionId)}/speech`;
    const requestTarget: SpeechTarget = { kind: target.kind, id: target.id };
    const post = async (url: string, body: unknown) => {
      const response = await fetch(url, { method: 'POST', headers: { ...accountHeaders(), 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal });
      checkAccess(response);
      if (!response.ok) {
        const result = await response.json().catch(() => ({}));
        throw new Error(result.error?.message || '朗读生成失败，请重试。');
      }
      return response;
    };
    try {
      this.audio = this.audioFactory();
      if (options.streaming) this.pcm = new PcmPlayer(this.state.rate, status => { if (!signal.aborted) this.update({ status }); });
      const manifest: SpeechManifest = await (await post(endpoint, { target: requestTarget, voice: options.voice })).json();
      signal.throwIfAborted();
      if (!Number.isInteger(manifest.parts) || manifest.parts < 1) throw new Error('没有可朗读的内容。');
      this.update({ total: manifest.parts });
      if (options.streaming) {
        for (let part = 0; part < manifest.parts; part++) {
          this.update({ part: part + 1, status: 'loading', message: '' });
          const response = await post(`${endpoint}/audio`, { target: requestTarget, part, voice: options.voice, streaming: true });
          if (!response.body) throw new Error('浏览器无法读取音频流，请关闭流式输出后重试。');
          let completed = false, received = false;
          for await (const data of eventData(response.body)) {
            signal.throwIfAborted();
            const event = JSON.parse(data) as SpeechEvent;
            if (event.type === 'error') throw new Error(event.message);
            if (event.type === 'complete') { completed = true; break; }
            const bytes = Uint8Array.from(atob(event.data), char => char.charCodeAt(0));
            received = true;
            if (event.type === 'audio') { this.pcmActive = true; this.pcm!.append(bytes); }
            else {
              this.pcmActive = false;
              this.url = URL.createObjectURL(new Blob([bytes], { type: 'audio/wav' }));
              this.audio!.src = this.url; this.audio!.playbackRate = this.state.rate;
              await this.playSegment(this.audio!, signal); signal.throwIfAborted();
              URL.revokeObjectURL(this.url); this.url = undefined;
            }
          }
          if (!completed || !received) throw new Error('语音流已中断，请重新朗读。');
          await this.pcm!.finish(); signal.throwIfAborted();
        }
        this.pcm?.stop(); this.pcm = undefined; this.pcmActive = false;
        this.update({ status: 'ended', message: '' }); return;
      }
      // Capture prefetch failures immediately; report them when their segment is reached.
      const fetchPart = (part: number) => post(`${endpoint}/audio`, { target: requestTarget, part, voice: options.voice, streaming: false }).then(r => r.blob())
        .then(blob => ({ blob, error: undefined }), error => ({ blob: undefined, error }));
      let next = fetchPart(0);
      for (let part = 0; part < manifest.parts; part++) {
        this.update({ part: part + 1, status: 'loading', message: '' });
        const result = await next; signal.throwIfAborted();
        if (result.error) throw result.error;
        if (!result.blob?.size) throw new Error('这段音频为空，请重试朗读。');
        this.url = URL.createObjectURL(result.blob);
        const audio = this.audio!;
        audio.src = this.url; audio.playbackRate = this.state.rate;
        if (part + 1 < manifest.parts) next = fetchPart(part + 1);
        await this.playSegment(audio, signal);
        signal.throwIfAborted();
        URL.revokeObjectURL(this.url); this.url = undefined;
      }
      signal.throwIfAborted();
      this.update({ status: 'ended', message: '' });
    } catch (error) {
      if (signal.aborted) return;
      controller.abort(); this.pcm?.stop(); this.pcm = undefined; this.audio?.pause();
      if (this.url) { URL.revokeObjectURL(this.url); this.url = undefined; }
      this.update({ status: 'error', message: error instanceof Error ? error.message : '朗读未能完成，请重试。' });
    }
  }
  private pcmActive = false;
  private async playSegment(audio: HTMLAudioElement, signal: AbortSignal) {
    await new Promise<void>((resolve, reject) => {
      const clean = () => { audio.removeEventListener('ended', ended); audio.removeEventListener('error', error); signal.removeEventListener('abort', abort); };
      const ended = () => { clean(); resolve(); };
      const error = () => { clean(); reject(new Error('音频无法播放，请重试朗读。')); };
      const abort = () => { clean(); reject(new DOMException('Stopped', 'AbortError')); };
      audio.addEventListener('ended', ended, { once: true }); audio.addEventListener('error', error, { once: true });
      signal.addEventListener('abort', abort, { once: true });
      if (signal.aborted) { abort(); return; }
      void audio.play().then(() => {
        if (!signal.aborted) this.update({ status: 'playing', message: '' });
      }).catch(reason => {
        if (signal.aborted) return;
        if (reason?.name === 'NotAllowedError') this.update({ status: 'paused', message: '浏览器阻止了自动播放，请点击继续朗读。' });
        else error();
      });
    });
  }
}
