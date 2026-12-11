import path from 'node:path';
import { ModelRuntime } from '@earendil-works/pi-coding-agent';
import { config, dataDir } from './config.ts';

export async function createCourseRuntime(options: { images?: boolean; maxTokens?: number } = {}) {
  const runtime = await ModelRuntime.create({ modelsPath: null, authPath: path.join(dataDir, 'pi-runtime/auth.json'), refreshOnCreate: false });
  runtime.registerProvider('course-model', {
    baseUrl: config.baseUrl, api: 'openai-completions',
    models: [{ id: config.modelId, name: config.modelId, input: options.images ? ['text', 'image'] : ['text'], reasoning: config.compat === 'deepseek',
      contextWindow: 131072, maxTokens: options.maxTokens || 6500, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      compat: { supportsStore: false, supportsDeveloperRole: false, maxTokensField: 'max_tokens',
        ...(config.compat === 'deepseek' ? { thinkingFormat: 'deepseek' as const, requiresReasoningContentOnAssistantMessages: true } : {}) } }],
  });
  return runtime;
}
