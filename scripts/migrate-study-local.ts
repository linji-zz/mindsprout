import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readdirSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { LearningStore } from '../server/store.ts';
import { dataDir } from '../server/config.ts';

// Run only while the local server is stopped. No account is initialized here.
const filename=path.join(dataDir,'learning.sqlite'),directory=path.join(dataDir,'backups');
assert.ok(existsSync(filename),'existing local database required');
const previous=new DatabaseSync(filename,{readOnly:true});
const tables=['account_users','sessions','messages','quizzes','questions','attempts','visits','assistant_conversations','assistant_messages'].filter(name=>previous.prepare('SELECT 1 FROM sqlite_master WHERE name=?').get(name));
const before=Object.fromEntries(tables.map(name=>[name,Number(previous.prepare(`SELECT COUNT(*) AS count FROM ${name}`).get()!.count)]));previous.close();
const oldBackups=new Set(existsSync(directory)?readdirSync(directory):[]);
const store=new LearningStore(filename);
const after=Object.fromEntries(tables.map(name=>[name,Number(store.db.prepare(`SELECT COUNT(*) AS count FROM ${name}`).get()!.count)]));
assert.deepEqual(after,before);assert.equal(store.db.prepare('PRAGMA integrity_check').get()!.integrity_check,'ok');
assert.equal(store.db.prepare('PRAGMA foreign_key_check').all().length,0);
const report={ok:true,before,after,integrity:'ok',newBackups:readdirSync(directory).filter(name=>!oldBackups.has(name)&&name.startsWith('before-study-')),studyDocuments:Number(store.db.prepare('SELECT COUNT(*) AS count FROM study_documents').get()!.count)};
store.close();mkdirSync('artifacts',{recursive:true});writeFileSync('artifacts/study-local-migration.json',JSON.stringify(report,null,2));console.log(JSON.stringify(report));
