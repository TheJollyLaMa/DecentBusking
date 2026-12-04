import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { repositoryQueueView } from '../js/repository-payroll-identity.mjs';
import { repositoryWorkReferenceText } from '../js/repository-payroll-status.mjs';
import { createPayrollMigrationReader } from '../discord-bot/wallet-migration-payroll.js';
import { verifyRepositoryPayment, PAYMENT_EVENT_ABI } from '../discord-bot/payment-ledger.js';
import payroll from '../scripts/payroll.js';
const { id, Interface } = createRequire(new URL('../discord-bot/package.json', import.meta.url))('ethers');

const old = `0x${'1'.repeat(40)}`, fresh = `0x${'2'.repeat(40)}`, router = `0x${'3'.repeat(40)}`, token = `0x${'4'.repeat(40)}`;
const tx = id('transaction'), endpoint = 'https://worker.example/api/wallet-migration/identity';
function fixture() {
  const config = { chainId: 8453, routerAddress: router, fundSlug: 'dbusk-repo-dev', assets: { USDC: { address: token, decimals: 6 } } };
  const entry = { contributor: old, contributorGithub: 'Alice', role: 'tester', issueRef: 'TheJollyLaMa/DecentBusking#1',
    fund: config.fundSlug, amount: '2', currency: 'USDC' };
  const registry = { contributors: [{ github: 'Alice', walletAddress: fresh, previousWalletAddresses: [old] }], invitedParticipants: [] };
  registry.contributors[0].reviewedPayrollRoutes = [{ from: old, to: fresh, workReferenceText: repositoryWorkReferenceText(entry) }];
  const queue = { pending: [entry], settled: [], retained: [] };
  const weekly = { ...config, allocations: [], allocationsReady: true };
  const ledger = { ...config, entries: [] };
  const consumed = new Set();
  const agent = { competing: false, profileIdentityAuthority: createHash('sha256').update(endpoint).digest('hex') };
  const options = { config, repoJson: async name => name === 'payroll-queue.json' ? queue : registry, getPaymentLedger: () => ledger,
    getWeeklyPayflow: () => weekly, completedWorkReference: (ref, blockTag) => { assert.equal(blockTag, 30); return consumed.has(ref); },
    getDBuskerAccess: () => agent, identityUrl: endpoint };
  const read = knownKeys => createPayrollMigrationReader(options)(old, fresh, 30, knownKeys);
  return { entry, registry, queue, ledger, weekly, consumed, read, config, agent, options };
}

test('only the registered wallet prepares new repository payments; the unchanged work ref reconciles either originally authorized recipient', async () => {
  const { entry, registry, config } = fixture();
  const draft = repositoryQueueView(entry, registry);
  assert.equal(draft.contributor, fresh);
  assert.equal(draft.queuedContributor, old);
  assert.equal(entry.contributor, old);
  assert.equal(repositoryWorkReferenceText(draft), repositoryWorkReferenceText(entry));
  const iface = new Interface(PAYMENT_EVENT_ABI);
  for (const recipient of [fresh, old, router]) {
    const event = iface.encodeEventLog(iface.getEvent('PayrollPaid'), [id(entry.fund), token, recipient, 2000000n,
      id(repositoryWorkReferenceText(entry)), id('TheJollyLaMa/DecentBusking'), id('Alice'), '', id('metadata')]);
    const provider = { getNetwork: async () => ({ chainId: 8453 }), getBlockNumber: async () => 31,
      getBlock: async () => ({ hash: tx }), getTransactionReceipt: async () => ({ status: 1, blockNumber: 30, blockHash: tx, logs: [{ ...event, address: router }] }) };
    const proof = verifyRepositoryPayment({ entry, registry, config, txHash: tx, provider });
    if (recipient === router) { await assert.rejects(proof, /No exact/); continue; }
    const queue = { pending: [entry] };
    const [settled] = payroll.settleEntries({ queue, accounts: structuredClone(registry), txHash: tx,
      recipient: (await proof).recipient, settledAt: '2026-01-01' });
    assert.equal(settled.contributor.toLowerCase(), recipient);
    assert.equal(settled.queuedContributor || settled.contributor, old);
    assert.equal(repositoryWorkReferenceText(settled), repositoryWorkReferenceText(entry));
    assert.equal(queue.pending.length, 0);
  }
});

