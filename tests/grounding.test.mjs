import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as jsxRuntime from 'react/jsx-runtime';
import { fixture, load } from './fixtures.mjs';

const selection = (evidenceId = 'total', recommendationId = 'check_entries') =>
  ({ evidenceId, recommendationId });
const cards = (...insights) => JSON.stringify({ insights });
const event = f => f.telemetry.at(-1)[1];

function twoDays(env = {}) {
  const f = fixture('synthetic', env);
  f.db.record.findMany = async ({ where }) => [
    { date: where.date.gte, amount: 12.35, category: 'Food' },
    { date: new Date(where.date.gte.getTime() + 86400000), amount: 37.05, category: 'Bills' },
  ];
  return f;
}

test('both native schemas restrict observations to available evidence and answers to the selected ID', async () => {
  for (const env of [
    { AI_PROVIDER: 'openai', OPENAI_API_KEY: 'synthetic-direct', OPENAI_MODEL: 'test-model' },
    { OPENROUTER_STRUCTURED_OUTPUTS: 'true' },
  ]) {
    const f = twoDays(env);
    const food = selection('category:Food', 'check_categories');
    f.provider.content = cards(food, selection('transactionAverage', 'check_receipts'));
    const [category, average] = await f.insights();
    assert.equal(category.title, 'Food totalled $12.35 (25% of recorded spending).');
    assert.match(category.message, /^General recommendation · Review the categories/);
    assert.match(average.title, /\$24\.70/);
    f.provider.content = JSON.stringify(food);
    const answer = await f.answer(category.evidenceId);
    assert.ok(answer.startsWith('Verified observation · ' + category.title));
    assert.match(answer, /category share.*same period\.\n\nGeneral recommendation/);
    const [initial, followUp] = f.prompts.map(p =>
      p.text?.format.schema ?? p.response_format.json_schema.schema);
    const item = initial.properties.insights.items;
    assert.equal(item.additionalProperties, false);
    assert.deepEqual(item.required, ['evidenceId', 'recommendationId']);
    assert.ok(item.properties.evidenceId.enum.includes('category:Food'));
    assert.ok(!item.properties.evidenceId.enum.includes('category:Other'));
    assert.deepEqual(followUp.properties.evidenceId.enum, ['category:Food']);
    assert.deepEqual(followUp.properties.recommendationId, item.properties.recommendationId);
  }
});

test('neither workflow accepts fabricated prose, numbers, comparisons or extra fields', async () => {
  for (const claim of [
    'You exceeded your budget and your spending is increasing.',
    'Bills fell compared with last month.',
    'You usually buy more groceries on weekends.',
    'Your savings cover half your income.',
    'You could save ₦50,000.', 'Your spending tripled.', 'Spending rose by １０％.',
  ]) {
    const f = twoDays();
    for (const bad of [{ ...selection(), message: claim }, selection('total', claim)]) {
      f.provider.content = cards(bad);
      const [card] = await f.insights();
      assert.equal(card.id, 'fallback-1');
      assert.equal(card.evidenceId, undefined);
      assert.equal(event(f).error, 'invalid_output');
      f.provider.content = JSON.stringify(bad);
      assert.match(await f.answer('total'), /Unable to explain/);
      assert.equal(event(f).error, 'invalid_output');
      assert.ok(!JSON.stringify([card, f.logs, f.telemetry]).includes(claim));
    }
    assert.equal(f.provider.calls.length, 4);
  }
});

test('invalid batches fail as a whole and follow-ups cannot change the evidence', async () => {
  const f = twoDays();
  for (const batch of [
    [], [selection(), selection()], [selection(), selection('category:Other')],
    [selection(), selection('highest'), selection('lowest'), selection('calendarAverage')],
    [selection('total', '__proto__')],
  ]) {
    f.provider.content = cards(...batch);
    const result = await f.insights();
    assert.equal(result.length, 1);
    assert.equal(result[0].id, 'fallback-1');
    assert.equal(event(f).error, 'invalid_output');
  }
  f.provider.content = JSON.stringify(selection('highest'));
  assert.match(await f.answer('total'), /Unable to explain/);
  assert.equal(event(f).error, 'invalid_output');
  f.db.record.findMany = async ({ where }) => [{ date: where.date.gte, amount: 20, category: 'Bills' }];
  const calls = f.provider.calls.length;
  assert.match(await f.answer('category:Food'), /unavailable/);
  assert.equal(f.provider.calls.length, calls);
});

