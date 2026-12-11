import type { LearningEvent, SessionDetail, Trace } from '../shared/types';

let clientAccountId: string | undefined;
const inFlight = new Map<string, Promise<unknown>>();
export function setClientAccountId(id: string | undefined) { if (id !== clientAccountId) inFlight.clear(); clientAccountId = id; }
export function accountHeaders(): Record<string, string> { return clientAccountId ? { 'X-MindSprout-User': clientAccountId } : {}; }

export class ApiError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}
export function checkAccess(response: Response) {
  if (typeof window !== 'undefined' && response.status === 401 && !new URL(response.url, window.location.href).pathname.startsWith('/api/auth/'))
    window.dispatchEvent(new Event('mindsprout-access-expired'));
}
export function api<T>(url: string, data?: unknown, options?: { signal?: AbortSignal }): Promise<T> {
  // Share overlapping GETs, never settled data or an abortable caller's lifecycle.
  if (data !== undefined) inFlight.clear();
  const key = data === undefined && !options?.signal ? JSON.stringify([clientAccountId, url]) : undefined;
  if (key && inFlight.has(key)) return inFlight.get(key) as Promise<T>;
  const pending = request<T>(url, data, options).finally(() => {
    if (data !== undefined) inFlight.clear();
    if (key && inFlight.get(key) === pending) inFlight.delete(key);
  });
  if (key) inFlight.set(key, pending);
  return pending;
}
async function request<T>(url: string, data?: unknown, options?: { signal?: AbortSignal }): Promise<T> {
  const response = await fetch(url, { method: data === undefined ? 'GET' : 'POST',
    headers: { ...(/\/api\/auth\/(session|login|register|setup|guest)$/.test(url) ? {} : accountHeaders()), ...(data === undefined ? {} : { 'Content-Type': 'application/json' }) },
    body: data === undefined ? undefined : JSON.stringify(data), signal: options?.signal });
  const result = await response.json();
  checkAccess(response);
  if (!response.ok) throw new ApiError(result.error?.message || '请求未能完成，请稍后重试。', response.status);
  return result;
}

export async function streamLearning(url: string, data: unknown, onEvent: (event: LearningEvent) => void,
  signal?: AbortSignal): Promise<{ detail: SessionDetail; trace?: Trace }> {
  const response = await fetch(url, { method: 'POST', headers: { ...accountHeaders(), 'Content-Type': 'application/json', Accept: 'text/event-stream' }, body: JSON.stringify(data), signal });
  checkAccess(response);
  if (!response.ok) {
    const body = await response.json();
    throw new Error(body.error?.message || '请求未能完成，请稍后重试。');
  }
  if (!response.body) throw new Error('浏览器未能建立实时连接，请重试。');
  const reader = response.body.getReader(), decoder = new TextDecoder();
  let buffer = '', completed: { detail: SessionDetail; trace?: Trace } | undefined;
  try {
    while (true) {
      const { value, done } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      let end: number;
      while ((end = buffer.indexOf('\n\n')) !== -1) {
        const frame = buffer.slice(0, end); buffer = buffer.slice(end + 2);
        const payload = frame.split('\n').filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n');
        if (!payload) continue;
        const event = JSON.parse(payload) as LearningEvent;
        onEvent(event);
        if (event.type === 'error') throw new Error(event.message);
        if (event.type === 'complete') completed = event;
      }
      if (completed) return completed;
      if (done) break;
    }
    throw new Error('实时连接已中断，请重试；已有学习记录会自动恢复。');
  } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
}
