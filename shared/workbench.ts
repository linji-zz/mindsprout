import type { CourseModule } from './types';
export interface ActivityCounts { viewed: number; activities: number; answered: number; correct: number; wrong: number; unfinished: number }
export interface SectionCoverage extends ActivityCounts { name: string; topics: string[]; sources: number; usableSources: number; pdfPage?: number }
export interface ChapterCoverage extends ActivityCounts { module: CourseModule; sections: SectionCoverage[]; sources: number; usableSources: number }
export interface Workbench { chapters: ChapterCoverage[] }
export interface BookSearchHit { moduleId: string; chapter: string; section: string; topic: string; text: string; pdfPage?: number; sourceId?: string }
