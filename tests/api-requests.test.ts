import test from 'node:test';
import assert from 'node:assert/strict';
import { api, setClientAccountId } from '../src/api.ts';

test('concurrent reads share only in-flight requests within an account and never reuse pre-mutation data', async () => {
  const original = globalThis.fetch;
  const pending: (() => void)[] = [];
  let calls = 0;
  globalThis.fetch = async () => {
    calls++; const value = calls;
    await new Promise<void>(resolve => pending.push(resolve));
    return new Response(JSON.stringify({ value }), { status: 200 });
  };
  try {
    setClientAccountId('first');
    const first = api('/api/study/dashboard'), same = api('/api/study/dashboard');
    assert.equal(calls, 1, 'overlapping reads issue one request');
    setClientAccountId('second'); const other = api('/api/study/dashboard');
    assert.equal(calls, 2, 'different accounts cannot share a response');
    pending.splice(0).forEach(resolve => resolve());
    assert.deepEqual(await first, await same); assert.notDeepEqual(await first, await other);
    const fresh = api('/api/study/dashboard'); assert.equal(calls, 3, 'settled responses are not cached');
    const mutation = api('/api/study/settings', {});
    const afterMutationStarted = api('/api/study/dashboard');
    assert.equal(calls, 5, 'mutation invalidates reads that began before it');
    pending.splice(0).forEach(resolve => resolve());
    await Promise.all([fresh, mutation, afterMutationStarted]);
    const abortable = api('/api/study/dashboard', undefined, { signal: new AbortController().signal });
    const independent = api('/api/study/dashboard'); assert.equal(calls, 7, 'abortable readers retain their own lifecycle');
    pending.splice(0).forEach(resolve => resolve()); await Promise.all([abortable, independent]);
  } finally { globalThis.fetch = original; setClientAccountId(undefined); }
});
