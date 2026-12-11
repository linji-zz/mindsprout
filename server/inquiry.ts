import { inquirySchema, inquiryStages, type Inquiry, type InquiryState } from '../shared/types.ts';

/** Publish the first question only when the model appends a second follow-up. */
export function primaryInquiryQuestion(value: unknown): unknown {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
  const inquiry = value as Record<string, unknown>;
  if (typeof inquiry.question !== 'string') return value;
  const end = inquiry.question.search(/[?？]/);
  return end < 0 ? value : { ...inquiry, question: inquiry.question.slice(0, end + 1) };
}

/** Bind advancement to the pending question and this turn's actual learner response. */
export function inquiryTurnSchema(previous: InquiryState | undefined, message: string, priorResponses: { id: string; text: string }[] = []) {
  return inquirySchema.superRefine((value, ctx) => {
    const fail = (message: string) => ctx.addIssue({ code: 'custom', message });
    const fresh = !previous || previous.stage === 'completed';
    if (value.reflection) {
      if (fresh || value.insufficient || !message.includes(value.reflection.quote)) fail('探索节点须引用本轮真实作答；新探究或依据不足不生成知识节点。');
      if (value.reflection.revisesMessageId && !priorResponses.some(m => m.id === value.reflection!.revisesMessageId))
        fail('修正关系只能指向当前探究中学习者自己的已有作答ID。');
    }
    if (value.insufficient) {
      if (value.stage !== (fresh ? 'assess' : previous.stage) || value.learnerQuote)
        fail('依据不足时保持当前阶段，不能采纳作答或完成探究。');
      return;
    }
    if (fresh) {
      if (value.stage !== 'assess' || value.learnerQuote) fail('新探究先评估理解，本轮不能计入学习成果。');
      return;
    }
    if (value.goal !== previous.goal) fail('当前探究保持同一具体目标；切换知识主题请开始新的学习。');
    const before = inquiryStages.indexOf(previous.stage), after = inquiryStages.indexOf(value.stage);
    if (after !== before && after !== before + 1) fail('每轮保持当前阶段或前进一个阶段，不能跳过变式与总结。');
    if (after === before && value.learnerQuote) fail('停留当前阶段时不记录已通过的作答。');
    if (after === before + 1 && (!value.learnerQuote.trim() || !message.includes(value.learnerQuote)))
      fail('推进须引用学习者本轮回答中的逐字连续原话，不能代写学习成果。');
    if (value.stage === 'completed' && (!previous.milestones.reasoning || !previous.milestones.transfer))
      fail('完成前须已有解释关键原因与回答变式问题的记录。');
  });
}

export function nextInquiryState(previous: InquiryState | undefined, value: Inquiry): InquiryState | undefined {
  if (value.insufficient) return previous;
  const fresh = !previous || previous.stage === 'completed';
  const milestones: InquiryState['milestones'] = fresh ? {} : { ...previous.milestones };
  if (!fresh && value.stage !== previous.stage) {
    if (previous.stage === 'probe') milestones.reasoning = value.learnerQuote;
    if (previous.stage === 'transfer') milestones.transfer = value.learnerQuote;
    if (previous.stage === 'summarize') milestones.summary = value.learnerQuote;
  }
  return { goal: value.goal, stage: value.stage, pendingQuestion: value.question,
    turn: (previous?.turn || 0) + 1, completedCount: (previous?.completedCount || 0) + (value.stage === 'completed' ? 1 : 0), milestones };
}
