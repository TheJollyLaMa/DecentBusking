const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { planSharedImports, syncSharedContributors } = require('../scripts/syncSharedContributors');

const wallet = digit => `0x${String(digit).repeat(40)}`;
const NOW = '2026-12-29T00:00:00.000Z';

test('imports a contributor registered in a sibling repo without touching local entries', () => {
  const local = { contributors: [{
    github: 'TheJollyLaMa', role: 'owner', walletAddress: wallet(1), whitelisted: true, issuesClosed: ['x#1'],
    usdcPending: '1.5', artEarned: 3, ideasCredited: ['x#2'], totalEarnedByCurrency: { USDC: '1' }, notes: 'owner',
  }] };
  const sources = [{
    repo: 'TheJollyLaMa/DecentBusking',
    registry: { contributors: [
      { github: 'thejollylama', role: 'owner', walletAddress: wallet(9) },
      { github: 'bertux', displayName: 'Bertux', role: 'tester', walletAddress: wallet(2), issuesClosed: ['y#2'], usdcEarned: 4 },
      { github: 'copilot', payoutMode: 'retain-in-fund' },
      { github: 'Copilot', walletAddress: wallet(4) },
      { github: 'paused', walletAddress: wallet(3), whitelisted: false },
    ] },
  }];

  const { imports, conflicts } = planSharedImports(local, sources, NOW);

  assert.deepEqual(conflicts, []);
  assert.deepEqual(imports, [{
    github: 'bertux', displayName: 'Bertux', role: 'contributor', walletAddress: wallet(2), issuesClosed: [],
    usdcPending: '0', artEarned: 0, ideasCredited: [], totalEarnedByCurrency: {},
    registeredAt: NOW, sharedFrom: 'TheJollyLaMa/DecentBusking', notes: 'Shared registration imported from TheJollyLaMa/DecentBusking.', whitelisted: true,
  }]);
});

test('uses the migrated wallet and skips unresolved, claimed or blocked wallets', () => {
  const local = { contributors: [{ github: 'owner', walletAddress: wallet(5) }] };
  const sources = [
    { repo: 'a/one', registry: { contributors: [
      { github: 'jose', walletAddress: wallet(2), previousWalletAddresses: [wallet(3)] },
      { github: 'split', walletAddress: wallet(6) },
      { github: 'reuser', walletAddress: wallet(5) },
      { github: 'escrow', walletAddress: wallet(8) },
    ] } },
    { repo: 'a/two', registry: { contributors: [{ github: 'Jose', walletAddress: wallet(3) }, { github: 'split', walletAddress: wallet(7) }] } },
  ];

  const { imports, conflicts } = planSharedImports(local, sources, NOW, [wallet(8)]);

  assert.deepEqual(imports.map(entry => [entry.github, entry.walletAddress, entry.sharedFrom]), [['jose', wallet(2), 'a/one']]);
  assert.equal('whitelisted' in imports[0], false);
  assert.deepEqual(conflicts.map(conflict => conflict.github).sort(), ['escrow', 'reuser', 'split']);
});

test('writes nothing when any shared registry is unavailable', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shared-contributors-'));
  const accountsPath = path.join(dir, 'contributor-accounts.json');
  const original = '{\n  "contributors": []\n}';
  fs.writeFileSync(accountsPath, original);
  const registries = [{ repo: 'a/one', path: 'contributor-accounts.json' }, { repo: 'a/two', path: 'contributor-accounts.json' }];
  const fetchImpl = async url => url.includes('/a/two/')
    ? { ok: false, status: 503, text: async () => '' }
    : { ok: true, status: 200, text: async () => JSON.stringify({ contributors: [{ github: 'bertux', walletAddress: wallet(2) }] }) };

  await assert.rejects(syncSharedContributors({ accountsPath, registries, fetchImpl, selfRepo: '' }), /a\/two: .*HTTP 503/);
  assert.equal(fs.readFileSync(accountsPath, 'utf8'), original);

  const ok = async () => ({ ok: true, status: 200, text: async () => JSON.stringify({ contributors: [{ github: 'bertux', walletAddress: wallet(2) }] }) });
  const plan = await syncSharedContributors({ accountsPath, registries, fetchImpl: ok, selfRepo: 'a/two', now: NOW });
  assert.deepEqual(plan.imports.map(entry => entry.github), ['bertux']);
  const written = fs.readFileSync(accountsPath, 'utf8');
  assert.equal(written.endsWith('\n'), false);
  assert.equal(JSON.parse(written).contributors[0].sharedFrom, 'a/one');
  fs.rmSync(dir, { recursive: true, force: true });
});
