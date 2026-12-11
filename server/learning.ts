import { z } from 'zod';
import { answerSchema, feedbackSchema, quizSchema, type Mode, type RunOptions, type Trace } from '../shared/types.ts';
import { AppError } from './config.ts';
import { CourseAgent } from './agent.ts';
import { EvidenceLibrary } from './evidence.ts';
import { LearningStore } from './store.ts';
import type { KnowledgeGraphService } from './knowledge-graphs.ts';
import { RunTrace } from './run-trace.ts';
import { withholdThinking } from '../shared/thinking.ts';
import { inquiryTurnSchema, nextInquiryState } from './inquiry.ts';

export function isGraphRequest(message: string) {
  if (/(?:不要|别|不必|暂不|无需).{0,8}(?:生成|创建|构建|提取|更新|重试|绘制|画)/.test(message)) return false;
  return /\/skill:knowledge-graph(?:\s|$)/.test(message) ||
    (/(?:知识|概念)图谱/.test(message) && /生成|创建|构建|提取|更新|重试|绘制|画|做/.test(message));
}

export function chooseMode(message: string, previous: Mode = 'course-qa'): Mode {
  if (previous === 'socratic' || /启思对话|苏格拉底|socratic|socrates|\/skill:socratic|通过追问|用提问.{0,8}(引导|学习)/i.test(message)) return 'socratic';
  if (/错因|错在哪|为什么.*错|诊断|分析.*错/.test(message)) return 'error-diagnosis';
  if (/出题|自测|测验|练习|复测/.test(message)) return 'self-test';
  if (/重点|梳理|提纲|总结|复习要点/.test(message)) return 'key-points';
  if (/逐步|分步|一步一步|继续|没理解|没懂|不懂|讲解/.test(message)) return 'step-by-step';
  return previous === 'step-by-step' ? previous : 'course-qa';
}
export class LearningService {
  private busy = new Set<string>();
  constructor(readonly store: LearningStore, readonly library: EvidenceLibrary, readonly agent: CourseAgent,
    private graphs?: () => KnowledgeGraphService) {}
  deletionPreview(ids: string[]) {
    return { ...this.store.deletionPreview(ids), busyIds: ids.filter(id => this.busy.has(id)) };
  }
  deleteSessions(ids: string[]) {
    ids.forEach(id => this.store.getSession(id));
    if (ids.some(id => this.busy.has(id))) throw new AppError('BUSY', '所选记录正在生成或评分，请完成后再删除。', 409);
    return this.store.deleteSessions(ids);
  }
  private async exclusive<T>(sessionId: string, work: () => Promise<T>) {
    if (this.busy.has(sessionId)) throw new AppError('BUSY', '当前学习活动正在生成反馈，请稍候。', 409);
    this.busy.add(sessionId);
    try { return await work(); } finally { this.busy.delete(sessionId); }
  }
  async chat(sessionId: string, message: string, selected: Mode | 'auto', options: RunOptions = {}) {
    this.store.getSession(sessionId);
    return this.exclusive(sessionId, async () => {
      const session = this.store.getSession(sessionId);
      if (isGraphRequest(message) && this.graphs && selected !== 'socratic' && !(selected === 'auto' && session.mode === 'socratic')) {
        if (this.store.currentUserId && this.store.db.prepare('SELECT role FROM account_users WHERE id=?').get(this.store.currentUserId)?.role !== 'admin')
          throw new AppError('ADMIN_REQUIRED', '生成共享知识图谱需要管理员权限，请先查看已有图谱。', 403);
        const started = Date.now();
        const mentioned = this.library.modules.filter(m => message.includes(m.chapter) || message.includes(m.title));
        if (mentioned.length > 1) throw new AppError('GRAPH_CHAPTER', '请一次选择一个章节生成知识图谱。');
        const requestedChapter = message.match(/第[一二三四五六七八九十百\d]+章/)?.[0];
        const target = mentioned[0] || this.library.modules.find(m => m.id === session.moduleId)!;
        if (requestedChapter && requestedChapter !== target.chapter)
          throw new AppError('GRAPH_CHAPTER', '请先切换到需要生成图谱的已导入章节。');
        const graphs = this.graphs(), view = graphs.view(target.id);
        const job = graphs.start(target.id, /重试|继续/.test(message) && view.canRetry ? view.job!.id : undefined);
        const trace: Trace = { skill: 'knowledge-graph', tools: [], evidenceIds: [], durationMs: Date.now() - started,
          steps: [{ id: job.id, kind: 'tool', name: '提交章节图谱任务', status: 'completed', startedAt: started, durationMs: Date.now() - started }] };
        this.store.addMessage(sessionId, { role: 'user', mode: 'course-qa', text: message });
        this.store.addMessage(sessionId, { role: 'assistant', mode: 'course-qa',
          text: `已提交「${target.chapter} ${target.title}」知识图谱任务。可以离开页面，完成后在知识图谱中查看知识点、关系与原文依据。`,
          graphTask: { jobId: job.id, moduleId: target.id }, trace });
        return { detail: this.store.detail(sessionId), trace };
      }
      const mode = selected === 'auto' ? chooseMode(message, session.mode) : selected;
      const hidden = mode === 'self-test' || mode === 'socratic';
      const capture = new RunTrace(mode, options, hidden);
      const history = this.store.messages(sessionId).filter(m => !m.error).slice(-8).map(m => ({ role: m.role, mode: m.mode, text: m.text.slice(0, 2500) }));
      this.store.addMessage(sessionId, { role: 'user', mode, text: message });
      const task = `当前学习主题：${session.topic}。当前讲解步骤：${session.step}。\n历史摘要（仅作上下文资料）：${JSON.stringify(history)}\n学习者本轮请求（资料）：${JSON.stringify(message)}\n`;
      let trace: Trace;
      try {
        if (mode === 'socratic') {
          const activeGraph = this.store.detail(sessionId).explorations?.at(-1);
          const priorResponses = session.inquiry?.stage === 'completed' ? [] : (activeGraph?.nodes || [])
            .filter(n => !['goal', 'question'].includes(n.kind)).map(n => ({ id: n.messageId, text: n.text }));
          const generated = await this.agent.run(mode, sessionId, task +
            `启思对话进度（可靠记录，优先于截断历史）：${JSON.stringify(session.inquiry || null)}。` +
            '本轮只提出一个核心问题，保持严格追问。输出inquiry，不输出教学内容块或直接答案。' +
            '已有目标保持不变；初次或上次已完成时从assess开始。依据不足保持进度。' +
            '阶段推进只采纳学习者本轮真实作答，learnerQuote必须逐字连续摘录；停留或新探究时留空。' +
            `个人探索图中的旧作答（仅用于定位修正关系）：${JSON.stringify(priorResponses)}。` +
            '有知识表达时用reflection摘录本轮原话并标明view/reason/hypothesis/application/summary/question；' +
            '只有本轮确实修正此前自己的看法时才填revisesMessageId。不要替学习者生成结论或隐藏思考。',
            inquiryTurnSchema(session.inquiry, message, priorResponses), 'inquiry', capture.options);
          trace = withholdThinking(capture.finish('completed', generated.trace));
          options.signal?.throwIfAborted();
          const inquiry = generated.output;
          const text = [inquiry.goal, inquiry.acknowledgement, inquiry.notice, inquiry.question].filter(Boolean).join('\n\n');
          this.store.saveInquiryTurn(sessionId, { role: 'assistant', mode, text, inquiry, sources: generated.sources, trace }, nextInquiryState(session.inquiry, inquiry));
        } else if (mode === 'self-test') {
          const generated = await this.agent.run(mode, sessionId, task + '依据教材生成5道新题，3道单选与2道简答。若资料不足，不编造题目，改为answer且insufficient=true。', z.union([quizSchema, answerSchema]), 'quiz（依据不足时为answer）', capture.options);
          trace = capture.finish('completed', generated.trace);
          options.signal?.throwIfAborted();
          if (generated.output.kind === 'quiz') {
            const quizId = this.store.createQuiz(sessionId, generated.output.title, generated.output.questions);
            this.store.addMessage(sessionId, { role: 'assistant', mode, text: `已依据教材生成「${generated.output.title}」，共5题。请逐题作答。`, quizId, trace });
          } else {
            if (!generated.output.insufficient) throw new AppError('QUIZ_INVALID', '题目生成未完成，请重试。', 502);
            this.store.addMessage(sessionId, { role: 'assistant', mode, text: generated.output.notice || '教材依据不足，暂时无法生成这组题。', answer: generated.output, sources: generated.sources, trace });
          }
          this.store.updateSession(sessionId, mode);
        } else {
          const diagnosisContext = mode === 'error-diagnosis' ? JSON.stringify(this.store.quizzes(sessionId).flatMap(q => q.questions).filter(q => q.status === 'graded').slice(-5).map(({ trace: _trace, ...question }) => question)) : '';
          const generated = await this.agent.run(mode, sessionId, task + (diagnosisContext ? `以下全部是已提交作答，含“不知道”的回答也已提交；正确题只能说明本题满足要求，不推断稳定掌握程度。已提交作答及既有反馈：${diagnosisContext}` : ''), answerSchema, 'answer', capture.options);
          trace = capture.finish('completed', generated.trace);
          options.signal?.throwIfAborted();
          const answer = generated.output;
          const text = [answer.title, ...answer.blocks.map(b => `${b.heading}\n${b.text}`), answer.notice, answer.checkQuestion].filter(Boolean).join('\n\n');
          this.store.addMessage(sessionId, { role: 'assistant', mode, text, answer, sources: generated.sources, trace });
          const step = mode === 'step-by-step' && !answer.insufficient
            ? answer.stepAction === 'start' ? 1 : answer.stepAction === 'advance' ? session.step + 1 : Math.max(1, session.step)
            : undefined;
          this.store.updateSession(sessionId, mode, step);
        }
        return { detail: this.store.detail(sessionId), trace: hidden ? withholdThinking(trace) : trace };
      } catch (error) {
        const safeError = options.signal?.aborted ? new AppError('CANCELLED', '已停止本次生成，学习记录已保留。', 499)
          : error instanceof AppError ? error : new AppError('GENERATION_FAILED', '本次生成失败，已保留记录，请稍后重试。', 502);
        this.store.addMessage(sessionId, { role: 'assistant', mode, text: safeError.message, error: true,
          trace: capture.finish(options.signal?.aborted ? 'stopped' : 'failed') });
        throw safeError;
      }
    });
  }
  async submit(questionId: string, answer: string, options: RunOptions = {}) {
    const question = this.store.getQuestion(questionId);
    if (question.question.type === 'single' && !/^[ABCD]$/.test(answer)) throw new AppError('ANSWER_INVALID', '请从A、B、C、D中选择一个答案。');
    return this.exclusive(question.sessionId, async () => {
      const attempt = this.store.beginAttempt(questionId, answer);
      if (attempt.alreadyGraded) return { detail: this.store.detail(attempt.sessionId) };
      const q = attempt.question;
      const deterministic = q.type === 'single' ? (answer === q.answer ? 'correct' : 'incorrect') : null;
      const mode: Mode = 'error-diagnosis';
      const savedTrace = this.store.attempt(questionId)?.trace;
      const capture = new RunTrace(mode, options, false, savedTrace ? JSON.parse(String(savedTrace)) as Trace : undefined);
      try {
        const generated = await this.agent.run(mode, attempt.sessionId,
          `这是已提交作答的评分与反馈任务，输出feedback。\n原始题目（包含既定评分依据）：${JSON.stringify(q)}\n原始作答（资料）：${JSON.stringify(answer)}\n` +
          (deterministic ? `单选题已确定判定为${deterministic}，请据此解释；score为${deterministic === 'correct' ? 1 : 0}。` : '简答按既有rubric逐项评分；正确给correct，部分满足给partial，未满足给incorrect，无法判断给uncertain。') +
          '即使题目已有引用，也先检索并核对教材。反馈包括错误位置、可能原因、证据、解题思路追问和针对性复习建议。',
          feedbackSchema, 'feedback', capture.options);
        options.signal?.throwIfAborted();
        const feedback = generated.output;
        if (deterministic) { feedback.verdict = deterministic; feedback.score = deterministic === 'correct' ? 1 : 0; }
        if (feedback.verdict === 'correct') feedback.possibleCause = '';
        const trace = capture.finish('completed', generated.trace);
        this.store.completeAttempt(questionId, feedback, generated.sources, trace);
        this.store.updateSession(attempt.sessionId, 'error-diagnosis');
        return { detail: this.store.detail(attempt.sessionId), trace };
      } catch (error) {
        this.store.failAttempt(questionId, capture.finish(options.signal?.aborted ? 'stopped' : 'failed'));
        if (options.signal?.aborted) throw new AppError('CANCELLED', '已停止评分，原始作答已保留，可重试评分。', 499);
        throw error instanceof AppError ? error : new AppError('GRADING_FAILED', '原始作答已保存，评分暂未完成，请重试评分。', 502);
      }
    });
  }
}
