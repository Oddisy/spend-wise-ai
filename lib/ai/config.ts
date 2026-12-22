import 'server-only';
import { AIError, type ProviderName } from './contracts';

export interface LiveConfig<Name extends Exclude<ProviderName, 'mock'>> {
  name: Name;
  model: string;
  apiKey: string;
  structured: boolean;
}

export type ProviderConfig = { name: 'mock'; model: 'offline' }
  | LiveConfig<'openai'> | LiveConfig<'openrouter'>;

export function providerConfig(env = process.env): ProviderConfig {
  const name = env.AI_PROVIDER;
  if (name === 'mock') return { name, model: 'offline' };
  if (name !== 'openai' && name !== 'openrouter') throw new AIError('configuration');

  const direct = name === 'openai';
  const model = (direct ? env.OPENAI_MODEL : env.OPENROUTER_MODEL)?.trim();
  const apiKey = (direct ? env.OPENAI_API_KEY : env.OPENROUTER_API_KEY)?.trim();
  const flag = direct ? env.OPENAI_STRUCTURED_OUTPUTS : env.OPENROUTER_STRUCTURED_OUTPUTS;
  // Reject reused credentials and accidental secrets in the telemetry model label.
  const otherKey = (direct ? env.OPENROUTER_API_KEY : env.OPENAI_API_KEY)?.trim();
  const credentials = [apiKey, otherKey, env.UPSTASH_REDIS_REST_TOKEN, env.CLERK_SECRET_KEY];
  if (!model || !/^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,127}$/.test(model) ||
      /^(sk[-_]|pk_|Bearer)/i.test(model) || model.includes('://') ||
      !apiKey || /\s/.test(apiKey) || apiKey === otherKey ||
      credentials.some(value => value && model.includes(value)) ||
      (direct && apiKey.startsWith('sk-or-')) ||
      (!direct && /^sk-(?!or-)/.test(apiKey)) ||
      (flag !== undefined && flag !== 'true' && flag !== 'false')) {
    throw new AIError('configuration');
  }
  return { name, model, apiKey, structured: flag === undefined ? direct : flag === 'true' };
}
