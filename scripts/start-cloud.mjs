import { cpSync, existsSync, mkdirSync, symlinkSync, lstatSync, realpathSync, renameSync } from 'node:fs';
import path from 'node:path';
import { register } from 'tsx/esm/api';

if (!process.env.APP_ACCESS_PASSWORD) throw new Error('Set APP_ACCESS_PASSWORD before deploying');
if (!process.env.RAILWAY_VOLUME_MOUNT_PATH && !process.env.CLOUD_ALLOW_LOCAL_DATA) {
  throw new Error('Attach a persistent volume at /persistent before starting');
}
const persistent = path.resolve(process.env.LEARNING_DATA_DIR || '/persistent');
const localData = path.resolve('data');
mkdirSync(persistent, { recursive: true });
if (persistent !== localData) {
  let present = false;
  try { lstatSync(localData); present = true; } catch (error) { if (error.code !== 'ENOENT') throw error; }
  if (present && realpathSync(localData) !== realpathSync(persistent)) {
    throw new Error('Refusing to replace an existing data directory');
  }
  if (!present) symlinkSync(persistent, localData, 'dir');
}
if (!existsSync(path.join(persistent, 'course'))) {
  cpSync('/opt/seed/course', path.join(persistent, 'course.initializing'), { recursive: true });
  renameSync(path.join(persistent, 'course.initializing'), path.join(persistent, 'course'));
}
if (!existsSync(path.join(persistent, 'learning.sqlite'))) {
  cpSync('/opt/seed/learning.sqlite', path.join(persistent, 'learning.sqlite.initializing'));
  renameSync(path.join(persistent, 'learning.sqlite.initializing'), path.join(persistent, 'learning.sqlite'));
}
register();
await import('../server/index.ts');
