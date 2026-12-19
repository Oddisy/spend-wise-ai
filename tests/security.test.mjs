import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { compileFunction } from 'node:vm';
import ts from 'typescript';
import { z } from 'zod';

// Transpile the real modules in memory. Only explicitly supplied imports are available,
// so a test cannot accidentally initialise Clerk, Prisma or a live AI client.
const compiled = new Map();
function load(path, imports, logger) {
  if (!compiled.has(path)) {
    const source = readFileSync(new URL('../' + path, import.meta.url), 'utf8');
    const { outputText } = ts.transpileModule(source, {
      fileName: path,
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
    });
    compiled.set(path, compileFunction(outputText, ['exports', 'require', 'console', 'process'], {
      filename: path,
    }));
  }
  const exports = {};
  compiled.get(path)(exports, name => {
    if (!Object.hasOwn(imports, name)) throw new Error('Unexpected import: ' + name);
    return imports[name];
  }, logger, { env: {} });
  return exports;
}

const validation = load('lib/expenseValidation.ts', { zod: { z } });
const valid = { text: '  Rice  ', category: 'Food', date: '2024-02-29', amount: '12.50' };
function form(overrides = {}) {
  const data = new FormData();
  for (const [key, value] of Object.entries({ ...valid, ...overrides })) data.set(key, value);
  return data;
}

function fixture(userId = 'user-A') {
  const logs = [], reads = [], writes = [], lookups = [], creates = [], prompts = [];
  const log = (...args) => logs.push(args);
  const logger = { log, error: log, warn: log, debug: log, info: log };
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
    content: 'Food',
    create: async request => {
      prompts.push(request);
      if (provider.failure) throw provider.failure;
      return { choices: [{ message: { content: provider.content } }] };
    },
  };
  const imports = {
    '@clerk/nextjs/server': { auth: async () => ({ userId }), currentUser: async () => profile },
    'next/cache': { revalidatePath() {} },
    'next/server': { NextResponse: Response },
    '@/lib/db': { db }, './db': { db },
    '@/lib/expenseValidation': validation, './expenseValidation': validation,
    openai: { default: class {
      constructor(options) {
        provider.options = options;
        this.chat = { completions: provider };
      }
    } },
  };
  const read = path => load(path, imports, logger);
  imports['@/lib/checkuser'] = read('lib/checkuser.ts');
  imports['@/lib/ai'] = read('lib/ai.ts');
  const { POST } = read('app/api/suggest-category/route.ts');
  return {
    logs, reads, writes, lookups, creates, prompts, db, profile, provider,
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

test('signed-out requests stop before parsing, database access and inference', async () => {
  const f = fixture(null);
  assert.equal((await f.post('{')).status, 401);
  assert.equal((await f.post('{"description":"rice"}')).status, 401);
  assert.ok((await f.add(form())).error);
  await Promise.all([f.chart(), f.totals(), f.range(), f.insights(), f.answer('why')]);
  for (const calls of [f.reads, f.lookups, f.creates, f.writes, f.prompts]) assert.equal(calls.length, 0);
});

test('all five reads scope by session ID and select only required fields', async () => {
  for (const id of ['user-A', 'user-B']) {
    const f = fixture(id);
    f.provider.content = '[{"message":"PRIVATE"}]';
    await f.chart();
    await f.totals();
    await f.range();
    await f.insights();
    await f.answer('PRIVATE');
    const aiFields = { amount: true, category: true, text: true, createdAt: true };
    assert.deepEqual(f.reads.map(q => q.select), [
      { date: true, amount: true }, { amount: true }, { amount: true }, aiFields, aiFields,
    ]);
    for (const query of f.reads) assert.equal(query.where.userId, id);
    assert.equal(f.reads[0].take, 10);
    assert.equal(f.prompts.length, 2);
    assert.deepEqual(f.logs, []);
  }
});

test('malformed and oversized category requests never reach inference', async () => {
  const f = fixture();
  for (const body of ['', '{', 'null', '[]', '{}', '{"description":"a","extra":true}',
    ...[null, 42, {}, [], '', '   ', '\n\t', 'a\0b', 'a'.repeat(501)]
      .map(description => JSON.stringify({ description }))]) {
    assert.equal((await f.post(body)).status, 400);
  }
  assert.equal(f.prompts.length, 0);
});

test('category requests trim input, accept the limit and allow only known suggestions', async () => {
  const f = fixture();
  const res = await f.post('{"description":"  Rice  "}');
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { category: 'Food' });
  assert.match(f.prompts[0].messages[1].content, /"Rice"/);
  f.provider.content = 'unknown category';
  const limit = await f.post(JSON.stringify({ description: 'x'.repeat(500) }));
  assert.deepEqual(await limit.json(), { category: 'Other' });
  assert.equal(f.prompts.length, 2);
});

