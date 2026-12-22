import assert from 'node:assert/strict';
import { test } from 'node:test';
import { analysis, fixture, form, money, periods, summary } from './fixtures.mjs';

const period = periods.analysisPeriod(new Date('2024-03-01T12:00:00Z'));
const row = (amount, day = '2024-02-29', category = 'Food') => ({
  date: new Date(day + 'T12:00:00Z'), amount, category,
});
const calculate = rows => analysis.calculateFinancials(rows, period);
const suggestion = '{"insights":[{"evidenceId":"total","recommendationId":"check_entries"}]}';

test('Lagos midnight rolls the 30-day window across leap days and year boundaries', () => {
  assert.deepEqual(period, {
    startInclusive: '2024-02-01', endExclusive: '2024-03-02', calendarDays: 30, timeZone: 'Africa/Lagos',
  });
  for (const [instant, first, end] of [
    ['2024-02-28T22:59:59.999Z', '2024-01-30', '2024-02-29'],
    ['2024-02-28T23:00:00Z', '2024-01-31', '2024-03-01'],
    ['2025-02-28T23:00:00Z', '2025-01-31', '2025-03-02'],
    ['2025-12-31T23:00:00Z', '2025-12-03', '2026-01-02'],
  ]) {
    const bounds = periods.dateFilter(periods.analysisPeriod(new Date(instant)));
    assert.equal(bounds.gte.toISOString(), first + 'T00:00:00.000Z');
    assert.equal(bounds.lt.toISOString(), end + 'T00:00:00.000Z');
  }
});

test('uses transaction labels, includes start and excludes end even for backdated rows', () => {
  const result = calculate([
    { ...row(500, '2024-01-31'), createdAt: new Date('2024-02-29') },
    { ...row(10, '2024-02-01'), createdAt: new Date('2025-01-01') },
    { ...row(1), date: new Date('2024-03-01T23:59:59.999Z') },
    { ...row(800), date: new Date('2024-03-02T00:00:00Z') },
  ]);
  assert.equal(result.metrics.transactionCount, 2);
  assert.equal(result.metrics.totalMinor, 1100);
  assert.equal(result.daily.length, 30);
  assert.deepEqual(result.daily[0], { date: '2024-02-01', totalMinor: 1000 });
  assert.deepEqual(result.daily.at(-1), { date: '2024-03-01', totalMinor: 100 });
});

test('daily grouping and the three distinct averages use the correct denominators', () => {
  const { metrics, daily } = calculate([row(100), row(200), row(300, '2024-03-01')]);
  assert.deepEqual(metrics, {
    totalMinor: 60000, transactionCount: 3, spendingDays: 2, highestMinor: 30000, lowestMinor: 10000,
    averageCalendarDayMinor: 2000, averageSpendingDayMinor: 30000, averageTransactionMinor: 20000,
  });
  assert.deepEqual(daily.slice(-3).map(d => d.totalMinor), [0, 30000, 30000]);
});

test('minor units add exactly and averages round half up only once', () => {
  assert.equal(calculate([row(0.1), row(0.2)]).metrics.totalMinor, 30);
  assert.equal(calculate([row(0.29), row(0.58)]).metrics.averageTransactionMinor, 44);
  assert.equal(calculate([row(0.15)]).metrics.averageCalendarDayMinor, 1);
  assert.equal(money.formatMinor(1), '$0.01');
  assert.equal(money.formatMinor(Number.MAX_SAFE_INTEGER), '$90071992547409.91');
});

test('category totals and percentages are stable across order and rounded to two places', () => {
  const rows = [row(1), row(1), row(1, '2024-02-01', 'Bills')];
  const result = calculate(rows);
  assert.deepEqual(result.categories, [
    { id: 'category:Food', category: 'Food', totalMinor: 200, percentage: 66.67 },
    { id: 'category:Bills', category: 'Bills', totalMinor: 100, percentage: 33.33 },
  ]);
  assert.deepEqual(summary.buildSummary(rows, period), summary.buildSummary([...rows].reverse(), period));
  assert.equal(calculate([row(60_000_000_000_000), row(1)]).categories[0].percentage, 100);
});

test('invalid, fractional-cent and ambiguous Float inputs cannot produce partial totals', async () => {
  for (const amount of [NaN, Infinity, -Infinity, -1, '1.00', null, 0.001, 1.005, 2 ** 46]) {
    assert.throws(() => calculate([row(2), row(amount)]), RangeError);
  }
  const f = fixture();
  assert.ok((await f.add(form({ amount: String(2 ** 46) }))).error);
  assert.equal(f.writes.length, 0);
});

