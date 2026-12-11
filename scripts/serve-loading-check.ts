// Loopback-only fixture: real textbook, isolated records, controlled slow requests, no model calls.
import express from 'express';
import { createApp } from '../server/app.ts';
import { EvidenceLibrary } from '../server/evidence.ts';
import { LearningStore } from '../server/store.ts';
import { StudyFixtureAgent } from '../tests/study-fixture.ts';

const store = new LearningStore(':memory:'), library = new EvidenceLibrary();
const instance = createApp(store, library, new StudyFixtureAgent(library, store));
const owner = await instance.accounts.initializeAdmin({ username: 'loading_owner', password: 'isolated-loading-password', displayName: '加载验收' });
const session = store.runAsUser(owner.id, () => {
  const session = store.createSession('恢复加载验收', 'course-qa', 'food-nutrients');
  store.addMessage(session.id, { role: 'user', mode: 'course-qa', text: '不调用模型的恢复加载验收' });
  return session;
});
const app = express();
app.use((req, _res, next) => {
  if (['/api/dashboard', '/api/catalog', '/api/study/analysis'].includes(req.path)) setTimeout(next, 2000);
  else next();
});
app.use(instance.app);
const server = app.listen(43389, '127.0.0.1', () => console.log(JSON.stringify({ base: 'http://127.0.0.1:43389', userId: owner.id, sessionId: session.id, artificialDelayMs: 2000, data: 'memory' })));
const close = () => { instance.speech.close(); server.closeAllConnections(); server.close(() => { store.close(); process.exit(0); }); };
process.on('SIGTERM', close); process.on('SIGINT', close);
