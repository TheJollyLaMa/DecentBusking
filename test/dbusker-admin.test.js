const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function load() {
  const source = fs.readFileSync(path.join(__dirname, '../js/dbusker-admin.mjs'), 'utf8')
    .replace(/^import .*;\n/gm, '').replace(/export /g, '');
  const context = vm.createContext({ document: { addEventListener() {} }, isAdminWallet: () => true });
  vm.runInContext(source, context);
  return context;
}

test('panel signs the exact steward message the service verifies', async () => {
  const { dbuskerAdminAuthorization: server } = await import('../agent-service/admin-auth.mjs');
  const body = { address: '0x807061DF657A7697c04045dA7d16D941861cAABc', origin: 'https://thejollylama.github.io',
    issuedAt: '2026-12-01T12:00:00.000Z', command: { action: 'dashboard', month: '2026-12' } };
  assert.equal(load().dbuskerAdminAuthorization(body), server(body));
});

test('credit view shows dollars left when billing works and call credits when it does not', () => {
  const { creditView } = load();
  const live = creditView({ available: true, spent: 3.5, monthlyBudget: 10, month: '2026-12' }, { used: 40, limit: 100 });
  assert.equal(live.left, 6.5);
  assert.equal(live.ratio, 0.35);
  assert.equal(live.calls.left, 60);
  const offline = creditView({ available: false, reason: 'Billing is not configured.' }, { used: 120, limit: 100 });
  assert.equal(offline.available, false);
  assert.equal(offline.reason, 'Billing is not configured.');
  assert.equal(offline.calls.left, 0);
  assert.equal(offline.calls.ratio, 1);
});

test('month export lists only open questions for training', () => {
  const text = load().markdownExport('2026-12', [
    { question: 'How do I renew\nmy [ens] name?', count: 3, outcome: 'missing_evidence', lastDay: '2026-12-04', status: 'open' },
    { question: 'Already trained', count: 9, outcome: 'review', lastDay: '2026-12-02', status: 'trained' },
  ]);
  assert.match(text, /1 open of 2/);
  assert.match(text, /\(3×, missing evidence, last 2026-12-04\) How do I renew my \[ens\] name\?/);
  assert.doesNotMatch(text, /Already trained/);
});
