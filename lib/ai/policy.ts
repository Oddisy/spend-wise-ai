import { APIConnectionError, APIConnectionTimeoutError, APIUserAbortError } from 'openai';
import { AIError } from './contracts';

export const policy = { attemptMs: 8000, deadlineMs: 14000, retries: 1, backoffMs: 250 };

export function classify(error: unknown): AIError {
  if (error instanceof AIError) return error;
  const { status, name } = (error ?? {}) as { status?: number; name?: string };
  if (status === 401 || status === 403) return new AIError('authentication');
  if (status === 429) return new AIError('rate_limited');
  if (status === 408 || error instanceof APIConnectionTimeoutError) return new AIError('timeout');
  if (status && status >= 500 && status < 600) return new AIError('server');
  if (status && status >= 400 && status < 500) return new AIError('invalid_request');
  if (error instanceof APIConnectionError) return new AIError('network');
  if (name === 'AbortError' || error instanceof APIUserAbortError) return new AIError('cancelled');
  return new AIError('unavailable');
}

// Abort the SDK/fetch and also bound the caller's wait if a transport ignores cancellation.
export async function bounded<T>(
  ms: number, parent: AbortSignal | undefined, run: (signal: AbortSignal) => Promise<T>
): Promise<T> {
  if (parent?.aborted) throw new AIError('cancelled');
  if (ms <= 0) throw new AIError('timeout');
  const controller = new AbortController();
  const cancel = () => controller.abort(new AIError('cancelled'));
  parent?.addEventListener('abort', cancel, { once: true });
  const timer = setTimeout(() => controller.abort(new AIError('timeout')), ms);
  const aborted = new Promise<never>((_, reject) => {
    controller.signal.addEventListener('abort', () => reject(controller.signal.reason), { once: true });
  });
  try {
    return await Promise.race([run(controller.signal), aborted]);
  } finally {
    clearTimeout(timer);
    parent?.removeEventListener('abort', cancel);
  }
}

export async function withRetries<T>(
  run: (signal: AbortSignal) => Promise<T>, deadline: number,
  parent: AbortSignal | undefined, onRetry: () => void, limits = policy
): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await bounded(Math.min(limits.attemptMs, deadline - performance.now()), parent, signal => {
        if (attempt) onRetry();
        return run(signal);
      });
    } catch (error) {
      const failure = classify(error);
      if (attempt >= limits.retries || !['network', 'server', 'timeout'].includes(failure.code)) throw failure;
      const delay = limits.backoffMs * 2 ** attempt;
      if (performance.now() + delay >= deadline) throw new AIError('timeout');
      await bounded(deadline - performance.now(), parent, signal => new Promise<void>(resolve => {
        const timer = setTimeout(resolve, delay);
        signal.addEventListener('abort', () => clearTimeout(timer), { once: true });
      }));
    }
  }
}
