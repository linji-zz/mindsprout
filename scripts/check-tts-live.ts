import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { SpeechService, isWav, pcmWav } from '../server/speech.ts';
import { ttsConfig } from '../server/config.ts';

// One short real synthesis; replays reuse the normal seven-day cache. No learning records.
const speech = new SpeechService();
try {
  const startedAt = Date.now();
  const streaming = process.argv.includes('--stream');
  const text = streaming ? '你好，这是知芽的流式语音。我们一起学习营养学。' : '你好，这里是知芽。让我们依据教材，一步一步理解营养学。';
  let bytes: Buffer, firstAudioMs: number | undefined, chunks = 0, cached = false;
  if (streaming) {
    const parts: Buffer[] = [];
    for await (const event of speech.stream(text, new AbortController().signal)) {
      if (event.type === 'audio' || event.type === 'cached') {
        firstAudioMs ??= Date.now() - startedAt; chunks++; cached = event.type === 'cached'; parts.push(Buffer.from(event.data, 'base64'));
      }
    }
    bytes = cached ? parts[0] : pcmWav(Buffer.concat(parts));
  } else bytes = await speech.audio(text, new AbortController().signal);
  assert.ok(isWav(bytes));
  await mkdir('artifacts', { recursive: true });
  const prefix = streaming ? 'tts-stream-live' : 'tts-live';
  await writeFile(`artifacts/${prefix}.wav`, bytes);
  const report = { passed: true, model: ttsConfig.model, voice: ttsConfig.voice, streaming, cached, chunks, firstAudioMs, bytes: bytes.length, elapsedMs: Date.now() - startedAt, audio: `artifacts/${prefix}.wav` };
  await writeFile(`artifacts/${prefix}-report.json`, JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report));
} finally { speech.close(); }
