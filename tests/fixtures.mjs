import { readFileSync } from 'node:fs';
import { compileFunction } from 'node:vm';
import ts from 'typescript';
import { z } from 'zod';
import { createHash } from 'node:crypto';
import OpenAI, { APIConnectionError, APIConnectionTimeoutError, APIUserAbortError } from 'openai';

// Transpile the real modules in memory. Only explicitly supplied imports are available,
// so a test cannot accidentally initialise Clerk, Prisma or a live AI client.
const compiled = new Map();
export function load(path, imports, logger, env = {}, fetchStub) {
  if (!compiled.has(path)) {
    const source = readFileSync(new URL('../' + path, import.meta.url), 'utf8');
    const { outputText } = ts.transpileModule(source, {
      fileName: path,
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX },
    });
    compiled.set(path, compileFunction(outputText, ['exports', 'require', 'console', 'process', 'fetch'], {
      filename: path,
    }));
  }
  const exports = {};
  compiled.get(path)(exports, name => {
    if (!Object.hasOwn(imports, name)) throw new Error('Unexpected import: ' + name);
    return imports[name];
  }, logger, { env }, fetchStub);
  return exports;
}

export const money = load('lib/finance/money.ts', {});
export const periods = load('lib/finance/period.ts', {});
export const validation = load('lib/expenseValidation.ts', { zod: { z }, './finance/money': money });
const finance = {
  './period': periods, './money': money, '@/lib/expenseValidation': validation,
};
export const analysis = load('lib/finance/analysis.ts', finance);
finance['./analysis'] = analysis;
export const summary = load('lib/finance/summary.ts', finance);
finance['./summary'] = summary;
const valid = { text: '  Rice  ', category: 'Food', date: '2024-02-29', amount: '12.50' };
export function form(overrides = {}) {
  const data = new FormData();
  for (const [key, value] of Object.entries({ ...valid, ...overrides })) data.set(key, value);
  return data;
}

export function fixture(userId = 'user-A', overrides = {}) {
  const env = {
    NODE_ENV: 'test', AI_PROVIDER: 'openrouter', OPENROUTER_MODEL: 'vendor/test-model',
    OPENROUTER_API_KEY: 'synthetic-router', ...overrides,
  };
  const telemetry = [];
  const session = { userId };
  const logs = [], reads = [], writes = [], lookups = [], creates = [], prompts = [];
  const log = (...args) => logs.push(args);
  const logger = { log, error: log, warn: log, debug: log, info: (...args) => telemetry.push(args) };
  const profile = {
    id: userId,
    primaryEmailAddress: { emailAddress: 'Test@Example.org', verification: { status: 'verified' } },
  };
  const db = {
    record: {
      findMany: async query => {
        reads.push(query);
        return [{ date: new Date(), createdAt: new Date(), amount: 123.45, text: 'PRIVATE', category: 'Food' }];
      },
      create: async ({ data }) => { writes.push(data); return data; },
    },
    user: {
      findUnique: async query => { lookups.push(query); return null; },
      create: async ({ data }) => { creates.push(data); return data; },
    },
  };
  const provider = {
    content: '{"category":"Food"}', calls: [], clients: [],
    fetch: async () => { throw new Error('Unexpected REST request'); },
  };
  const create = api => async (request, options) => {
    prompts.push(request);
    provider.calls.push({ api, options });
    if (provider.failure) throw provider.failure;
    if (provider.handler) return provider.handler(request, options);
    if (api === 'responses') {
      return { status: 'completed', output: [], output_text: provider.content, usage: provider.usage };
    }
    return { choices: [{ finish_reason: 'stop', message: { content: provider.content } }], usage: provider.usage };
  };
  const imports = {
    'server-only': {}, 'node:crypto': { createHash },
    '../expenseValidation': validation, '../finance/summary': summary,
    ...finance, './finance/summary': summary, zod: { z },
    react: { cache: fn => fn },
    '@clerk/nextjs/server': { auth: async () => session, currentUser: async () => profile },
    'next/cache': { revalidatePath() {} },
    'next/server': { NextResponse: Response },
    '@/lib/db': { db }, './db': { db },
    '@/lib/expenseValidation': validation, './expenseValidation': validation,
    openai: { APIConnectionError, APIConnectionTimeoutError, APIUserAbortError, default: class {
      constructor(options) {
        provider.options = options;
        provider.clients.push(options);
        // Exercise the installed SDK against an injected offline HTTP transport when requested.
        if (provider.transport) {
          return new OpenAI({
            organization: null, project: null, webhookSecret: null,
            ...options, fetch: provider.transport,
          });
        }
        this.chat = { completions: { create: create('chat') } };
        this.responses = { create: create('responses') };
      }
    } },
  };
  const read = path => load(path, imports, logger, env, (...args) => provider.fetch(...args));
  for (const modulePath of ['contracts', 'config', 'limits', 'policy', 'providers/openai',
    'providers/openrouter', 'providers/mock', 'tasks', 'service']) {
    const loaded = read('lib/ai/' + modulePath + '.ts');
    imports['./' + modulePath] = loaded;
    imports['./ai/' + modulePath] = loaded;
    imports['../' + modulePath] = loaded;
  }
  imports['@/lib/finance/read'] = read('lib/finance/read.ts');
  imports['@/lib/checkuser'] = read('lib/checkuser.ts');
  imports['@/lib/ai'] = read('lib/ai.ts');
  const { POST } = read('app/api/suggest-category/route.ts');
  return {
    logs, reads, writes, lookups, creates, prompts, db, profile, provider, env, session, telemetry,
    ai: imports['@/lib/ai'], policy: imports['./policy'], limits: imports['./limits'],
    mockProvider: imports['./providers/mock'].mockProvider,
    post: body => POST(new Request('https://example.org/api/suggest-category', {
      method: 'POST', body, headers: { 'Content-Type': 'application/json' },
    })),
    add: read('app/actions/addExpensesRecord.tsx').default,
    chart: read('app/actions/getRecord.ts').default,
    totals: read('app/actions/getUserRecord.ts').default,
    range: read('app/actions/getHighestLowestExpense.ts').default,
    insights: read('app/actions/getAllAiInsights.tsx').getAIInsights,
    answer: read('app/actions/generateInsightAnswer.tsx').generateInsightAnswer,
  };
}
