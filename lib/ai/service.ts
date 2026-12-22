import 'server-only';
import { AIError, type Inference, type Provider, type Task, type TokenUsage } from './contracts';
import { providerConfig, type ProviderConfig } from './config';
import { checkLimit } from './limits';
import { bounded, classify, policy, withRetries } from './policy';
import { mockProvider } from './providers/mock';
import { openAIProvider } from './providers/openai';
import { openRouterProvider } from './providers/openrouter';

function adapter(config: ProviderConfig): Provider {
  switch (config.name) {
    case 'mock': return mockProvider();
    case 'openai': return openAIProvider(config);
    case 'openrouter': return openRouterProvider(config);
  }
}

function tokens(count?: number) {
  return count !== undefined && Number.isSafeInteger(count) && count >= 0 ? count : null;
}

export async function infer<T>(userId: string, task: Task<T>, signal?: AbortSignal): Promise<Inference<T>> {
  const start = performance.now();
  const deadline = start + policy.deadlineMs;
  const { feature } = task.request;
  let config: ProviderConfig | undefined;
  let usage: TokenUsage | undefined;
  let retries = 0;
  let failure: AIError | undefined;
  try {
    if (!userId) throw new AIError('authentication');
    config = providerConfig();
    await bounded(1500, signal, abort => checkLimit(userId, feature, abort));
    const provider = adapter(config);
    const reply = await withRetries(
      abort => provider.complete(task.request, abort), deadline, signal, () => retries++
    );
    usage = reply.usage;
    if (reply.issue) throw new AIError(reply.issue);
    try {
      if (typeof reply.text !== 'string') throw new AIError('invalid_output');
      const json = reply.text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
      const data = task.validate(JSON.parse(json));
      return { ok: true, data, mock: config.name === 'mock' };
    } catch {
      throw new AIError('invalid_output');
    }
  } catch (error) {
    failure = classify(error);
    return { ok: false, reason: failure.code, retryAfter: failure.retryAfter };
  } finally {
    // Explicit allowlist. Never spread SDK replies, errors, prompts, credentials or user data.
    console.info('ai.inference', {
      provider: config?.name ?? null, model: config?.model ?? null, feature,
      durationMs: Math.round(performance.now() - start), retries,
      inputTokens: tokens(usage?.inputTokens), outputTokens: tokens(usage?.outputTokens),
      validation: !failure ? 'passed' : failure.code === 'invalid_output' ? 'failed' : 'skipped',
      error: failure?.code ?? null, success: !failure,
    });
  }
}
