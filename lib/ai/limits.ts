import 'server-only';
import { createHash } from 'node:crypto';
import { AIError, type Feature } from './contracts';

export interface RateLimiter {
  // Return the seconds until the next allowed request, or zero if allowed.
  consume(key: string, limit: number, signal: AbortSignal): Promise<number>;
}

const windowSeconds = 60;
const defaults = { category: 20, insights: 5, answer: 10 };

export function developmentLimiter(now = Date.now): RateLimiter {
  const windows = new Map<string, { count: number; until: number }>();
  let sweep = 0;
  return {
    async consume(key, limit) {
      const time = now();
      if (time >= sweep) {
        for (const [id, bucket] of windows) if (bucket.until <= time) windows.delete(id);
        sweep = time + windowSeconds * 1000;
      }
      let bucket = windows.get(key);
      if (!bucket || time >= bucket.until) {
        bucket = { count: 0, until: time + windowSeconds * 1000 };
        windows.set(key, bucket);
      }
      if (bucket.count >= limit) return Math.ceil((bucket.until - time) / 1000);
      bucket.count++;
      return 0;
    },
  };
}

// Atomic across instances. Set expiry on the first request, never extend on denial.
const script = `
local n = redis.call('INCR', KEYS[1])
if n == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end
if n > tonumber(ARGV[2]) then return math.max(1, redis.call('TTL', KEYS[1])) end
return 0`;

export function redisLimiter(url: string, token: string): RateLimiter {
  return {
    async consume(key, limit, signal) {
      const response = await fetch(url, {
        method: 'POST', cache: 'no-store', redirect: 'error', signal,
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: JSON.stringify(['EVAL', script, '1', key, String(windowSeconds), String(limit)]),
      });
      if (!response.ok) throw new AIError('limiter');
      const data = await response.json();
      if (data.error || !Number.isSafeInteger(data.result) || data.result < 0) throw new AIError('limiter');
      return data.result;
    },
  };
}

const memory = developmentLimiter();

function configuredLimiter(): RateLimiter {
  const store = process.env.AI_RATE_LIMIT_STORE;
  const local = process.env.NODE_ENV === 'development' || process.env.NODE_ENV === 'test';
  if (local && (!store || store === 'memory')) return memory;
  const url = process.env.UPSTASH_REDIS_REST_URL?.trim();
  const token = process.env.UPSTASH_REDIS_REST_TOKEN?.trim();
  if (store !== 'redis' || !url || !/^https:\/\/[a-z0-9.-]+\/?$/i.test(url) || !token) {
    throw new AIError('limiter');
  }
  return redisLimiter(url, token);
}

export async function checkLimit(userId: string, feature: Feature, signal: AbortSignal) {
  const raw = process.env[`AI_LIMIT_${feature.toUpperCase()}`];
  const limit = raw === undefined ? defaults[feature] : Number(raw);
  if (!Number.isSafeInteger(limit) || limit < 1) throw new AIError('limiter');
  const digest = createHash('sha256').update(userId).digest('hex');
  let retryAfter;
  try {
    retryAfter = await configuredLimiter().consume(`spendwise:ai:${feature}:${digest}`, limit, signal);
  } catch {
    throw new AIError('limiter');
  }
  if (retryAfter) throw new AIError('rate_limited', retryAfter);
}
