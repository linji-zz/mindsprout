import { mkdirSync, writeFileSync } from 'node:fs';

const backend = new URL(process.argv[2]);
if (backend.protocol !== 'https:' || backend.pathname !== '/' || backend.search || backend.hash || backend.username || backend.password) {
  throw new Error('Provide the HTTPS backend origin without a path or credentials');
}
mkdirSync('.deploy/vercel', { recursive: true });
writeFileSync('.deploy/vercel/vercel.json', JSON.stringify({
  $schema: 'https://openapi.vercel.sh/vercel.json',
  framework: null,
  // Route HTML and assets as well as APIs so the password challenge precedes the UI.
  routes: [{ src: '/(.*)', dest: `${backend.origin}/$1` }],
}, null, 2) + '\n');
console.log('Vercel proxy configuration ready in .deploy/vercel.');
