import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { request } from 'node:http';
import { gunzipSync } from 'node:zlib';
import { createApp } from '../server/app.ts';
import { LearningStore } from '../server/store.ts';

test('large authenticated JSON and hashed assets compress without exposing private data to shared caches', async () => {
  const instance = createApp(new LearningStore(':memory:'));
  const server = instance.app.listen(0, '127.0.0.1'); await once(server, 'listening');
  const address = server.address(); assert.ok(address && typeof address !== 'string');
  const base = `http://127.0.0.1:${address.port}`;
  const user = await instance.accounts.initializeAdmin({ username: 'transport_owner', password: 'transport-check-password', displayName: '验收' });
  const cookie = `mindsprout_account=${instance.accounts.issue(user.id)}`;
  const raw = (url: string, encoding: string, authenticated = false, headers = {}) => new Promise<{ headers: import('node:http').IncomingHttpHeaders; status: number; body: Buffer }>((resolve, reject) => {
    const req = request(base + url, { headers: { 'Accept-Encoding': encoding, ...(authenticated ? { Cookie: cookie } : {}), ...headers } }, res => {
      const chunks: Buffer[] = []; res.on('data', b => chunks.push(b));
      res.on('end', () => resolve({ headers: res.headers, status: res.statusCode!, body: Buffer.concat(chunks) }));
    }); req.on('error', reject); req.end();
  });
  try {
    const denied = await raw('/api/study/topics', 'gzip');
    assert.equal(denied.status, 401); assert.match(String(denied.headers['cache-control']), /no-store/);
    const plain = await raw('/api/study/topics', 'identity', true);
    const zipped = await raw('/api/study/topics', 'gzip', true);
    assert.equal(zipped.headers['content-encoding'], 'gzip');
    assert.deepEqual(gunzipSync(zipped.body), plain.body);
    assert.ok(zipped.body.length < plain.body.length * 0.4, 'topics transfer at least 60% smaller');
    assert.match(String(zipped.headers['cache-control']), /private.*no-store/);
    assert.match(String(zipped.headers.vary), /Accept-Encoding/);
    const asset = readFileSync('dist/index.html', 'utf8').match(/src="([^"]+\.js)"/)![1];
    const js = await raw(asset, 'gzip');
    assert.equal(js.headers['content-encoding'], 'gzip');
    assert.match(String(js.headers['cache-control']), /public.*max-age=31536000.*immutable/);
    assert.ok(gunzipSync(js.body).length > js.body.length * 2);
    const html = await raw('/saved-page', 'gzip');
    assert.match(String(html.headers['cache-control']), /no-store/);
    const image = await raw('/api/textbook/pages/29.png', 'identity', true);
    assert.equal(image.status, 200);
    assert.match(String(image.headers['cache-control']), /private.*no-cache/);
    assert.ok(image.headers.etag);
    const unchanged = await raw('/api/textbook/pages/29.png', 'identity', true, { 'If-None-Match': image.headers.etag });
    assert.equal(unchanged.status, 304); assert.equal(unchanged.body.length, 0);
    const stale = await raw('/api/textbook/pages/29.png', 'identity', true, { 'If-None-Match': '"old-image"' });
    assert.equal(stale.status, 200); assert.deepEqual(stale.body, image.body);
    const anonymous = await raw('/api/textbook/pages/29.png', 'identity', false, { 'If-None-Match': image.headers.etag });
    assert.equal(anonymous.status, 401, 'authentication must run before responding with a cached image validator');
    assert.match(String(anonymous.headers['cache-control']), /no-store/);
  } finally {
    instance.speech.close(); server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); instance.store.close();
  }
});
