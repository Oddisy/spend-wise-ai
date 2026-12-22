import { test } from 'node:test';
import assert from 'node:assert/strict';
import { APIConnectionError } from 'openai';
import { fixture } from './fixtures.mjs';

const direct = {
  AI_PROVIDER: 'openai', OPENAI_MODEL: 'test-responses', OPENAI_API_KEY: 'synthetic-direct',
  OPENAI_BASE_URL: 'https://wrong.example.org',
};
const distributed = {
  NODE_ENV: 'production', AI_RATE_LIMIT_STORE: 'redis',
  UPSTASH_REDIS_REST_URL: 'https://redis.example.org', UPSTASH_REDIS_REST_TOKEN: 'synthetic-store',
};
const rice = '{"description":"Rice"}';
const food = '{"category":"Food"}';
const suggestion = '{"insights":[{"evidenceId":"total","recommendationId":"check_receipts"}]}';
const chat = content => ({ choices: [{ message: { content }, finish_reason: 'stop' }] });
const event = f => f.telemetry.at(-1)[1];

test('missing or invalid configuration disables inference lazily, with no credential fallback', async () => {
  for (const settings of [
    { AI_PROVIDER: undefined }, { AI_PROVIDER: 'unknown' }, { OPENROUTER_MODEL: '' },
    { OPENAI_API_KEY: 'synthetic-direct', OPENROUTER_API_KEY: '' },
    { ...direct, OPENAI_API_KEY: '' }, { ...direct, OPENAI_MODEL: '' },
    { ...direct, OPENAI_API_KEY: 'synthetic-router' },
    { ...direct, OPENAI_MODEL: 'synthetic-router' },
    { ...direct, OPENAI_API_KEY: 'sk-or-synthetic' },
    { OPENROUTER_API_KEY: 'sk-proj-synthetic' }, { OPENROUTER_STRUCTURED_OUTPUTS: 'maybe' },
  ]) {
    const f = fixture('user-A', settings);
    assert.equal((await f.totals()).metrics.totalMinor, 12345);
    assert.equal(f.telemetry.length, 0);
    const response = await f.post(rice);
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), { status: 'unavailable' });
    assert.equal(event(f).error, 'configuration');
    assert.equal(f.provider.clients.length, 0);
  }
});

test('OpenAI uses Responses, isolated credentials, native schema, no storage or SDK retries', async () => {
  const f = fixture('user-A', direct);
  f.provider.usage = { input_tokens: 21, output_tokens: 8 };
  assert.equal((await f.post(rice)).status, 200);
  const options = f.provider.options;
  assert.equal(options.apiKey, direct.OPENAI_API_KEY);
  assert.equal(options.baseURL, 'https://api.openai.com/v1');
  assert.equal(options.maxRetries, 0);
  assert.equal(options.timeout, 8000);
  assert.equal(options.logLevel, 'off');
  const [request] = f.prompts;
  assert.equal(f.provider.calls[0].api, 'responses');
  assert.ok(f.provider.calls[0].options.signal instanceof AbortSignal);
  assert.equal(request.store, false);
  assert.equal(request.model, direct.OPENAI_MODEL);
  assert.equal(request.text.format.type, 'json_schema');
  assert.equal(request.text.format.strict, true);
  assert.equal(request.text.format.schema.additionalProperties, false);
  assert.deepEqual(request.text.format.schema.required, ['category']);
  assert.ok(request.max_output_tokens > 0);
  assert.equal(event(f).inputTokens, 21);
  assert.equal(event(f).outputTokens, 8);
  assert.equal(event(f).validation, 'passed');
  assert.equal(event(f).provider, 'openai');
});

