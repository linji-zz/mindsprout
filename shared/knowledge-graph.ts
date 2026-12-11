import { z } from 'zod';
import { citationSchema, type ChapterReading, type CourseModule, type Source } from './types.ts';

export const knowledgeKinds = ['概念', '营养素', '疾病', '过程', '指标', '干预'] as const;
export const graphNodeSchema = z.object({
  id: z.string().min(1).max(60).describe('本批节点唯一标识，关系的from/to须逐字引用这个值'),
  label: z.string().trim().min(1).max(60).describe('直接复制摘录中的单一概念术语；label本身须逐字出现，不用概括标题或陈述句代替概念'),
  aliases: z.array(z.string().trim().min(1).max(60)).max(8).describe('同一概念的同义名称；没有则[]，组成部分和上下位概念分别建节点'), kind: z.enum(knowledgeKinds),
  description: z.string().trim().min(5).max(240), core: z.boolean(),
  citations: z.array(citationSchema.extend({ quote: z.string().min(8).max(240) })).min(1).max(3),
});
export const graphEdgeSchema = z.object({
  from: z.string().min(1).max(60).describe('起点的nodes.id原值；仅引用本批实际返回的节点'),
  to: z.string().min(1).max(60).describe('终点的nodes.id原值；仅引用本批实际返回的节点'),
  label: z.string().trim().min(1).max(24), description: z.string().trim().min(5).max(240),
  citations: z.array(citationSchema.extend({ quote: z.string().min(8).max(240) })).min(1).max(3),
});
export const graphExtractionSchema = z.object({
  summary: z.string().trim().min(5).max(320),
  nodes: z.array(graphNodeSchema).min(1).max(12), edges: z.array(graphEdgeSchema).max(18),
  notes: z.array(z.object({ sourceIds: z.array(z.string()).min(1), reason: z.string().min(5).max(240) })).max(24),
});
export type GraphExtraction = z.infer<typeof graphExtractionSchema>;
export interface GraphTrace { skill: 'knowledge-graph'; tools: string[]; durationMs: number }
export interface KnowledgeNode {
  id: string; label: string; aliases: string[]; kind: typeof knowledgeKinds[number];
  description: string; core: boolean; sections: string[]; sources: Source[];
}
export interface KnowledgeEdge {
  id: string; from: string; to: string; label: string; description: string; sections: string[]; sources: Source[];
}
export interface KnowledgeGraph {
  id: string; moduleId: string; module: CourseModule; createdAt: string; fingerprint: string; textbookSha256: string;
  nodes: KnowledgeNode[]; edges: KnowledgeEdge[]; overviewNodeIds: string[];
  sections: { name: string; sourceCount: number; excludedCount: number; summaries: string[] }[];
  notes: { section: string; sourceIds: string[]; reason: string; sources?: Source[] }[];
  processedSources: number; excludedSources: number; trace: GraphTrace;
  reading: ChapterReading;
}
export interface GraphJob {
  id: string; moduleId: string; title: string; status: 'queued' | 'extracting' | 'validating' | 'completed' | 'failed';
  message: string; createdAt: string; updatedAt: string; currentSection?: string; errorCode?: string;
  completedBatches: number; totalBatches: number; processedSources: number; totalSources: number; excludedSources: number;
  sections: { name: string; completedBatches: number; totalBatches: number; sourceCount: number; excludedCount: number }[];
}
export interface KnowledgeGraphView { graph?: KnowledgeGraph; job?: GraphJob; stale: boolean; canRetry: boolean }
