import 'server-only';
import OpenAI from 'openai';
import type { Provider } from '../contracts';
import type { LiveConfig } from '../config';
import { policy } from '../policy';

export function openRouterProvider(config: LiveConfig<'openrouter'>): Provider {
  const client = new OpenAI({
    apiKey: config.apiKey, baseURL: 'https://openrouter.ai/api/v1',
    organization: null, project: null, webhookSecret: null,
    timeout: policy.attemptMs, maxRetries: 0, logLevel: 'off', fetchOptions: { redirect: 'error' },
    defaultHeaders: { 'X-Title': 'spend-wise-ai' },
  });
  return {
    async complete(request, signal) {
      const response = await client.chat.completions.create({
        model: config.model,
        messages: [
          { role: 'system', content: request.instructions },
          { role: 'user', content: request.input },
        ],
        max_tokens: request.maxTokens,
        temperature: request.feature === 'category' ? 0.1 : 0.2,
        ...(config.structured && {
          provider: { require_parameters: true },
          response_format: { type: 'json_schema' as const, json_schema: {
            name: request.feature, strict: true, schema: request.schema,
          } },
        }),
      }, { signal });
      const usage = {
        inputTokens: response.usage?.prompt_tokens, outputTokens: response.usage?.completion_tokens,
      };
      const choice = response.choices?.[0];
      if (!choice?.message) return { issue: 'invalid_output', text: null, usage };
      if (choice.message.refusal || choice.finish_reason === 'content_filter') {
        return { issue: 'refusal', text: null, usage };
      }
      if (choice.finish_reason !== 'stop') return { issue: 'incomplete', text: null, usage };
      return { text: choice.message.content, usage };
    },
  };
}