test('installed SDK sends each synthetic key only to its configured host via offline fetch', async () => {
  for (const isDirect of [true, false]) {
    const f = fixture('user-A', { ...direct, AI_PROVIDER: isDirect ? 'openai' : 'openrouter' });
    const captures = [];
    f.provider.transport = async (url, init) => {
      captures.push({ url: String(url), headers: new Headers(init.headers), body: JSON.parse(init.body) });
      return Response.json(isDirect ? {
        object: 'response', status: 'completed',
        output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: food }] }],
      } : chat(food));
    };
    assert.equal((await f.post(rice)).status, 200);
    assert.equal(captures.length, 1);
    const [wire] = captures;
    assert.equal(wire.url, isDirect ? 'https://api.openai.com/v1/responses' : 'https://openrouter.ai/api/v1/chat/completions');
    assert.equal(wire.headers.get('authorization'), isDirect ? 'Bearer synthetic-direct' : 'Bearer synthetic-router');
    assert.doesNotMatch(JSON.stringify(wire.body), /synthetic-/);
    assert.equal(wire.headers.get('x-stainless-retry-count'), '0');
    assert.equal(wire.body.model, isDirect ? 'test-responses' : 'vendor/test-model');
  }
});

test('OpenAI analytical requests use only grounded summary and verified evidence', async () => {
  const f = fixture('user-A', direct);
  f.provider.content = suggestion;
  const [card] = await f.insights();
  assert.equal(card.evidenceId, 'total');
  assert.match(card.title, /\$123\.45/);
  f.provider.content = '{"evidenceId":"total","recommendationId":"check_receipts"}';
  assert.match(await f.answer(card.evidenceId), /\$123\.45/);
  assert.deepEqual(f.prompts.map(p => p.text.format.name), ['insights', 'answer']);
  assert.ok(f.prompts.every(p => p.store === false));
  assert.doesNotMatch(JSON.stringify(f.prompts), /user-A|PRIVATE|createdAt|description|synthetic-direct/);
  f.provider.content = '{"insights":[{"evidenceId":"invented","recommendationId":"check_entries"}]}';
  assert.equal((await f.insights())[0].id, 'fallback-1');
  assert.equal(event(f).error, 'invalid_output');
});

