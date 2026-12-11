export interface AssistantContext { moduleId: string; section?: string; topic?: string }
export interface AssistantMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  status: 'complete' | 'generating' | 'stopped' | 'error';
  createdAt: string;
  contextLabel?: string;
}
export interface AssistantDetail { id: string; messages: AssistantMessage[]; busy: boolean }
export type AssistantEvent =
  | { type: 'delta'; text: string }
  | { type: 'complete'; detail: AssistantDetail }
  | { type: 'error'; message: string; detail: AssistantDetail };
