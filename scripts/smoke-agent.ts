import { mkdirSync, writeFileSync } from 'node:fs';
import { CourseAgent } from '../server/agent.ts';
import { EvidenceLibrary } from '../server/evidence.ts';
import { LearningStore } from '../server/store.ts';
import { answerSchema } from '../shared/types.ts';
import { config, readApiKey } from '../server/config.ts';

const store = new LearningStore(':memory:');
const session = store.createSession('蛋白质');
try {
  const agent = new CourseAgent(new EvidenceLibrary(), store);
  const response = await agent.run('course-qa', session.id, '学习者问：蛋白质在人体中有哪些主要生理功能？请引用教材回答。', answerSchema, 'answer');
  mkdirSync('artifacts', { recursive: true });
  writeFileSync(`artifacts/smoke-${config.thinking}.json`, JSON.stringify({ thinking: config.thinking, ...response }, null, 2));
  console.log(JSON.stringify({ ok: true, title: response.output.title, sources: response.sources.length, trace: response.trace }));
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  console.error(message.replaceAll(readApiKey(), '[REDACTED]'));
  process.exitCode = 1;
} finally { store.close(); }
