import 'dotenv/config';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const dataDir = path.resolve(process.env.LEARNING_DATA_DIR || path.join(root, 'data'));
mkdirSync(dataDir, { recursive: true });
export const config = {
  port: Number(process.env.PORT || 3000),
  host: process.env.HOST || '127.0.0.1',
  graphConcurrency: Number(process.env.GRAPH_CONCURRENCY || 8),
  reviewConcurrency: Number(process.env.REVIEW_CONCURRENCY || 6),
  baseUrl: process.env.MODEL_BASE_URL || 'https://api.deepseek.com',
  modelId: process.env.MODEL_ID || 'deepseek-flash',
  timeoutMs: Number(process.env.MODEL_TIMEOUT_MS || 180000),
  thinking: (process.env.MODEL_THINKING || 'off') as 'off' | 'low' | 'medium' | 'high',
  compat: process.env.MODEL_COMPAT || ((process.env.MODEL_BASE_URL || 'https://api.deepseek.com').includes('api.deepseek.com') ? 'deepseek' : 'openai'),
};
const keyFile = path.resolve(root, process.env.MODEL_API_KEY_FILE || 'Key/测试用Key2.txt');
export function readApiKey(): string {
  const value = (process.env.MODEL_API_KEY || process.env.DEEPSEEK_API_KEY || (existsSync(keyFile) ? readFileSync(keyFile, 'utf8') : '')).trim().replace(/^\uFEFF/, '');
  // Permit a plain token or a simple KEY=token file; never emit the token in logs/errors.
  const match = value.match(/(?:^|\n)\s*(?:DEEPSEEK_API_KEY|api[_-]?key|key)\s*[:=]\s*["']?([^\s"']+)/i);
  const key = match?.[1] || value;
  if (!key || /\s/.test(key)) throw new AppError('MODEL_CONFIG', '尚未配置有效的模型密钥，请检查服务端密钥文件或环境变量。', 503);
  return key;
}
export function keyConfigured() { try { return Boolean(readApiKey()); } catch { return false; } }
export const ttsConfig = {
  baseUrl: process.env.TTS_BASE_URL || 'https://api.xiaomimimo.com/v1',
  model: process.env.TTS_MODEL || 'mimo-v2.5-tts',
  voice: process.env.TTS_VOICE || '茉莉',
  timeoutMs: Number(process.env.TTS_TIMEOUT_MS || 180000),
  cacheDir: path.join(dataDir, 'tts'),
};
export function readTtsKey(): string {
  const file = path.resolve(root, process.env.TTS_API_KEY_FILE || 'Key/TTS_Key.txt');
  const value = (process.env.TTS_API_KEY || process.env.MIMO_API_KEY || (existsSync(file) ? readFileSync(file, 'utf8') : '')).trim().replace(/^\uFEFF/, '');
  const match = value.match(/(?:^|\n)\s*(?:MIMO_API_KEY|TTS_API_KEY|api[_-]?key|key)\s*[:=]\s*["']?([^\s"']+)/i);
  const key = match?.[1] || value;
  if (!key || /\s/.test(key)) throw new AppError('TTS_CONFIG', '朗读密钥尚未配置，请检查服务端 TTS 密钥文件或环境变量。', 503);
  return key;
}
export class AppError extends Error {
  constructor(public code: string, message: string, public status = 400) { super(message); }
}
