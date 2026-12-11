import type { SessionDetail } from './types.ts';

export interface SpeechTarget { kind: 'message' | 'feedback'; id: string }
export interface SpeechManifest { parts: number; voice: string }
export const speechVoices = ['茉莉', '冰糖', '苏打', '白桦'] as const;
export type SpeechVoice = typeof speechVoices[number];
export type SpeechEvent = { type: 'audio' | 'cached'; data: string }
  | { type: 'complete' } | { type: 'error'; message: string };

/** Only public, published teaching content can become speech. Never accept client text. */
export function speechText(detail: SessionDetail, target: SpeechTarget): string {
  let paragraphs: (string | undefined)[] = [];
  if (target.kind === 'message') {
    const message = detail.messages.find(m => m.id === target.id);
    if (!message || message.role !== 'assistant' || message.error || message.quizId || message.graphTask) return '';
    const answer = message.answer;
    if (answer) paragraphs = [answer.title, ...answer.blocks.flatMap(b => [b.heading, b.text]), answer.notice, answer.checkQuestion];
    if (message.inquiry) paragraphs = [message.inquiry.goal, message.inquiry.acknowledgement, message.inquiry.notice, message.inquiry.question];
  } else {
    const question = detail.quizzes.flatMap(q => q.questions).find(q => q.id === target.id);
    if (question?.status !== 'graded' || !question.feedback) return '';
    const f = question.feedback;
    const label = { correct: '本题回答正确', partial: '已理解一部分，继续完善', incorrect: '一起看看这道题', uncertain: '需要进一步确认思路' }[f.verdict];
    paragraphs = [label, `得分：${Math.round(f.score * 100)}分。`,
      question.expectedAnswer && `参考答案：${question.expectedAnswer}`, question.explanation,
      ...f.blocks.flatMap(b => [b.heading, b.text]),
      f.possibleCause && `可能原因：${f.possibleCause}`, f.followUp && `想一想：${f.followUp}`,
      f.nextPractice && `接下来：${f.nextPractice}`];
  }
  return plainSpeech(paragraphs.filter(Boolean).join('\n\n'));
}

export function plainSpeech(text: string): string {
  return text
    .replace(/```[^\n]*\n([\s\S]*?)```/g, '$1')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/<\/?[a-z][^>]*>/gi, '')
    .replace(/^\s{0,3}(?:#{1,6}\s+|>\s*|[-*+]\s+|\d+[.)]\s+)/gm, '')
    .replace(/\*\*([^*]+)\*\*|__([^_]+)__/g, '$1$2')
    .replace(/\*([^*\n]+)\*|_([^_\n]+)_/g, '$1$2')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/^\s*\|?[\s:|-]+\|[\s:|-]*$/gm, '')
    .replace(/\s*\|\s*/g, '，')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ')
    .replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
}

/** Bound each provider call; prefer paragraph/sentence boundaries without dropping text. */
export function splitSpeech(text: string, limit = 1200): string[] {
  const chars = Array.from(text.trim()), parts: string[] = [];
  for (let start = 0; start < chars.length;) {
    let end = Math.min(start + limit, chars.length);
    if (end < chars.length) {
      for (let i = end - 1; i >= start + Math.floor(limit / 2); i--) {
        if (/[\n。！？；!?;]/.test(chars[i])) { end = i + 1; break; }
      }
    }
    const part = chars.slice(start, end).join('').trim();
    if (part) parts.push(part);
    start = end;
  }
  return parts;
}