test('invalid amounts, dates, descriptions and categories stop before provisioning', async () => {
  const f = fixture();
  const cases = {
    amount: ['', ' ', '-1', 'NaN', 'Infinity', '1e3', '12bad', '1.005', '1,000', '0x10',
      '1.', ' 12', '9'.repeat(400), '9007199254740993.01'],
    date: ['', '2026-02-29', '2026-02-30', '2026-04-31', '2026-13-01', '2026-1-1', '0000-01-01'],
    category: ['', 'food', 'Unknown'],
    text: ['', '  ', 'a'.repeat(501), 'a\0b'],
  };
  for (const [key, values] of Object.entries(cases)) {
    for (const value of values) assert.ok((await f.add(form({ [key]: value }))).error, key + ': ' + value);
    const missing = form();
    missing.delete(key);
    assert.ok((await f.add(missing)).error);
  }
  assert.deepEqual([f.lookups, f.creates, f.writes], [[], [], []]);
});

test('first write provisions by Clerk ID, ignores forged identity and preserves noon UTC', async () => {
  const f = fixture();
  const result = await f.add(form({ userId: 'user-B' }));
  assert.equal(f.creates.length, 1);
  assert.equal(f.creates[0].clerkUserid, 'user-A');
  assert.equal(f.creates[0].email, 'test@example.org');
  assert.equal(f.writes[0].userId, 'user-A');
  assert.equal(f.writes[0].text, 'Rice');
  assert.equal(f.writes[0].amount, 12.5);
  assert.equal(result.data.date, '2024-02-29T12:00:00.000Z');
});

test('existing Clerk identity is reused for all supported categories and zero amount', async () => {
  const f = fixture();
  f.db.user.findUnique = async ({ where }) => ({ clerkUserid: where.clerkUserid });
  for (const category of validation.expenseCategory.options) {
    const result = await f.add(form({ category, text: 'a'.repeat(500), amount: '0' }));
    assert.equal(result.data.category, category);
    assert.equal(result.data.amount, 0);
  }
  assert.equal(f.creates.length, 0);
});

test('mismatched Clerk profile or missing verified primary email fails closed', async () => {
  const f = fixture();
  f.profile.id = 'user-B';
  assert.ok((await f.add(form())).error);
  f.profile.id = 'user-A';
  f.profile.primaryEmailAddress.verification.status = 'unverified';
  assert.ok((await f.add(form())).error);
  f.profile.primaryEmailAddress = null;
  assert.ok((await f.add(form())).error);
  assert.deepEqual([f.creates, f.writes], [[], []]);
});

test('email conflict cannot link accounts, concurrent same-ID provisioning can recover', async () => {
  for (const sameId of [false, true]) {
    const f = fixture();
    f.db.user.create = async () => { throw Object.assign(new Error('PRIVATE'), { code: 'P2002' }); };
    f.db.user.findUnique = async ({ where }) => {
      f.lookups.push(where);
      return sameId && f.lookups.length === 2 ? { clerkUserid: 'user-A' } : null;
    };
    const result = await f.add(form());
    assert.deepEqual(f.lookups, [{ clerkUserid: 'user-A' }, { clerkUserid: 'user-A' }]);
    assert.equal(Boolean(result.data), sameId);
    assert.equal(f.writes.length, sameId ? 1 : 0);
    assert.deepEqual(f.logs, []);
  }
});

test('provider and database failures log fixed operational messages only', async () => {
  const f = fixture();
  assert.equal(f.provider.options.logLevel, 'off');
  f.provider.failure = new Error('PRIVATE simulated key and transaction');
  await f.post('{"description":"PRIVATE"}');
  await f.insights();
  await f.answer('PRIVATE');
  f.db.record.findMany = f.db.record.create = async () => { throw new Error('PRIVATE 123.45'); };
  await f.chart();
  await f.totals();
  await f.range();
  await f.add(form());
  assert.ok(f.logs.length > 0);
  for (const args of f.logs) {
    assert.equal(args.length, 1);
    assert.equal(typeof args[0], 'string');
    assert.doesNotMatch(args[0], /PRIVATE|123\.45|user-A/);
  }
});
