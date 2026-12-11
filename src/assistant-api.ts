import type { AssistantDetail, AssistantEvent } from '../shared/assistant';
import { checkAccess, accountHeaders } from './api';

export class AssistantApiError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}
export async function assistantApi<T>(url: string, data?: unknown, signal?: AbortSignal): Promise<T> {
  const response = await fetch('/api/assistant' + url, { method: data === undefined ? 'GET' : 'POST',
    headers: { ...accountHeaders(), ...(data === undefined ? {} : { 'Content-Type': 'application/json' }) },
    body: data === undefined ? undefined : JSON.stringify(data), signal });
  const result = await response.json();
  checkAccess(response);
  if (!response.ok) throw new AssistantApiError(result.error?.message || '暂时连接不上小芽，请稍后再试。', response.status);
  return result;
}
export async function streamAssistant(id: string, data: unknown, onEvent: (event: AssistantEvent) => void, signal: AbortSignal) {
  const response = await fetch(`/api/assistant/sessions/${id}/messages`, { method: 'POST',
    headers: { ...accountHeaders(), 'Content-Type': 'application/json', Accept: 'text/event-stream' }, body: JSON.stringify(data), signal });
  checkAccess(response);
  if (!response.ok) {
    const body = await response.json();
    throw new AssistantApiError(body.error?.message || '小芽暂时没有连上，请再试一次。', response.status);
  }
  if (!response.body) throw new Error('没有建立聊天连接，请再试一次。');
  const reader = response.body.getReader(), decoder = new TextDecoder();
  let buffer = '', result: AssistantDetail | undefined;
  try {
    while (true) {
      const { value, done } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      let end: number;
      while ((end = buffer.indexOf('\n\n')) >= 0) {
        const frame = buffer.slice(0, end); buffer = buffer.slice(end + 2);
        const payload = frame.split('\n').filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n');
        if (!payload) continue;
        const event = JSON.parse(payload) as AssistantEvent;
        onEvent(event);
        if (event.type === 'error') throw new Error(event.message);
        if (event.type === 'complete') result = event.detail;
      }
      if (done) break;
    }
    if (!result) throw new Error('聊天连接中断，已收到的内容会为你保留。');
    return result;
  } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
}
