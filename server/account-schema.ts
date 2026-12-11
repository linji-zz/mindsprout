import type { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import path from 'node:path';

// Includes committed WAL contents, unlike a plain copy of the SQLite file.
export function backupBeforeAccounts(db: DatabaseSync, filename: string) {
  if (filename === ':memory:' || db.prepare("SELECT 1 FROM sqlite_master WHERE name='account_users'").get()) return;
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE name='sessions'").get()) return;
  const directory = path.join(path.dirname(path.resolve(filename)), 'backups');
  mkdirSync(directory, { recursive: true });
  const target = path.join(directory, `before-accounts-${new Date().toISOString().replace(/[:.]/g, '-')}.sqlite`);
  db.exec(`VACUUM INTO '${target.replace(/'/g, "''")}'`);
}
export function migrateAccountSchema(db: DatabaseSync) {
  db.exec('BEGIN IMMEDIATE');
  try {
    db.exec(`CREATE TABLE IF NOT EXISTS account_users(
        id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE COLLATE NOCASE,
        display_name TEXT NOT NULL, password_hash TEXT NOT NULL,
        role TEXT NOT NULL CHECK(role IN ('admin','user')), disabled INTEGER NOT NULL DEFAULT 0,
        must_change_password INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS account_sessions(
        token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES account_users(id), expires_at INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS account_sessions_user ON account_sessions(user_id);
      CREATE TABLE IF NOT EXISTS account_settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS assistant_sessions(id TEXT PRIMARY KEY);
      CREATE TABLE IF NOT EXISTS assistant_messages(id TEXT PRIMARY KEY, session_id TEXT NOT NULL REFERENCES assistant_sessions(id), payload TEXT NOT NULL);`);
    if (!db.prepare('PRAGMA table_info(account_users)').all().some(c => c.name === 'guest_expires_at'))
      db.exec('ALTER TABLE account_users ADD COLUMN guest_expires_at INTEGER');
    db.exec('CREATE INDEX IF NOT EXISTS account_users_guest_expiry ON account_users(guest_expires_at) WHERE guest_expires_at IS NOT NULL');
    for (const table of ['sessions', 'assistant_sessions']) {
      if (!db.prepare(`PRAGMA table_info(${table})`).all().some(c => c.name === 'user_id'))
        db.exec(`ALTER TABLE ${table} ADD COLUMN user_id TEXT REFERENCES account_users(id)`);
      db.exec(`CREATE INDEX IF NOT EXISTS ${table}_owner ON ${table}(user_id)`);
    }
    if (!db.prepare('PRAGMA table_info(visits)').all().some(c => c.name === 'user_id')) {
      db.exec(`ALTER TABLE visits RENAME TO visits_before_accounts;
        CREATE TABLE visits(user_id TEXT NOT NULL, module_id TEXT NOT NULL, section TEXT NOT NULL, topic TEXT NOT NULL, viewed_at TEXT NOT NULL,
          PRIMARY KEY(user_id,module_id,section,topic));
        INSERT INTO visits SELECT '',module_id,section,topic,viewed_at FROM visits_before_accounts;
        DROP TABLE visits_before_accounts;`);
    }
    if (db.prepare("SELECT 1 FROM sqlite_master WHERE name='app_access_sessions'").get()) db.exec('DELETE FROM app_access_sessions');
    db.exec('COMMIT');
  } catch (error) { db.exec('ROLLBACK'); throw error; }
}
export function legacyOwner(db: DatabaseSync): string | undefined {
  return db.prepare("SELECT value FROM account_settings WHERE key='legacy_owner'").get()?.value as string | undefined;
}
