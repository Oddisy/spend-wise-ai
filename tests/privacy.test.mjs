import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { compileFunction } from 'node:vm';
import ts from 'typescript';

// Only injected imports are available. Never initialise Clerk, Prisma or a live AI client.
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
  }, logger, { env: { OPENROUTER_MODEL: 'PRIVATE-model' } });
  return exports;
}

function fixture(userId = 'user-A') {
  const logs = [], reads = [], writes = [], prompts = [];
  const log = (...args) => logs.push(args);
  const logger = { log, error: log, warn: log, debug: log, info: log };
  const record = {
    async findMany(query) {
      reads.push(query);
      return [{ date: new Date(), createdAt: new Date(), amount: 123.45, text: 'PRIVATE', category: 'Food' }];
    },
    async create(query) {
      writes.push(query);
      return { ...query.data, date: new Date(query.data.date) };
    },
  };
  const provider = {
    content: '[{"message":"PRIVATE response"}]',
    async create(request) {
      prompts.push(request);
      if (provider.failure) throw provider.failure;
      return { choices: [{ message: { content: provider.content } }] };
    },
  };
  const imports = {
    '@clerk/nextjs/server': { auth: async () => ({ userId }) },
    'next/cache': { revalidatePath() {} },
    'next/server': { NextResponse: Response },
    '@/lib/db': { db: { record } },
    '@/lib/checkuser': { async ensureUser(id) { assert.equal(id, userId); } },
    openai: { default: class {
      constructor(options) {
        provider.options = options;
        this.chat = { completions: provider };
      }
    } },
  };
  const read = path => load(path, imports, logger);
  imports['@/lib/ai'] = imports['../../../lib/ai'] = read('lib/ai.ts');
  const { POST } = read('app/api/suggest-category/route.ts');
  return {
    logs, reads, writes, prompts, record, provider,
    post: body => POST(new Request('https://example.org/api/suggest-category', { method: 'POST', body })),
    add: read('app/actions/addExpensesRecord.tsx').default,
    chart: read('app/actions/getRecord.ts').default,
    totals: read('app/actions/getUserRecord.ts').default,
    range: read('app/actions/getHighestLowestExpense.ts').default,
    insights: read('app/actions/getAllAiInsights.tsx').getAIInsights,
    answer: read('app/actions/generateInsightAnswer.tsx').generateInsightAnswer,
  };
}

test('signed-out financial reads stop before database access and inference', async () => {
  const f = fixture(null);
  await Promise.all([f.chart(), f.totals(), f.range(), f.insights(), f.answer('PRIVATE')]);
  assert.deepEqual([f.reads, f.prompts, f.logs], [[], [], []]);
});

test('all five reads use the session owner, select only consumed fields and never log results', async () => {
  for (const id of ['user-A', 'user-B']) {
    const f = fixture(id);
    await f.chart();
    assert.equal((await f.totals()).record, 123.45);
    assert.equal((await f.range()).highestExpense, 123.45);
    assert.equal((await f.insights())[0].message, 'PRIVATE response');
    await f.answer('PRIVATE');
    const aiFields = { amount: true, category: true, text: true, createdAt: true };
    assert.deepEqual(f.reads.map(q => q.select), [
      { date: true, amount: true }, { amount: true }, { amount: true }, aiFields, aiFields,
    ]);
    for (const query of f.reads) assert.equal(query.where.userId, id);
    assert.equal(f.reads[0].take, 10);
    for (const query of f.reads.slice(3)) {
      assert.equal(query.take, 50);
      assert.ok(query.where.createdAt.gte instanceof Date);
      assert.deepEqual(query.orderBy, { createdAt: 'desc' });
    }
    assert.equal(f.prompts.length, 2);
    assert.deepEqual(f.logs, []);
  }
});

test('expense creation returns only the form fields and ignores forged ownership', async () => {
  const f = fixture();
  const form = new FormData();
  const fields = { text: 'PRIVATE', amount: '123.45', category: 'Food', date: '2026-01-02', userId: 'other' };
  for (const [key, value] of Object.entries(fields)) form.set(key, value);
  const result = await f.add(form);
  assert.equal(f.writes[0].data.userId, 'user-A');
  assert.deepEqual(f.writes[0].select, { text: true, amount: true, category: true, date: true });
  assert.deepEqual(Object.keys(result.data).sort(), ['amount', 'category', 'date', 'text']);
  assert.deepEqual(f.logs, []);
});

test('provider, parsing and database failures log only fixed operational messages', async () => {
  const f = fixture();
  assert.equal(f.provider.options.logLevel, 'off');
  for (const content of [null, 'PRIVATE malformed response']) {
    f.provider.content = content;
    assert.equal((await f.insights())[0].id, 'fallback-1');
  }
  f.provider.failure = new Error('PRIVATE simulated credential and user-A');
  await f.post('{"description":"PRIVATE"}');
  await f.post('PRIVATE malformed request');
  await f.insights();
  await f.answer('PRIVATE');
  f.record.findMany = async () => { throw new Error('PRIVATE 123.45 person@example.test'); };
  await Promise.all([f.chart(), f.totals(), f.range(), f.insights(), f.answer('PRIVATE')]);
  const allowed = new Set([
    'AI completion attempt failed', 'Expense categorisation failed', 'Category suggestion request failed',
    'AI insight generation failed', 'AI answer generation failed', 'Expense total retrieval failed',
    'Expense range retrieval failed', 'Insight retrieval failed', 'Insight answer request failed',
  ]);
  for (const args of f.logs) {
    assert.equal(args.length, 1);
    assert.ok(allowed.has(args[0]));
  }
  assert.deepEqual(new Set(f.logs.flat()), allowed);
});

test('contact and financial components only log fixed error messages', () => {
  for (const [path, allowed] of [
    ['app/(marketing)/contact/page.tsx', []],
    ['components/AllAiInsights.tsx', ['Insight loading failed']],
    ['components/ExpenseStats.tsx', ['Expense statistics failed']],
  ]) {
    const source = readFileSync(new URL('../' + path, import.meta.url), 'utf8');
    const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest);
    function visit(node) {
      if (ts.isCallExpression(node) && node.expression.getText(file).startsWith('console')) {
        assert.equal(node.expression.getText(file), 'console.error');
        assert.equal(node.arguments.length, 1);
        assert.ok(ts.isStringLiteral(node.arguments[0]) && allowed.includes(node.arguments[0].text));
      }
      ts.forEachChild(node, visit);
    }
    visit(file);
  }
});
