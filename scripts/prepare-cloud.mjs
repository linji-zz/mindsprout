import { mkdirSync } from 'node:fs';
import { DatabaseSync, backup } from 'node:sqlite';

mkdirSync('.deploy/seed', { recursive: true });
const db = new DatabaseSync('data/learning.sqlite', { readOnly: true });
try {
  await backup(db, '.deploy/seed/learning.sqlite');
  console.log('Created a consistent SQLite deployment snapshot (including committed WAL changes).');
} finally { db.close(); }
