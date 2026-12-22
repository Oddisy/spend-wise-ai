import type { expenseCategory } from '../expenseValidation';
import type { z } from 'zod';

export type Feature = 'category' | 'insights' | 'answer';
export type ProviderName = 'openai' | 'openrouter' | 'mock';
export type Failure = 'configuration' | 'authentication' | 'invalid_request' | 'rate_limited'
  | 'timeout' | 'cancelled' | 'network' | 'server' | 'unavailable' | 'limiter'
  | 'invalid_output' | 'refusal' | 'incomplete';

export class AIError extends Error {
  constructor(readonly code: Failure, readonly retryAfter?: number) {
    super(code);
  }
}

export interface TokenUsage {
  inputTokens?: number;
  outputTokens?: number;
}

export interface ProviderRequest {
  feature: Feature;
  instructions: string;
  input: string;
  maxTokens: number;
  schema: Record<string, unknown>;
}

export interface ProviderReply {
  text: string | null;
  issue?: 'refusal' | 'incomplete' | 'unavailable' | 'invalid_output';
  usage?: TokenUsage;
}

export interface Provider {
  complete(request: ProviderRequest, signal: AbortSignal): Promise<ProviderReply>;
}

export interface Task<T> {
  request: ProviderRequest;
  validate(value: unknown): T;
}

export type Inference<T> =
  | { ok: true; data: T; mock: boolean }
  | { ok: false; reason: Failure; retryAfter?: number };

export type Category = z.infer<typeof expenseCategory>;
export type Classification =
  | { status: 'success'; category: Category; mock: boolean }
  | { status: 'ambiguous'; mock: boolean }
  | { status: 'unavailable' | 'invalid_output' | 'rate_limited'; retryAfter?: number };

export interface AIInsight {
  id: string;
  type: 'warning' | 'info' | 'success' | 'tip';
  title: string;
  message: string;
  evidenceId?: string;
}
