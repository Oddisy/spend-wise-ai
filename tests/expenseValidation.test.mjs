import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import { load, validation } from './expenseFixture.mjs';

function form(overrides = {}) {
  const fields = { text: '  Rice  ', amount: '12.50', category: 'Food', date: '2024-02-29', ...overrides };
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
}

function fixture(userId = 'user-A') {
  const ensureUser = mock.fn(async () => {});
  const create = mock.fn(async ({ data }) => data);
  const revalidatePath = mock.fn();
  const log = mock.fn();
  const add = load('app/actions/addExpensesRecord.tsx', {
    '@clerk/nextjs/server': { auth: async () => ({ userId }) },
    '@/lib/expenseValidation': validation,
    '@/lib/checkuser': { ensureUser },
    '@/lib/db': { db: { record: { create } } },
    'next/cache': { revalidatePath },
  }, { log, error: log, warn: log }).default;
  function assertNoSideEffects() {
    for (const fn of [ensureUser, create, revalidatePath, log]) assert.equal(fn.mock.callCount(), 0);
  }
  return { add, ensureUser, create, assertNoSideEffects };
}

test('signed-out submissions stop before reading any form fields', async () => {
  const f = fixture(null);
  const get = mock.fn();
  assert.match((await f.add({ get })).error, /Sign in required/);
  assert.equal(get.mock.callCount(), 0);
  f.assertNoSideEffects();
});

const invalid = {
  amount: ['', ' ', '-1', '-.50', 'NaN', 'Infinity', '-Infinity', '1e3', '12bad', '1.005', '.001',
    '0.000', '1,000', '0x10', '1.', '.', '..50', ' 12', '9'.repeat(400), '9007199254740993.01',
    String(2 ** 46), '70368744177664.01'],
  date: ['', '2026-02-29', '1900-02-29', '2026-02-30', '2026-04-31', '2026-13-01',
    '2026-1-1', '0000-01-01', '2026-01-01T00:00:00Z'],
  category: ['', 'food', 'Unknown', 'Food '],
  text: ['', '  ', 'a'.repeat(501), 'a\0b'],
};

for (const [field, values] of Object.entries(invalid)) {
  test(`invalid or missing ${field} never reaches provisioning or insertion`, async () => {
    const f = fixture();
    const missing = form();
    missing.delete(field);
    for (const input of [missing, ...values.map(value => form({ [field]: value }))]) {
      const result = await f.add(input);
      assert.ok(result.error && !result.data, field);
      assert.doesNotMatch(result.error, /unexpected error/);
    }
    f.assertNoSideEffects();
  });
}

test('decimal shorthand and whole amounts preserve their value through storage', async () => {
  const f = fixture();
  for (const [amount, expected] of [
    ['.50', 0.5], ['.5', 0.5], ['.00', 0], ['0.01', 0.01], ['00012.50', 12.5],
    ['12', 12], ['12.3', 12.3], ['70368744177663.99', 70368744177663.99],
  ]) {
    const result = await f.add(form({ amount }));
    assert.equal(result.data.amount, expected);
    assert.equal(f.create.mock.calls.at(-1).arguments[0].data.amount, expected);
  }
});

test('valid leap day uses noon UTC and trimmed text with server-owned identity', async () => {
  const f = fixture();
  const result = await f.add(form({ userId: 'user-B' }));
  assert.deepEqual(f.ensureUser.mock.calls[0].arguments, ['user-A']);
  assert.deepEqual(f.create.mock.calls[0].arguments[0].data, {
    userId: 'user-A', text: 'Rice', amount: 12.5, category: 'Food', date: new Date('2024-02-29T12:00:00Z'),
  });
  assert.deepEqual(result, {
    data: { text: 'Rice', amount: 12.5, category: 'Food', date: '2024-02-29T12:00:00.000Z' },
  });
});

test('all seven form categories accept zero and a 500-character description', async () => {
  const f = fixture();
  for (const category of ['Food', 'Transportation', 'Entertainment', 'Shopping', 'Bills', 'Healthcare', 'Other']) {
    const text = 'a'.repeat(500);
    const result = await f.add(form({ category, text, amount: '0' }));
    assert.equal(result.data.category, category);
    assert.equal(result.data.amount, 0);
    assert.equal(result.data.text, text);
  }
});
