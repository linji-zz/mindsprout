import { z } from 'zod';

export const contentObjectSchema = z.object({
  kind: z.enum(['table', 'formula', 'figure', 'text']),
  title: z.string().min(1).max(160), section: z.string().max(160),
  bbox: z.array(z.number().min(0).max(1)).length(4),
  transcription: z.string().min(1).max(14000),
  headers: z.array(z.string()).max(30).default([]),
  rows: z.array(z.array(z.string()).max(30)).max(150).default([]),
  expression: z.string().max(4000).default(''),
  variables: z.array(z.string()).max(40).default([]),
  units: z.array(z.string()).max(40).default([]),
  conditions: z.string().max(2000).default(''),
  notes: z.string().max(3000).default(''),
  sourceIds: z.array(z.string()).max(80).default([]),
  complete: z.boolean(), issue: z.string().max(2000),
});
export const pageExtractionSchema = z.object({
  summary: z.string().min(1).max(2000),
  objects: z.array(contentObjectSchema).max(40),
});
export type ContentObject = z.infer<typeof contentObjectSchema>;
export type PageExtraction = z.infer<typeof pageExtractionSchema>;
export const verificationSchema = z.object({
  coverageComplete: z.boolean(), coverageIssue: z.string().max(2000),
  objects: z.array(z.object({ index: z.number().int().min(0), matchesOriginal: z.boolean(),
    structureCorrect: z.boolean(), numbersUnitsCorrect: z.boolean(),
    issue: z.string().max(2000) })).max(40),
});
export type Verification = z.infer<typeof verificationSchema>;
export interface ReviewVersion {
  id: string; pdfPage: number; moduleId: string; createdAt: string;
  fingerprint: string; imageHash: string; correction?: string; previousVersionId?: string;
  extraction: PageExtraction; verification: Verification;
  objects: (ContentObject & { id: string; status: 'verified' | 'unresolved'; reason: string; sourceId?: string })[];
  model: string; durationMs: number;
}
export interface ReviewPage {
  pdfPage: number; printedPage: string; moduleId: string;
  status: 'pending' | 'queued' | 'running' | 'completed' | 'failed';
  versionId?: string; error?: string; updatedAt?: string; correction?: string;
  coverageComplete?: boolean;
  verifiedObjects?: number; unresolvedObjects?: number;
}
export interface ReviewOverview {
  pages: ReviewPage[]; total: number; completed: number; failed: number; running: number;
  objects: number; verified: number; unresolved: number;
  coverageGaps: number;
}