test('migration evidence distinguishes a routable queue, paid proof mismatch, and missing historical rows', async () => {
  const { entry, registry, queue, ledger, consumed, read } = fixture();
  const repo = result => result.items.find(it => it.key.startsWith('payroll:repo:'));
  const ref = id(repositoryWorkReferenceText(entry));
  const observed = repo(await read());
  assert.equal(observed.status, 'done');
  registry.contributors[0].reviewedPayrollRoutes[0].workReferenceText += 'other';
  assert.equal(repositoryQueueView(entry, registry).routeNeedsReview, true);
  assert.equal(repo(await read()).status, 'blocked', 'unused on-chain is not proof of no outstanding MetaMask send');
  registry.contributors[0] = { github: 'Alice', walletAddress: old };
  assert.equal(repo(await read()).status, 'blocked');
  consumed.add(ref);
  assert.equal(repo(await read()).status, 'blocked');
  const payment = { chainId: 8453, routerAddress: router, verification: 'verified', blockNumber: 29, workReference: ref,
    txHash: tx, fundId: id(entry.fund), contributorIdHash: id('Alice'), repositoryIdHash: id('TheJollyLaMa/DecentBusking'),
    amountUnits: '2000000', recipient: old, asset: token };
  ledger.entries.push(payment);
  assert.equal(repo(await read()).status, 'done');
  payment.amountUnits = '2000001';
  assert.equal(repo(await read()).status, 'blocked');
  queue.pending = [];
  assert.equal(repo(await read([observed.key])).status, 'blocked');
});

test('frozen shares stay bound to the old payee and cannot be cleared with a new-wallet receipt', async () => {
  const { weekly, ledger, consumed, read } = fixture();
  const entry = { wallet: old, amountUnits: '500000', workReferenceText: `frozen:${old}` };
  const allocation = { category: 'playback', week: 'NY-2026-10-12', entries: [entry], fundSlug: 'dbusk-playback', assetAddress: token };
  const saved = { allocation, metadataHash: id(JSON.stringify(allocation)), metadataUri: 'ipfs://receipt' };
  weekly.allocations.push(saved);
  const ref = id(entry.workReferenceText);
  const frozen = result => result.items.find(it => it.key.includes('frozen:'));
  assert.equal(frozen(await read()).status, 'blocked');
  consumed.add(ref);
  ledger.entries.push({ chainId: 8453, routerAddress: router, workReference: ref, verification: 'verified', blockNumber: 25, txHash: tx,
    fundId: id('dbusk-playback'), repositoryIdHash: id('TheJollyLaMa/DecentBusking'), contributorIdHash: id(`radio-artist:${old}`),
    asset: token, recipient: fresh, amountUnits: entry.amountUnits, metadataHash: saved.metadataHash });
  assert.equal(frozen(await read()).status, 'blocked');
  ledger.entries[0].recipient = old;
  assert.equal(frozen(await read()).status, 'done');
  assert.equal(entry.wallet, old);
  weekly.allocationsReady = false;
  assert.match((await read()).error, /unavailable/);
});

test('competing grants, elevated roles and unverified private invitation authority block profile linkage', async () => {
  const { registry, agent, queue, read } = fixture();
  queue.pending = [];
  registry.contributors = [{ github: 'Alice', walletAddress: old }];
  registry.invitedParticipants = [{ displayName: 'Bob', walletAddress: fresh }];
  const blocks = async key => (await read()).items.find(row => row.key === `payroll:${key}`)?.blocksLink;
  assert.equal(await blocks('registry-boundary'), true);
  registry.invitedParticipants = [];
  registry.contributors[0].role = 'owner';
  assert.equal(await blocks('registry-boundary'), true);
  agent.competing = true;
  assert.equal(await blocks('dbusker'), true);
  agent.competing = false;
  agent.profileIdentityAuthority = null;
  assert.equal(await blocks('dbusker'), true);
});

test('a missing manual inventory cannot clear a migration; sealed original UTC backups still require settlement', async () => {
  const { config, read } = fixture();
  const manual = () => read().then(result => result.items.find(it => it.key === 'payroll:legacy-radio-inventory'));
  assert.equal((await manual()).status, 'blocked');
  config.radioFunds = { playback: 'dbusk-playback', topTen: 'dbusk-top10' };
  const { finalizeRadioAllocation } = await import('../js/radio-payroll.mjs');
  const allocation = finalizeRadioAllocation({ category: 'playback', report: { week: '2026-W39', current: false,
    tracks: [{ wallet: old, plays: 4, title: 'Track' }] }, budgetUnits: 100000n, minimumUnits: 1000n,
    fundSlug: config.radioFunds.playback, routerAddress: router, assetAddress: token });
  config.legacyRadioInventory = { sealed: true, receipts: [{ allocation, metadataHash: id(JSON.stringify(allocation)), metadataUri: 'ipfs://receipt' }] };
  assert.equal(await manual(), undefined);
  assert.equal((await read()).items.find(it => it.key.startsWith('payroll:frozen:')).status, 'blocked');
  config.legacyRadioInventory.receipts[0].metadataHash = id('corrupt');
  assert.match((await read()).error, /Invalid frozen/);
});
