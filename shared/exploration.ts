import type { Inquiry, Message, Source } from './types.ts';

export const explorationKindLabels = { goal: '探究目标', question: '检查问题', view: '提出看法', reason: '说明依据', hypothesis: '检查假设', application: '尝试变式', summary: '自主总结' } as const;
export type ExplorationKind = keyof typeof explorationKindLabels;
export type ExplorationStatus = 'pending' | 'clarified' | 'revised';
export interface ExplorationNode {
  id: string; messageId: string; kind: ExplorationKind; text: string; label: string;
  status: ExplorationStatus; question?: string; sources: Source[]; note: string; createdAt: string;
}
export interface ExplorationGraph {
  id: string; sessionId: string; goal: string; topic: string; moduleId: string; stage: Inquiry['stage'];
  nodes: ExplorationNode[]; edges: { from: string; to: string; kind: 'follows' | 'responds' | 'revises' }[];
  createdAt: string; updatedAt: string; continuable: boolean;
}
export type ExplorationSummary = Omit<ExplorationGraph, 'nodes' | 'edges'> & { nodeCount: number };
export interface ExplorationAnnotation { nodeId: string; label: string; note: string }

/** Rebuild from public, verified turns. Legacy records get only supported chronology. */
export function buildExplorations(session: { id: string; topic: string; moduleId: string }, messages: Message[], annotations: ExplorationAnnotation[] = []): ExplorationGraph[] {
  const graphs: ExplorationGraph[] = [];
  let current: ExplorationGraph | undefined, pending: Message | undefined, lastInquiry: Inquiry | undefined;
  for (const message of messages) {
    if (message.role === 'user') { pending = message; continue; }
    if (!message.inquiry || message.error) { pending = undefined; continue; }
    const inquiry = message.inquiry;
    const fresh = !current || lastInquiry?.stage === 'completed' || current.goal !== inquiry.goal;
    if (fresh) {
      current = { id: message.id, sessionId: session.id, goal: inquiry.goal, topic: session.topic, moduleId: session.moduleId,
        stage: inquiry.stage, nodes: [], edges: [], createdAt: message.createdAt, updatedAt: message.createdAt, continuable: false };
      graphs.push(current);
      current.nodes.push({ id: `goal:${message.id}`, messageId: message.id, kind: 'goal', text: inquiry.goal, label: inquiry.goal,
        status: 'pending', sources: [], note: '', createdAt: message.createdAt });
    }
    const graph = current!;
    if (!fresh && pending && !inquiry.insufficient) {
      const reflection = inquiry.reflection;
      const quote = reflection && pending.text.includes(reflection.quote) ? reflection.quote : undefined;
      const advanced = lastInquiry && lastInquiry.stage !== inquiry.stage && !!inquiry.learnerQuote && pending.text.includes(inquiry.learnerQuote);
      const kind: ExplorationKind = quote ? reflection!.kind : lastInquiry?.stage === 'transfer' ? 'application' : lastInquiry?.stage === 'summarize' ? 'summary' : 'view';
      const node: ExplorationNode = { id: pending.id, messageId: pending.id, kind, text: pending.text,
        label: quote || pending.text, status: advanced && lastInquiry?.stage !== 'assess' ? 'clarified' : 'pending',
        question: lastInquiry?.question, sources: message.sources || [], note: '', createdAt: pending.createdAt };
      const previous = graph.nodes.at(-1)!;
      graph.nodes.push(node); graph.edges.push({ from: previous.id, to: node.id, kind: 'responds' });
      const revised = quote && reflection?.revisesMessageId && graph.nodes.find(n => n.messageId === reflection.revisesMessageId && n.id !== node.id && !['goal', 'question'].includes(n.kind));
      if (revised) { revised.status = 'revised'; graph.edges.push({ from: revised.id, to: node.id, kind: 'revises' }); }
    }
    if (inquiry.question) {
      const previous = graph.nodes.at(-1)!;
      const question: ExplorationNode = { id: `question:${message.id}`, messageId: message.id, kind: 'question', text: inquiry.question,
        label: inquiry.question, status: 'pending', sources: message.sources || [], note: '', createdAt: message.createdAt };
      graph.nodes.push(question); graph.edges.push({ from: previous.id, to: question.id, kind: 'follows' });
    }
    graph.stage = inquiry.stage; graph.updatedAt = message.createdAt; lastInquiry = inquiry; pending = undefined;
  }
  if (graphs.length) graphs.at(-1)!.continuable = graphs.at(-1)!.stage !== 'completed';
  const edits = new Map(annotations.map(a => [a.nodeId, a]));
  for (const graph of graphs) for (const node of graph.nodes) {
    const edit = edits.get(node.id);
    if (edit) { node.label = edit.label || node.label; node.note = edit.note; }
  }
  return graphs;
}