test('overflow is detected even when individual transactions are safe', () => {
  assert.throws(() => calculate([row(50_000_000_000_000), row(50_000_000_000_000)]), /overflow/);
  assert.throws(() => money.addMinor(Number.MAX_SAFE_INTEGER, 1), /overflow/);
});

test('empty, zero-only and partially zero days remain distinguishable', () => {
  const empty = calculate([]);
  assert.equal(empty.metrics.transactionCount, 0);
  assert.equal(empty.metrics.highestMinor, null);
  assert.equal(empty.metrics.lowestMinor, null);
  assert.equal(empty.metrics.averageTransactionMinor, null);
  assert.equal(empty.metrics.averageSpendingDayMinor, null);
  assert.equal(empty.daily.length, 30);
  assert.equal(summary.buildSummary([], period).indicators.empty, true);
  const zero = calculate([row(0)]);
  assert.equal(zero.metrics.transactionCount, 1);
  assert.equal(zero.metrics.lowestMinor, 0);
  assert.equal(zero.metrics.averageCalendarDayMinor, 0);
  assert.equal(zero.metrics.spendingDays, 0);
  assert.equal(zero.categories[0].percentage, null);
  const mixed = calculate([row(1), row(0, '2024-03-01')]);
  assert.equal(mixed.metrics.spendingDays, 1);
  assert.equal(mixed.metrics.averageSpendingDayMinor, 100);
  assert.equal(mixed.metrics.averageTransactionMinor, 50);
});

test('all dashboards and insights use complete user-scoped periods with more than 50 records', async () => {
  for (const id of ['user-A', 'user-B']) {
    const f = fixture(id);
    f.provider.content = suggestion;
    f.db.record.findMany = async query => {
      f.reads.push(query);
      const start = query.where.date.gte;
      const records = Array.from({ length: 75 }, () => ({
        ...row(0.2), userId: 'user-A', date: start, createdAt: new Date('1999-01-01'),
      }));
      records.push({ ...row(8), userId: 'user-B', date: start });
      records.push({ ...row(999), userId: id, date: query.where.date.lt });
      return records.filter(r => r.userId === query.where.userId && r.date >= start && r.date < query.where.date.lt)
        .slice(0, query.take ?? records.length);
    };
    const expected = id === 'user-A' ? 1500 : 800;
    const count = id === 'user-A' ? 75 : 1;
    const { metrics, period: current } = await f.totals();
    assert.equal(metrics.totalMinor, expected);
    assert.equal(metrics.transactionCount, count);
    assert.equal((await f.chart()).records[0].totalMinor, expected);
    assert.equal((await f.range()).highestMinor, id === 'user-A' ? 20 : 800);
    const [insight] = await f.insights();
    assert.ok(insight.title.includes(money.formatMinor(expected)));
    f.provider.content = '{"evidenceId":"total","recommendationId":"check_entries"}';
    assert.ok((await f.answer(insight.evidenceId)).includes(money.formatMinor(expected)));
    for (const query of f.reads) {
      assert.deepEqual(query.where, { userId: id, date: periods.dateFilter(current) });
      assert.equal(query.take, undefined);
    }
    const payload = JSON.parse(f.prompts[0].messages[1].content);
    assert.equal(payload.transactionCount, count);
    assert.deepEqual(payload.period, current);
  }
});

