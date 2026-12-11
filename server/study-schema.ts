import type { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import path from 'node:path';

export function migrateStudySchema(db: DatabaseSync, filename: string, existingAccounts: boolean) {
  if (db.prepare("SELECT 1 FROM sqlite_master WHERE name='study_documents'").get()) return;
  if (existingAccounts && filename !== ':memory:' && db.prepare('SELECT 1 FROM sessions LIMIT 1').get()) {
    const directory = path.join(path.dirname(path.resolve(filename)), 'backups'); mkdirSync(directory, { recursive: true });
    const target = path.join(directory, `before-study-${new Date().toISOString().replace(/[:.]/g, '-')}.sqlite`);
    db.exec(`VACUUM INTO '${target.replace(/'/g, "''")}'`);
  }
  db.exec(`BEGIN IMMEDIATE;
    CREATE TABLE study_documents(user_id TEXT NOT NULL REFERENCES account_users(id), bucket TEXT NOT NULL, id TEXT NOT NULL, payload TEXT NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY(user_id,bucket,id));
    CREATE TABLE study_session_topics(session_id TEXT PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE, topic_id TEXT NOT NULL);
    CREATE TABLE study_question_topics(question_id TEXT PRIMARY KEY REFERENCES questions(id) ON DELETE CASCADE, topic_id TEXT NOT NULL, graded_at TEXT);
    CREATE INDEX study_documents_owner ON study_documents(user_id,bucket);
    COMMIT;`);
}
