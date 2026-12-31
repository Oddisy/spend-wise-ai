const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test, mock } = require('node:test');
const { compileFunction } = require('node:vm');
const ts = require('typescript');

// Load the actual action with a closed set of imports so Prisma and Clerk never start.
const source = readFileSync(join(__dirname, '../app/actions/getRecord.ts'), 'utf8');
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
});
const loadAction = compileFunction(outputText, ['exports', 'require', 'console']);

function setup(userId, query = async () => []) {
  const findMany = mock.fn(query);
  const log = mock.fn();
  const action = {};
  loadAction(action, (name) => {
    if (name === '@/lib/db') return { db: { record: { findMany } } };
    if (name === '@clerk/nextjs/server') return { auth: async () => ({ userId }) };
    throw new Error(`Unexpected import: ${name}`);
  }, { log, error: log });
  return { getRecords: action.default, findMany, log };
}

test('each Clerk identity scopes the only query, even with a forged argument', async () => {
  for (const userId of ['user_a', 'user_b']) {
    const { getRecords, findMany } = setup(userId);
    assert.deepEqual(await getRecords('another_user'), { records: [] });
    assert.equal(findMany.mock.callCount(), 1);
    assert.deepEqual(findMany.mock.calls[0].arguments[0].where, { userId });
  }
});

test('signed-out requests return the existing error without querying', async () => {
  const { getRecords, findMany } = setup(null);
  assert.deepEqual(await getRecords(), { error: 'User not found' });
  assert.equal(findMany.mock.callCount(), 0);
});

test('only chart fields are requested for the latest ten records without logging', async () => {
  const records = [{ date: new Date('2025-01-01'), amount: 12 }];
  const { getRecords, findMany, log } = setup('user_a', async () => records);
  assert.deepEqual(await getRecords(), { records });
  assert.deepEqual(findMany.mock.calls[0].arguments, [{
    where: { userId: 'user_a' },
    select: { date: true, amount: true },
    orderBy: { date: 'desc' },
    take: 10,
  }]);
  assert.equal(log.mock.callCount(), 0);
});

test('database failures return a generic error without logging sensitive details', async () => {
  const { getRecords, log } = setup('user_a', async () => {
    throw new Error('private query details');
  });
  assert.deepEqual(await getRecords(), { error: 'Database error' });
  assert.equal(log.mock.callCount(), 0);
});