test('OpenAI refuses partial results and explicit refusals even alongside valid text', async () => {
  for (const [reason, response] of [
    ['incomplete', { status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' } }],
    ['refusal', { status: 'completed', output: [{ type: 'message', content: [{ type: 'refusal', refusal: 'PRIVATE' }] }] }],
    ['unavailable', { status: 'failed' }],
  ]) {
    const f = fixture('user-A', direct);
    f.provider.handler = () => ({ ...response, output_text: food, usage: { input_tokens: 5 } });
    assert.equal((await f.post(rice)).status, 503);
    assert.equal(event(f).error, reason);
    assert.equal(event(f).inputTokens, 5);
    assert.equal(f.prompts.length, 1);
  }
});

test('OpenRouter uses only its own model and enables schema routing only when declared', async () => {
  for (const flag of ['false', 'true']) {
    const f = fixture('user-A', { OPENAI_API_KEY: 'synthetic-direct', OPENROUTER_STRUCTURED_OUTPUTS: flag });
    f.provider.usage = { prompt_tokens: 10, completion_tokens: 0 };
    assert.equal((await f.post(rice)).status, 200);
    assert.equal(f.provider.options.apiKey, 'synthetic-router');
    assert.equal(f.provider.options.maxRetries, 0);
    assert.equal(f.provider.options.organization, null);
    assert.equal(f.provider.options.project, null);
    assert.equal(f.provider.calls[0].api, 'chat');
    assert.equal(f.prompts[0].model, 'vendor/test-model');
    assert.equal(f.prompts[0].response_format?.type, flag === 'true' ? 'json_schema' : undefined);
    assert.equal(f.prompts[0].provider?.require_parameters, flag === 'true' ? true : undefined);
    assert.equal(event(f).inputTokens, 10);
    assert.equal(event(f).outputTokens, 0);
    f.provider.handler = () => ({ choices: [{ finish_reason: 'length', message: { content: food } }] });
    assert.equal((await f.post(rice)).status, 503);
    assert.equal(event(f).error, 'incomplete');
  }
});

test('mock is explicit, deterministic, labelled on every surface and can simulate failures', async () => {
  const f = fixture('user-A', { AI_PROVIDER: 'mock', OPENROUTER_API_KEY: '' });
  for (let i = 0; i < 2; i++) {
    assert.deepEqual(await (await f.post(rice)).json(), { status: 'success', category: 'Food', mock: true });
  }
  assert.deepEqual(await (await f.post('{"description":"unknown"}')).json(), { status: 'ambiguous', mock: true });
  const [card] = await f.insights();
  assert.match(card.title, /^Offline demo .*\$123\.45/);
  assert.match(await f.answer(card.evidenceId), /^Offline demo /);
  assert.equal(f.provider.clients.length, 0);
  assert.equal(event(f).inputTokens, null);
  assert.equal(event(f).outputTokens, null);
  await assert.rejects(f.mockProvider('network').complete({}, new AbortController().signal), { code: 'network' });
});

test('Other, ambiguity, invalid output, rate limit and outage are distinct category outcomes', async () => {
  const f = fixture();
  f.provider.content = '{"category":"Other"}';
  assert.deepEqual(await (await f.post(rice)).json(), { status: 'success', category: 'Other', mock: false });
  f.provider.content = '{"category":null}';
  assert.deepEqual(await (await f.post(rice)).json(), { status: 'ambiguous', mock: false });
  for (const value of ['Food', '{"category":"Food","unsafe":true}', '{}', 'null']) {
    f.provider.content = value;
    const response = await f.post(rice);
    assert.equal(response.status, 502);
    assert.deepEqual(await response.json(), { status: 'invalid_output' });
    assert.equal(event(f).validation, 'failed');
  }
  for (const [status, expected] of [[429, 'rate_limited'], [403, 'unavailable']]) {
    f.provider.failure = { status };
    const response = await f.post(rice);
    assert.equal(response.status, status === 429 ? 429 : 503);
    assert.deepEqual(await response.json(), { status: expected });
  }
});

test('permanent authentication and request errors never retry or change providers', async () => {
  for (const status of [400, 401, 403, 404, 422, 429]) {
    const f = fixture('user-A', direct);
    f.provider.failure = { status };
    await f.post(rice);
    assert.equal(f.prompts.length, 1);
    assert.equal(event(f).retries, 0);
    assert.equal(event(f).provider, 'openai');
    assert.equal(event(f).success, false);
  }
});

test('one bounded retry handles transient failure, with no hidden SDK retries', async () => {
  const f = fixture();
  f.policy.policy.backoffMs = 5;
  f.provider.handler = () => {
    if (f.prompts.length === 1) throw new APIConnectionError({ message: 'PRIVATE' });
    return chat(food);
  };
  assert.equal((await f.post(rice)).status, 200);
  assert.equal(f.prompts.length, 2);
  assert.equal(event(f).retries, 1);
  let attempts = 0;
  f.provider.transport = async () => {
    attempts++;
    return Response.json({ error: { message: 'PRIVATE' } }, { status: 503 });
  };
  assert.equal((await f.post(rice)).status, 503);
  assert.equal(attempts, 2);
  assert.equal(event(f).error, 'server');
});

test('timeout aborts pending work even for an uncooperative transport and respects deadline', async () => {
  const f = fixture();
  Object.assign(f.policy.policy, { attemptMs: 15, deadlineMs: 1000, backoffMs: 1 });
  f.provider.handler = () => new Promise(() => {});
  assert.equal((await f.post(rice)).status, 503);
  assert.equal(f.prompts.length, 2);
  assert.ok(f.provider.calls.every(call => call.options.signal.aborted));
  assert.equal(event(f).error, 'timeout');
  Object.assign(f.policy.policy, { attemptMs: 1000, deadlineMs: 20, backoffMs: 100 });
  await f.post(rice);
  assert.equal(event(f).retries, 0);
  assert.equal(event(f).error, 'timeout');
});

test('caller cancellation aborts an active provider and stops retrying', async () => {
  const f = fixture();
  const controller = new AbortController();
  f.provider.handler = () => {
    controller.abort();
    return new Promise(() => {});
  };
  const result = await f.ai.categorizeExpense('user-A', 'Rice', controller.signal);
  assert.equal(result.status, 'unavailable');
  assert.equal(event(f).error, 'cancelled');
  assert.equal(f.prompts.length, 1);
  assert.ok(f.provider.calls[0].options.signal.aborted);
});

test('all entry points rate-limit independently by authenticated user before inference', async () => {
  const f = fixture('user-A', { AI_LIMIT_CATEGORY: '1', AI_LIMIT_INSIGHTS: '1', AI_LIMIT_ANSWER: '1' });
  for (const user of ['user-A', 'user-B']) {
    f.session.userId = user;
    f.provider.content = food;
    assert.equal((await f.post(rice)).status, 200);
    const blocked = await f.post(rice);
    assert.equal(blocked.status, 429);
    assert.ok(Number(blocked.headers.get('retry-after')) > 0);
    f.provider.content = suggestion;
    assert.equal((await f.insights())[0].evidenceId, 'total');
    assert.match((await f.insights())[0].message, /limit reached/i);
    f.provider.content = '{"evidenceId":"total","recommendationId":"check_entries"}';
    assert.match(await f.answer('total'), /Check your expenses/);
    assert.match(await f.answer('total'), /limit reached/i);
  }
  assert.equal(f.prompts.length, 6);
  assert.equal(f.telemetry.filter(([, entry]) => entry.error === 'rate_limited').length, 6);
});

test('development limit resets on expiry without extending blocked windows', async () => {
  let time = 0;
  const limit = fixture().limits.developmentLimiter(() => time);
  assert.equal(await limit.consume('a', 1), 0);
  time = 59000;
  assert.equal(await limit.consume('a', 1), 1);
  time = 60000;
  assert.equal(await limit.consume('a', 1), 0);
});

test('production fails closed on missing, disabled, broken or malformed limiter configuration', async () => {
  for (const options of [
    { NODE_ENV: 'production' }, { NODE_ENV: 'production', AI_RATE_LIMIT_STORE: 'memory' },
    { ...distributed, UPSTASH_REDIS_REST_TOKEN: '' }, { ...distributed, AI_LIMIT_CATEGORY: '0' },
    distributed,
  ]) {
    const f = fixture('user-A', options);
    f.provider.fetch = async () => Response.json({ result: null });
    assert.equal((await f.post(rice)).status, 503);
    assert.equal(event(f).error, 'limiter');
    assert.equal(f.prompts.length, 0);
  }
});

test('distributed store uses an atomic expiring key, no raw identity and no local fallback', async () => {
  const f = fixture('PRIVATE-identity', distributed);
  const commands = [];
  f.provider.fetch = async (url, init) => {
    commands.push({ url, body: JSON.parse(init.body) });
    if (commands.length === 3) throw new Error('PRIVATE');
    return Response.json({ result: commands.length === 1 ? 0 : 12 });
  };
  assert.equal((await f.post(rice)).status, 200);
  const blocked = await f.post(rice);
  assert.equal(blocked.status, 429);
  assert.equal(blocked.headers.get('retry-after'), '12');
  assert.equal((await f.post(rice)).status, 503);
  assert.equal(f.prompts.length, 1);
  assert.equal(commands[0].body[0], 'EVAL');
  assert.match(commands[0].body[1], /EXPIRE/);
  assert.equal(commands[0].body[3], commands[1].body[3]);
  assert.doesNotMatch(JSON.stringify([commands, f.telemetry]), /PRIVATE|synthetic-store|Rice/);
});

test('telemetry allowlists metadata and never records raw errors, identities or financial data', async () => {
  const f = fixture('PRIVATE-identity', direct);
  f.provider.content = suggestion;
  await f.insights();
  f.provider.failure = Object.assign(new Error('PRIVATE synthetic-direct 123.45'), { status: 401 });
  await f.post('{"description":"PRIVATE-transaction"}');
  assert.equal(f.telemetry.length, 2);
  for (const [label, value] of f.telemetry) {
    assert.equal(label, 'ai.inference');
    assert.deepEqual(Object.keys(value).sort(), [
      'durationMs', 'error', 'feature', 'inputTokens', 'model', 'outputTokens',
      'provider', 'retries', 'success', 'validation',
    ]);
    assert.ok(value.durationMs >= 0);
    assert.equal(value.inputTokens, null);
  }
  assert.doesNotMatch(JSON.stringify([f.logs, f.telemetry]), /PRIVATE|synthetic-|123\.45|check_receipts|payment confirmations|transactionCount/);
  assert.equal(event(f).error, 'authentication');
});
