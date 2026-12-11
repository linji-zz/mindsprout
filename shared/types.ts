import { z } from 'zod';

export const modes = ['course-qa', 'step-by-step', 'key-points', 'self-test', 'error-diagnosis', 'socratic'] as const;
export type Mode = typeof modes[number];
export const modeLabels: Record<Mode, string> = {
  'course-qa': '课程答疑', 'step-by-step': '分步讲解', 'key-points': '重点梳理',
  'self-test': '自测练习', 'error-diagnosis': '错因诊断', 'socratic': '启思对话',
};
export const skillLabels = { ...modeLabels, 'knowledge-graph': '知识图谱' };
export const citationSchema = z.object({ sourceId: z.string(), quote: z.string().min(8).max(500) });
export const inquiryStages = ['assess', 'probe', 'transfer', 'summarize', 'completed'] as const;
export const inquiryStageLabels: Record<typeof inquiryStages[number], string> = {
  assess: '说说你的理解', probe: '追问关键原因', transfer: '试试变式问题', summarize: '用自己的话总结', completed: '本次探究完成',
};
export const inquirySchema = z.object({
  kind: z.literal('inquiry'), goal: z.string().trim().min(1).max(160),
  stage: z.enum(inquiryStages).describe('新探究为assess；之后每轮仅停留或前进一个阶段，依据不足保持原阶段。'), insufficient: z.boolean(),
  acknowledgement: z.string().trim().max(40).describe('仅简短承接学习过程，不给知识结论或提示。'),
  question: z.string().trim().max(120).describe('一个简短问题，以问号结尾；不先讲教材结论，不在问句里提供目标答案。'),
  learnerQuote: z.string().max(1500).describe('仅当stage比已保存阶段前进一阶段时，填写本轮回答的逐字连续原话；保持原阶段、新探究、依据不足时必须是空字符串。'),
  reflection: z.object({
    quote: z.string().trim().min(1).max(1500).describe('本轮学习者表达想法的逐字连续原话；不代写结论。'),
    kind: z.enum(['view', 'reason', 'hypothesis', 'application', 'summary', 'question']),
    revisesMessageId: z.string().optional().describe('仅当本轮明确修正了此前自己的看法时，填写提供的旧作答消息ID；否则省略。'),
  }).optional().describe('有实际知识表达时记录个人探索节点；不知道、索要答案或新探究请求不记录。'),
  citations: z.array(citationSchema).max(4),
  notice: z.string().trim().max(300).optional(),
}).superRefine((value, ctx) => {
  if (value.insufficient ? value.citations.length > 0 || !value.notice : value.citations.length === 0)
    ctx.addIssue({ code: 'custom', message: '依据充分时需要教材引用；依据不足时引用为空并说明具体缺口。' });
  const questions = value.question.match(/[？?]/g)?.length || 0;
  if ((value.stage !== 'completed' && questions !== 1) || questions > 1)
    ctx.addIssue({ code: 'custom', message: '每轮只提出一个以问号结尾的核心问题。' });
  if (value.question && !/[？?]$/.test(value.question))
    ctx.addIssue({ code: 'custom', message: 'question仅填写一个问题，以问号结尾。' });
});
export type Inquiry = z.infer<typeof inquirySchema>;
export interface InquiryState {
  goal: string; stage: Inquiry['stage']; pendingQuestion: string; turn: number; completedCount: number;
  milestones: { reasoning?: string; transfer?: string; summary?: string };
}
export const blockSchema = z.object({ heading: z.string(), text: z.string().min(1), citations: z.array(citationSchema).min(1) });
export const answerSchema = z.object({
  kind: z.literal('answer'), title: z.string(), insufficient: z.boolean(),
  blocks: z.array(blockSchema).max(12),
  notice: z.string().optional(), checkQuestion: z.string().optional(),
  stepAction: z.enum(['start', 'stay', 'advance']).optional(),
}).refine(x => x.insufficient ? x.blocks.length === 0 && Boolean(x.notice) : x.blocks.length > 0,
  '依据不足时blocks必须为空并用notice说明；有教学内容时必须附带有证据的内容块');
