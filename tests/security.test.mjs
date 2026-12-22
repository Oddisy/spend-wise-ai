import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fixture, form, validation } from './fixtures.mjs';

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
    f.provider.content = '{"insights":[{"evidenceId":"total","recommendationId":"check_receipts"}]}';
    await f.chart();
    await f.totals();
    await f.range();
    const [insight] = await f.insights();
    assert.equal(insight.evidenceId, 'total');
    f.provider.content = '{"evidenceId":"total","recommendationId":"check_receipts"}';
    assert.match(await f.answer(insight.evidenceId), /receipts or payment confirmations/);
    const dashboardFields = { date: true, amount: true };
    const aiFields = { amount: true, category: true, date: true };
    assert.deepEqual(f.reads.map(q => q.select), [
      dashboardFields, dashboardFields, dashboardFields, aiFields, aiFields,
    ]);
    for (const query of f.reads) assert.equal(query.where.userId, id);
    for (const query of f.reads) {
      assert.equal(query.take, undefined);
      assert.ok(query.where.date.gte < query.where.date.lt);
    }
    assert.equal(f.prompts.length, 2);
    assert.deepEqual(f.logs, []);
    assert.doesNotMatch(JSON.stringify(f.telemetry), /PRIVATE|123\.45|user-A|user-B|synthetic-router|check_receipts|payment confirmations/);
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
  assert.deepEqual(await res.json(), { status: 'success', mock: false, category: 'Food' });
  assert.match(f.prompts[0].messages[1].content, /"Rice"/);
  f.provider.content = '{"category":"unknown category"}';
  const limit = await f.post(JSON.stringify({ description: 'x'.repeat(500) }));
  assert.equal(limit.status, 502);
  assert.deepEqual(await limit.json(), { status: 'invalid_output' });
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
  f.provider.failure = new Error('PRIVATE simulated key and transaction');
  await f.post('{"description":"PRIVATE"}');
  assert.equal(f.provider.options.logLevel, 'off');
  assert.ok(f.provider.clients.every(client => client.logLevel === 'off'));
  await f.insights();
  await f.answer('total');
  f.db.record.findMany = f.db.record.create = async () => { throw new Error('PRIVATE 123.45'); };
  await f.chart();
  await f.totals();
  await f.range();
  await f.add(form());
  assert.ok(f.logs.length > 0);
  assert.equal(f.telemetry.length, 3);
  assert.doesNotMatch(JSON.stringify(f.telemetry), /PRIVATE|123\.45|user-A|synthetic-router/);
  for (const args of f.logs) {
    assert.equal(args.length, 1);
    assert.equal(typeof args[0], 'string');
    assert.doesNotMatch(args[0], /PRIVATE|123\.45|user-A/);
  }
});