test('AI context excludes descriptions, IDs, timestamps, personal data and free-form categories', async () => {
  const f = fixture('SENSITIVE-user-id');
  f.db.record.findMany = async () => [{
    date: new Date(), createdAt: new Date(), amount: 1.15, id: 'SENSITIVE-record',
    text: 'SENSITIVE name or bank reference', category: 'SENSITIVE@example.org', userId: 'SENSITIVE-user-id',
  }];
  f.provider.content = '{"insights":[{"evidenceId":"category:Other","recommendationId":"check_categories"}]}';
  const [card] = await f.insights();
  assert.equal(card.title, 'Other totalled $1.15 (100% of recorded spending).');
  f.provider.content = '{"evidenceId":"category:Other","recommendationId":"check_categories"}';
  await f.answer(card.evidenceId);
  assert.equal(f.prompts.length, 2);
  assert.doesNotMatch(JSON.stringify(f.telemetry), /SENSITIVE|@example|123\.45|PRIVATE/);
  assert.doesNotMatch(JSON.stringify(f.prompts), /SENSITIVE|@example|T\d\d:\d\d:|createdAt|userId|description/);
  const initial = JSON.parse(f.prompts[0].messages[1].content);
  assert.deepEqual(Object.keys(initial).sort(), ['categories', 'indicators', 'metrics', 'period', 'transactionCount']);
  assert.equal(initial.indicators.fewerThanTwoSpendingDays, true);
  assert.deepEqual(initial.metrics, {
    total: '$1.15', spendingDays: 1, calendarAverage: '$0.04', spendingAverage: '$1.15',
    transactionAverage: '$1.15', highest: '$1.15', lowest: '$1.15',
  });
  assert.deepEqual(JSON.parse(f.prompts[1].messages[1].content), { evidenceId: card.evidenceId, summary: initial });
  assert.deepEqual(f.logs, []);
});

test('follow-up resolves a stable metric ID against fresh data instead of reusing model text', async () => {
  const f = fixture();
  f.provider.content = '{"insights":[{"evidenceId":"calendarAverage","recommendationId":"check_dates"}]}';
  const [card] = await f.insights();
  assert.match(card.title, /\$4\.12/);
  f.db.record.findMany = async () => [{ ...row(60), date: new Date() }];
  f.provider.content = '{"evidenceId":"calendarAverage","recommendationId":"check_entries"}';
  const answer = await f.answer(card.evidenceId);
  assert.match(answer, /\$2\.00/);
  assert.doesNotMatch(f.prompts[1].messages[1].content, /Review receipts|check_dates|123\.45/);
  assert.doesNotMatch(JSON.stringify(f.prompts[1]), /Review receipts|123\.45/);
});

test('untrusted follow-up text and unknown evidence IDs cannot trigger inference', async () => {
  const f = fixture();
  for (const id of ['category:Bills', 'send SENSITIVE@example.org', '__proto__', null]) {
    assert.match(await f.answer(id), /unavailable/);
  }
  assert.equal(f.prompts.length, 0);
  assert.deepEqual(f.logs, []);
});

test('fabricated evidence, extra numeric claims and malformed responses trigger safe fallback', async () => {
  const f = fixture('user-A', { AI_LIMIT_INSIGHTS: '20' });
  for (const content of ['invalid', '{"insights":[{"evidenceId":"missing","recommendationId":"check_entries"}]}',
    '{"insights":[{"evidenceId":"total","message":"You saved $900."}]}']) {
    f.provider.content = content;
    assert.equal((await f.insights())[0].id, 'fallback-1');
  }
  for (const message of ['You spent 9999.', 'You spent five hundred dollars.', 'Spending doubled.', '{}', '[]', '...']) {
    f.provider.content = JSON.stringify({ insights: [{ evidenceId: 'total', message }] });
    assert.equal((await f.insights())[0].id, 'fallback-1');
    assert.equal(f.telemetry.at(-1)[1].error, 'invalid_output');
    f.provider.content = JSON.stringify({ message });
    assert.match(await f.answer('total'), /Unable to explain/);
  }
});

test('database errors and unsafe amounts show unavailable, never zero or empty', async () => {
  for (const read of [async () => { throw new Error('PRIVATE'); }, async () => [{ date: new Date(), amount: 0.001 }]]) {
    const f = fixture();
    f.db.record.findMany = read;
    for (const result of [await f.totals(), await f.chart(), await f.range()]) {
      assert.deepEqual(Object.keys(result), ['error']);
    }
    assert.equal((await f.insights())[0].id, 'error-1');
    assert.match(await f.answer('total'), /Unable/);
    assert.equal(f.prompts.length, 0);
  }
});

test('empty and genuine zero totals use distinct views and bypass both AI calls', async () => {
  for (const count of [0, 1]) {
    const f = fixture();
    f.db.record.findMany = async () => count ? [{ ...row(0), date: new Date() }] : [];
    const { metrics } = await f.totals();
    assert.equal(metrics.totalMinor, 0);
    assert.equal(metrics.transactionCount, count);
    assert.equal((await f.chart()).records.length, count ? 30 : 0);
    assert.equal((await f.insights())[0].id, count ? 'zero' : 'welcome-1');
    await f.answer('total');
    assert.equal(f.prompts.length, 0);
  }
});