export const questionSchema = z.object({
  type: z.enum(['single', 'short']), topic: z.string(), prompt: z.string().min(5),
  options: z.object({ A: z.string(), B: z.string(), C: z.string(), D: z.string() }).optional(),
  answer: z.string().min(1), rubric: z.array(z.string()).min(1), explanation: z.string(),
  citations: z.array(citationSchema).min(1),
}).refine(x => x.type !== 'single' || (x.options && /^[ABCD]$/.test(x.answer)), '单选题需要四个选项与唯一选项答案');
export const quizSchema = z.object({
  kind: z.literal('quiz'), title: z.string(), questions: z.array(questionSchema).length(5),
}).refine(x => x.questions.some(q => q.type === 'short') && x.questions.some(q => q.type === 'single'), '自测必须包含单选和简答');
export const feedbackSchema = z.object({
  kind: z.literal('feedback'), verdict: z.enum(['correct', 'partial', 'incorrect', 'uncertain']),
  score: z.number().min(0).max(1), blocks: z.array(blockSchema).min(1).max(8),
  possibleCause: z.string(), followUp: z.string(), nextPractice: z.string(),
});
export type Citation = z.infer<typeof citationSchema>;
export type Answer = z.infer<typeof answerSchema>;
export type PrivateQuestion = z.infer<typeof questionSchema>;
export type Feedback = z.infer<typeof feedbackSchema>;
export interface Source extends Citation {
  pdfPage: number; printedPage: string; section: string; title: string; edition: string;
  bbox?: number[]; pageWidth?: number; pageHeight?: number;
  reviewVersionId?: string;
  contentKind?: string;
}
export interface ActivityStep {
  id: string; kind: 'skill' | 'tool' | 'check'; name: string;
  status: 'running' | 'completed' | 'failed'; startedAt: number; durationMs?: number;
}
export interface AnswerDraft {
  title: string; blocks: { heading: string; text: string }[]; notice?: string; checkQuestion?: string;
}
export type ThinkingStatus = 'waiting' | 'thinking' | 'answering' | 'completed' | 'stopped' | 'failed';
export interface ThinkingSegment {
  id: string; attempt: number; startedAt: number; text: string;
  status: 'running' | 'completed' | 'stopped' | 'failed'; durationMs?: number;
}
export interface ModelThinking {
  enabled: boolean; status: ThinkingStatus; segments: ThinkingSegment[]; withheld?: boolean;
}
export type ThinkingProgress =
  | { type: 'thinking-status'; enabled: boolean; status: ThinkingStatus; withheld?: boolean }
  | { type: 'thinking'; segment: Omit<ThinkingSegment, 'text'>; delta: string };
export type AgentProgress =
  | ThinkingProgress
  | { type: 'step'; step: ActivityStep }
  | { type: 'draft'; answer: AnswerDraft }
  | { type: 'reset'; reason: 'generating' | 'repairing' }
  | { type: 'verifying' };
export interface RunOptions { onProgress?: (event: AgentProgress) => void; signal?: AbortSignal; thinking?: boolean }
export type LearningEvent = AgentProgress
  | { type: 'complete'; detail: SessionDetail; trace?: Trace }
  | { type: 'error'; message: string; code: string };
export interface Trace { skill: Mode | 'knowledge-graph'; tools: string[]; evidenceIds: string[]; durationMs: number; steps?: ActivityStep[]; thinking?: ModelThinking }
export interface PublicQuestion {
  id: string; position: number; type: 'single' | 'short'; topic: string; prompt: string;
  options?: { A: string; B: string; C: string; D: string };
  status: 'unanswered' | 'pending' | 'grading' | 'graded' | 'failed';
  submittedAnswer?: string; feedback?: Feedback; sources?: Source[];
  trace?: Trace;
  expectedAnswer?: string; explanation?: string;
}
export interface PublicQuiz { id: string; title: string; questions: PublicQuestion[]; createdAt: string }
export interface Message {
  id: string; role: 'user' | 'assistant'; mode: Mode; text: string; createdAt: string;
  answer?: Answer; inquiry?: Inquiry; sources?: Source[]; trace?: Trace; quizId?: string; error?: boolean;
  graphTask?: { jobId: string; moduleId: string };
}
export interface RecordOverview {
  preview: string; modes: Mode[]; messageCount: number;
  practice: { total: number; answered: number; unanswered: number; grading: number; pending: number; failed: number; graded: number; uncertain: number };
}
export interface LearningSession {
  id: string; title: string; topic: string; mode: Mode; step: number; moduleId: string;
  section?: string;
  inquiry?: InquiryState;
  unfinished?: number;
  overview?: RecordOverview;
  createdAt: string; updatedAt: string;
}
export interface SessionDetail { session: LearningSession; messages: Message[]; quizzes: PublicQuiz[]; explorations?: import('./exploration.ts').ExplorationGraph[] }
export interface CourseInfo {
  title: string; authors: string; edition: string; isbn: string; sha256: string;
  module: CourseModule;
  modules?: CourseModule[];
  allIssues?: CourseInfo['issues'];
  issues: { id: string; pdfPage: number; printedPage: string; kind: string; message: string }[];
}
export interface CourseModule {
  id: string; title: string; chapter: string; pdfPages: number[]; sections: string[];
  summary?: string; topics?: { section: string; names: string[]; sourceIds: string[] }[];
  importedAt?: string; importTrace?: { skill: string; tools: string[]; durationMs: number };
}
export interface ChapterReading {
  module: CourseModule;
  pages: { pdfPage: number; printedPage: string }[];
}
export interface TextbookReading {
  modules: CourseModule[];
  pages: ChapterReading['pages'];
}
export interface CatalogChapter extends CourseModule { order: number; printedPages: number[] }
export interface ImportJob {
  id: string; moduleId: string; title: string;
  status: 'queued' | 'extracting' | 'reviewing' | 'validating' | 'completed' | 'failed';
  message: string; createdAt: string; updatedAt: string;
  chunks?: number; usableChunks?: number;
}
export interface CourseCatalog {
  chapters: (CatalogChapter & { imported: boolean; chunks: number; usableChunks: number })[];
  jobs: ImportJob[];
}