test('sparse data limits observations and allows explicit abstention without inventing advice', async () => {
  const f = fixture();
  f.provider.content = cards(selection(), selection('highest'));
  assert.equal((await f.insights())[0].id, 'fallback-1');
  const abstain = selection('calendarAverage', null);
  f.provider.content = cards(abstain);
  const [card] = await f.insights();
  assert.match(card.title, /\$4\.12/);
  f.provider.content = JSON.stringify(abstain);
  const answer = await f.answer('calendarAverage');
  assert.match(answer, /including days without entries/);
  for (const text of [card.message, answer]) {
    assert.match(text, /too little data to infer a pattern/);
    assert.match(text, /No general recommendation/);
    assert.doesNotMatch(text, /General recommendation ·/);
  }
  assert.equal(event(f).validation, 'passed');
});

test('empty and zero data abstain before inference and before consuming a user quota', async () => {
  const f = fixture('synthetic', { AI_PROVIDER: 'mock', AI_LIMIT_INSIGHTS: '1', AI_LIMIT_ANSWER: '1' });
  for (const amount of [null, 0, 10]) {
    f.db.record.findMany = async ({ where }) => amount === null ? [] :
      [{ date: where.date.gte, amount, category: 'Food' }];
    const [card] = await f.insights();
    const answer = await f.answer('total');
    if (!amount) {
      assert.equal(card.evidenceId, undefined);
      assert.match(answer, /No expenses|no positive spending/);
      assert.equal(f.telemetry.length, 0);
    } else {
      assert.match(card.title, /^Offline demo .*10\.00/);
      assert.match(answer, /^Offline demo · Verified observation/);
      assert.equal(f.telemetry.length, 2);
    }
  }
});

test('a transient retry still validates the final reply and falls back within the same budget', async () => {
  const f = twoDays();
  f.provider.handler = () => {
    if (f.provider.calls.length === 1) throw { status: 503 };
    return { choices: [{ finish_reason: 'stop', message: { content: cards(selection('pastPeriod')) } }] };
  };
  assert.equal((await f.insights())[0].id, 'fallback-1');
  assert.equal(f.provider.calls.length, 2);
  assert.equal(event(f).retries, 1);
  assert.equal(event(f).error, 'invalid_output');
});

// Exercise the real component handlers with a minimal hook store and a transport
// that deliberately ignores aborts. No DOM, timers or third-party test runner.
function expenseForm() {
  const hooks = [], requests = [];
  let i;
  const react = {
    useState(initial) {
      const index = i++;
      if (!(index in hooks)) hooks[index] = initial;
      return [hooks[index], value => { hooks[index] = value; }];
    },
    useRef(initial) {
      const index = i++;
      return hooks[index] ??= { current: initial };
    },
    useEffect() {},
  };
  const { default: Form } = load('components/AddNewRecord.tsx', {
    react, 'react/jsx-runtime': jsxRuntime, '@/app/actions/addExpensesRecord': {},
  }, console, {}, (_, { signal }) => new Promise(resolve => {
    requests.push({ signal, reply: category => resolve({
      ok: true, json: async () => ({ status: 'success', category, mock: true }),
    }) });
  }));
  function render() {
    i = 0;
    const controls = {};
    function visit(node) {
      if (Array.isArray(node)) return node.forEach(visit);
      if (!node?.props) return;
      const { name, title, children } = node.props;
      if (name) controls[name] = node.props;
      if (title === 'Let AI choose the correct category') controls.suggest = node.props;
      visit(children);
    }
    visit(Form());
    return controls;
  }
  const edit = (name, value) => render()[name].onChange({ target: { value } });
  edit('text', 'Rice');
  return { render, edit, requests };
}

test('manual category selection wins even when a cancelled suggestion eventually succeeds', async () => {
  const { render, edit, requests } = expenseForm();
  const pending = render().suggest.onClick();
  edit('category', 'Shopping');
  assert.ok(requests[0].signal.aborted);
  requests[0].reply('Food');
  await pending;
  assert.equal(render().category.value, 'Shopping');
  assert.equal(render().suggest.disabled, false);
  const next = render().suggest.onClick();
  requests[1].reply('Food');
  await next;
  assert.equal(render().category.value, 'Food');
  edit('category', 'Bills');
  assert.equal(render().category.value, 'Bills');
});

test('description changes invalidate earlier requests without clearing a newer loading state', async () => {
  const { render, edit, requests } = expenseForm();
  const first = render().suggest.onClick();
  edit('text', 'Bus');
  const second = render().suggest.onClick();
  requests[0].reply('Food');
  await first;
  assert.equal(render().category.value, '');
  assert.equal(render().suggest.disabled, true);
  requests[1].reply('Transportation');
  await second;
  assert.equal(render().category.value, 'Transportation');
  assert.equal(render().suggest.disabled, false);
});
