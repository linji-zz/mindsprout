import { createInterface } from 'node:readline';
import { Writable } from 'node:stream';
import { LearningStore } from '../server/store.ts';
import { Accounts, passwordInput } from '../server/accounts.ts';

async function secret(prompt: string): Promise<string> {
  if (!process.stdin.isTTY) throw new Error('请在本机终端运行；自动恢复可使用 --stdin 从标准输入提供两行新密码。');
  const hidden = new Writable({ write(_chunk, _encoding, callback) { callback(); } });
  const input = createInterface({ input: process.stdin, output: hidden, terminal: true });
  process.stdout.write(prompt);
  try {
    return await new Promise<string>((resolve, reject) => {
      input.once('SIGINT', () => reject(new Error('已取消密码恢复。')));
      input.question('', value => resolve(value));
    });
  } finally { input.close(); process.stdout.write('\n'); }
}
async function main() {
  const username = process.argv.slice(2).find(value => !value.startsWith('--'));
  if (!username) throw new Error('用法：npm run account:recover -- <管理员用户名>');
  const store = new LearningStore();
  try {
    const accounts = new Accounts(store.db), user = accounts.list().find(user => user.username.toLowerCase() === username.toLowerCase() && user.role === 'admin');
    if (!user) throw new Error('未找到该管理员账号。首次使用请先在本机网页初始化。');
    let password: string, confirm: string;
    if (process.argv.includes('--stdin')) {
      let data = ''; for await (const chunk of process.stdin) data += chunk;
      [password, confirm] = data.split(/\r?\n/);
    } else { password = await secret('新临时密码（至少8位，输入隐藏）：'); confirm = await secret('再次输入：'); }
    passwordInput.parse(password);
    if (password !== confirm) throw new Error('两次密码不一致，未修改账号。');
    await accounts.resetPassword(user.id, password, true);
    console.log(`管理员 ${user.username} 的密码已恢复，旧登录已撤销。下次登录请修改临时密码。`);
  } finally { store.close(); }
}
main().catch(error => { console.error(error instanceof Error && error.name !== 'ZodError' ? error.message : '密码需为8–128位，账号未修改。'); process.exitCode = 1; });
