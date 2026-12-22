import 'server-only';
import OpenAI from 'openai';
import type { Provider } from '../contracts';
import type { LiveConfig } from '../config';
import { policy } from '../policy';

export function openAIProvider(config: LiveConfig<'openai'>): Provider {
  const client = new OpenAI({
    apiKey: config.apiKey, baseURL: 'https://api.openai.com/v1',
    timeout: policy.attemptMs, maxRetries: 0, logLevel: 'off', fetchOptions: { redirect: 'error' },
  });
  return {
    async complete(request, signal) {
      const response = await client.responses.create({
        model: config.model,
        instructions: request.instructions,
        input: request.input,
        max_output_tokens: request.maxTokens,
        store: false,
        ...(config.structured && {
          text: { format: {
            type: 'json_schema', name: request.feature, strict: true, schema: request.schema,
          } },
        }),
      }, { signal });
      const usage = {
        inputTokens: response.usage?.input_tokens, outputTokens: response.usage?.output_tokens,
      };
      if (response.status === 'incomplete' || response.incomplete_details) {
        return { issue: 'incomplete', text: null, usage };
      }
      if (response.status !== 'completed' || response.error) {
        return { issue: 'unavailable', text: null, usage };
      }
      if (!Array.isArray(response.output)) return { issue: 'invalid_output', text: null, usage };
      if (response.output.some(item => item.type === 'message' &&
          item.content.some(part => part.type === 'refusal'))) {
        return { issue: 'refusal', text: null, usage };
      }
      return { text: response.output_text, usage };
    },
  };
}
