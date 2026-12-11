import { modes, type Message, type PublicQuiz, type RecordOverview } from '../shared/types.ts';

function plainText(text: string) {
  return text.replace(/```[\s\S]*?```/g, ' ').replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/<[^>]*>/g, ' ')
    .replace(/(^|\n)\s{0,3}(?:#{1,6}|>|[-*+]\s|\d+\.\s)/g, ' ')
    .replace(/[*_`~]/g, '').replace(/\s+/g, ' ').trim();
}

/** Project only public learning content; never include answers, citations, or execution traces. */
export function recordOverview(messages: Message[], quizzes: PublicQuiz[]): RecordOverview {
  const visible = messages.filter(message => !message.error && !message.graphTask);
  const excerpts = visible.map(message => ({ role: message.role, text: plainText(message.answer?.blocks.map(block => `${block.heading} ${block.text}`).join(' ') || message.text) }));
  const preview = excerpts.findLast(message => message.role === 'assistant' && message.text)?.text
    || excerpts.findLast(message => message.text)?.text || '';
  const used = new Set(visible.map(message => message.mode));
  if (quizzes.length) used.add('self-test');
  const questions = quizzes.flatMap(quiz => quiz.questions);
  const practice = { total: questions.length, answered: 0, unanswered: 0, grading: 0, pending: 0, failed: 0, graded: 0, uncertain: 0 };
  for (const question of questions) {
    if (question.submittedAnswer !== undefined) practice.answered++;
    if (question.status === 'graded' && question.feedback?.verdict === 'uncertain') practice.uncertain++;
    else practice[question.status]++;
  }
  const characters = Array.from(preview);
  return { preview: characters.slice(0, 160).join('') + (characters.length > 160 ? '…' : ''), modes: modes.filter(mode => used.has(mode)), messageCount: messages.length, practice };
}
