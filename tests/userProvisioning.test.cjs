const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { mock, test } = require('node:test');
const { compileFunction } = require('node:vm');
const ts = require('typescript');

// Load both real modules with a closed import list. Never start Prisma or Clerk.
function compile(file) {
  const source = readFileSync(join(__dirname, '..', file), 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  });
  return compileFunction(outputText, ['exports', 'require', 'console']);
}

const helper = compile('lib/checkuser.ts');
const action = compile('app/actions/addExpensesRecord.tsx');
let validation;
test.before(async () => {
  ({ validation } = await import('./expenseFixture.mjs'));
});
const profile = {
  id: 'clerk_a',
  primaryEmailAddress: {
    emailAddress: 'A@example.test',
    verification: { status: 'verified' },
  },
  firstName: 'Test',
  lastName: null,
  imageUrl: '',
};
const expense = { text: 'Lunch', amount: 12, category: 'Food', date: '2026-01-02T12:00:00.000Z' };
const failure = { error: 'An unexpected error occurred while adding the expense record.' };

function setup({ id = profile.id, user = profile, users = [] } = {}) {
  const records = [];
  const currentUser = mock.fn(async () => user);
  const revalidatePath = mock.fn();
  const log = mock.fn();
  const db = {
    user: {
      findUnique: mock.fn(async ({ where }) =>
        users.find(row => row.clerkUserid === where.clerkUserid) ?? null
      ),
      // Model both PostgreSQL unique constraints and ON CONFLICT DO NOTHING.
      createMany: mock.fn(async ({ data, skipDuplicates }) => {
        if (users.some(row => row.clerkUserid === data.clerkUserid || row.email === data.email)) {
          if (skipDuplicates) return { count: 0 };
          throw new Error('Unique constraint');
        }
        users.push(data);
        return { count: 1 };
      }),
    },
    record: {
      create: mock.fn(async ({ data }) => {
        if (!users.some(row => row.clerkUserid === data.userId)) throw new Error('P2003');
        records.push(data);
        return { ...data, date: new Date(data.date) };
      }),
    },
  };
  const imports = {
    './db': { db },
    '@/lib/db': { db },
    '@/lib/expenseValidation': validation,
    '@clerk/nextjs/server': { auth: async () => ({ userId: id }), currentUser },
    'next/cache': { revalidatePath },
    '@/lib/checkuser': {},
  };
  function resolve(name) {
    if (!Object.hasOwn(imports, name)) throw new Error('Unexpected import: ' + name);
    return imports[name];
  }
  const output = { log, warn: log, error: log };
  helper(imports['@/lib/checkuser'], resolve, output);
  const moduleExports = {};
  action(moduleExports, resolve, output);
  function submit(extra = {}) {
    const form = new FormData();
    for (const [key, value] of Object.entries({ ...expense, date: '2026-01-02', ...extra })) {
      form.set(key, String(value));
    }
    return moduleExports.default(form);
  }
  return { submit, users, records, db, currentUser, revalidatePath, log };
}

test('existing Clerk user creates an expense without a profile fetch or insert', async () => {
  const s = setup({ users: [{ clerkUserid: profile.id, email: 'old@example.test' }] });
  assert.deepEqual(await s.submit(), { data: expense });
  assert.equal(s.currentUser.mock.callCount(), 0);
  assert.equal(s.db.user.createMany.mock.callCount(), 0);
  assert.deepEqual(s.revalidatePath.mock.calls[0].arguments, ['/']);
});

test('first expense provisions the verified profile before the foreign key is used', async () => {
  const s = setup();
  assert.deepEqual(await s.submit(), { data: expense });
  assert.deepEqual(s.users, [{ clerkUserid: profile.id, email: 'a@example.test', name: 'Test', imageUrl: '' }]);
  assert.equal(s.records[0].userId, profile.id);
});

test('signed-out requests never query or provision users', async () => {
  const s = setup({ id: null });
  assert.deepEqual(await s.submit(), { error: 'Sign in required. Please sign in to view your insights.' });
  assert.equal(s.db.user.findUnique.mock.callCount(), 0);
  assert.equal(s.currentUser.mock.callCount(), 0);
  assert.equal(s.db.user.createMany.mock.callCount(), 0);
  assert.equal(s.db.record.create.mock.callCount(), 0);
});

test('forged form identity cannot select the owner or profile', async () => {
  const s = setup();
  assert.deepEqual(await s.submit({ userId: 'other', clerkUserid: 'other', email: 'other@example.test' }), { data: expense });
  assert.equal(s.records[0].userId, profile.id);
  assert.equal(s.users[0].email, 'a@example.test');
});

test('another Clerk ID owning the email blocks the expense without linking users', async () => {
  const other = { clerkUserid: 'other', email: 'a@example.test' };
  const s = setup({ users: [{ ...other }] });
  assert.deepEqual(await s.submit(), failure);
  assert.deepEqual(s.users, [other]);
  assert.equal(s.db.record.create.mock.callCount(), 0);
  assert.equal(s.log.mock.callCount(), 0);
});

test('missing, mismatched or unverified profiles fail closed', async () => {
  for (const user of [
    null, { ...profile, id: 'other' }, { ...profile, primaryEmailAddress: null },
    { ...profile, primaryEmailAddress: { ...profile.primaryEmailAddress, verification: { status: 'unverified' } } },
  ]) {
    const s = setup({ user });
    assert.deepEqual(await s.submit(), failure);
    assert.equal(s.db.user.createMany.mock.callCount(), 0);
    assert.equal(s.db.record.create.mock.callCount(), 0);
  }
});

test('repeated submissions reuse the provisioned user', async () => {
  const s = setup();
  await s.submit();
  assert.deepEqual(await s.submit(), { data: expense });
  assert.equal(s.users.length, 1);
  assert.equal(s.db.user.createMany.mock.callCount(), 1);
  assert.equal(s.records.length, 2);
});

test('concurrent first expenses both succeed after racing to insert one user', async () => {
  const s = setup();
  const results = await Promise.all([s.submit(), s.submit()]);
  assert.deepEqual(results, [{ data: expense }, { data: expense }]);
  assert.equal(s.db.user.createMany.mock.callCount(), 2);
  assert.equal(s.users.length, 1);
  assert.deepEqual(s.records.map(row => row.userId), [profile.id, profile.id]);
});

test('unexpected database details are neither logged nor returned', async () => {
  const s = setup();
  s.db.user.createMany.mock.mockImplementation(async () => { throw new Error('private details'); });
  assert.deepEqual(await s.submit(), failure);
  assert.equal(s.log.mock.callCount(), 0);
  assert.equal(s.db.record.create.mock.callCount(), 0);
});
