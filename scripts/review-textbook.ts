import { mkdirSync, writeFileSync } from 'node:fs';
import { EvidenceLibrary } from '../server/evidence.ts';
import { ContentReviewService } from '../server/content-review.ts';

// Run with the application stopped: this command owns the same review/evidence files.
const service = new ContentReviewService(new EvidenceLibrary(), undefined, Number(process.env.REVIEW_CONCURRENCY || 6));
const force = process.argv.includes('--force');
const gaps = process.argv.includes('--gaps');
const requested = gaps ? service.overview().pages.filter(p => p.status === 'failed' || p.versionId && !service.getVersion(p.versionId).verification.coverageComplete).map(p => p.pdfPage)
  : process.argv.slice(2).filter(a => !['--force', '--gaps'].includes(a)).map(Number);
if (requested.some(n => !Number.isInteger(n) || n <= 0)) throw new Error('参数须为PDF页序整数。');
if (gaps && !requested.length) { console.log('没有待补盘点缺口。'); process.exit(0); }
service.start(requested.length ? { pdfPages: requested, force: force || gaps } : { force });
mkdirSync('artifacts', { recursive: true });
const timer = setInterval(() => {
  const report = service.overview();
  writeFileSync('artifacts/content-review-all-report.json', JSON.stringify({ updatedAt: new Date().toISOString(), ...report }, null, 2));
  console.log(JSON.stringify({ completed: report.completed, total: report.total, running: report.running, failed: report.failed, verified: report.verified, unresolved: report.unresolved }));
  if (!report.running) { service.reconcile(); clearInterval(timer); if (report.failed) process.exitCode = 1; }
}, 5000);
