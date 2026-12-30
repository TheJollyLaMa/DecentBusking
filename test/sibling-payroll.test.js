const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { createRequire } = require('node:module');
const ethers = createRequire(path.join(__dirname, '../discord-bot/package.json'))('ethers');

const load = () => import(pathToFileURL(path.join(__dirname, '../js/sibling-payroll.mjs')).href);
const USDC = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
const ROUTER = '0x8ecca903e2a6Daa8CCbB933700e4F2C58C44A4B5';
const ALICE = '0x1111111111111111111111111111111111111111';
const BOB = '0x2222222222222222222222222222222222222222';
const OWNER = '0x3333333333333333333333333333333333333333';
const ROLE = { admin: ethers.ZeroHash, payroll: ethers.id('PAYROLL_ROLE'), contributorAdmin: ethers.id('CONTRIBUTOR_ADMIN_ROLE') };

function files({ pending, contributors, assets = {} }) {
  return {
    'payroll-queue.json': { pending },
    'contributor-accounts.json': { contributors },
    'payroll-assets.json': {
      chainId: 8453, routerAddress: ROUTER, fundSlug: 'dbusk-repo-dev', blockedPayoutAddresses: [],
      assets: { USDC: { address: USDC, decimals: 6, ledgerDecimals: 6 }, ...assets },
    },
  };
}

const fakeFetch = data => async url => {
  const name = new URL(url).pathname.split('/').pop();
  return { ok: true, status: 200, json: async () => structuredClone(data[name]) };
};

function fakeRouter({ fundExists = true, balance = 0n, paid = [], roles = Object.values(ROLE), approved = true } = {}) {
  const calls = [];
  const funds = { exists: fundExists };
  const send = name => {
    const method = async (...args) => {
      calls.push([name, ...args]);
      if (name === 'createFund') funds.exists = true;
      return { hash: `0x${name}`, wait: async () => ({ status: 1 }) };
    };
    method.staticCall = async (...args) => calls.push([`${name}.static`, ...args]);
    return method;
  };
  return {
    calls,
    DEFAULT_ADMIN_ROLE: async () => ROLE.admin,
    PAYROLL_ROLE: async () => ROLE.payroll,
    CONTRIBUTOR_ADMIN_ROLE: async () => ROLE.contributorAdmin,
    hasRole: async role => roles.includes(role),
    paused: async () => false,
    approvedAssets: async () => true,
    funds: async () => ({ metadataUri: '', active: funds.exists, exists: funds.exists }),
    fundBalances: async () => balance,
    completedWorkReferences: async reference => paid.includes(reference),
    contributors: async () => ({ githubIdHash: ethers.ZeroHash, approved, exists: approved }),
    setContributorApproved: send('setContributorApproved'),
    createFund: send('createFund'),
    fundToken: send('fundToken'),
    payout: send('payout'),
    payoutBatch: send('payoutBatch'),
  };
}

const signer = {
  provider: { getNetwork: async () => ({ chainId: 8453n }), getCode: async () => '0x60' },
  getAddress: async () => OWNER,
};

const entry = (issue, github, wallet, extra = {}) => ({
  issueRef: `TheJollyLaMa/DecentBusking#${issue}`, contributorGithub: github, contributor: wallet,
  amount: '2', currency: 'USDC', fund: 'dbusk-repo-dev', ...extra,
});

test('sibling work references match both repositories\' own payroll formulas', async () => {
  const { siblingWorkReferenceText, siblingSource } = await load();
  const { repositoryWorkReferenceText } = await import(pathToFileURL(path.join(__dirname, '../js/repository-payroll-status.mjs')).href);
  const busking = siblingSource('TheJollyLaMa/DecentBusking');
  for (const item of [entry(301, 'TheJollyLaMa', ALICE, { role: undefined }), entry(412, 'x', ALICE, { role: 'bug-catcher' }),
    { issueRef: 'TheJollyLaMa/DecentBusking#9', contributorGithub: 'x', role: 'implementer', amount: '1' }]) {
    assert.equal(siblingWorkReferenceText(item, busking), repositoryWorkReferenceText(item));
  }
  const canopy = siblingSource('TheJollyLaMa/DecentCanopy');
  assert.equal(siblingWorkReferenceText({ issueRef: 'TheJollyLaMa/DecentCanopy#5', contributorGithub: 'bertux', role: 'implementer' }, canopy),
    'TheJollyLaMa/DecentCanopy#5:bertux:implementer');
  const assets = JSON.parse(fs.readFileSync(path.join(__dirname, '../payroll-assets.json'), 'utf8'));
  assert.equal(busking.fundSlug, assets.fundSlug);
  assert.equal(assets.routerAddress.toLowerCase(), ROUTER.toLowerCase());
});

test('only exactly registered contributor payouts are payable from the sibling panel', async () => {
  const { loadSiblingPayroll, siblingPayrollSummary, siblingSource, siblingWorkReferenceText } = await load();
  const source = siblingSource('TheJollyLaMa/DecentBusking');
  const paidEntry = entry(2, 'alice', ALICE, { role: 'implementer' });
  const data = files({
    contributors: [{ github: 'alice', walletAddress: ALICE }, { github: 'bob', walletAddress: BOB, previousWalletAddresses: [] },
      { github: 'copilot', walletAddress: OWNER, payoutMode: 'retain-in-fund' }],
    pending: [
      entry(1, 'alice', ALICE, { role: 'bug-catcher' }), paidEntry,
      { issueRef: 'TheJollyLaMa/DecentBusking#3', contributorGithub: 'alice', contributor: ALICE, amount: '0.01' },
      entry(4, 'bob', ALICE), entry(5, 'alice', ALICE, { role: 'pinner' }), entry(6, 'copilot', OWNER),
      entry(7, 'alice', ALICE, { retainedInFund: true }), entry(8, 'alice', ALICE, { amount: '1.1234567' }),
    ],
  });
  const router = fakeRouter({ balance: 1_000_000n, paid: [ethers.id(siblingWorkReferenceText(paidEntry, source))] });
  const state = await loadSiblingPayroll({ source, ethers, fetchImpl: fakeFetch(data), router });
  const byIssue = Object.fromEntries(state.rows.map(row => [row.entry.issueRef.split('#')[1], row]));
  assert.deepEqual(Object.keys(byIssue).sort(), ['1', '2', '4', '5', '6', '8']);
  assert.equal(byIssue[1].problem, '');
  assert.equal(byIssue[2].paid, true);
  assert.match(byIssue[4].problem, /queued wallet differs/);
  assert.match(byIssue[5].problem, /pinner payouts are reviewed there/);
  assert.match(byIssue[6].problem, /credit stays in the fund/);
  assert.match(byIssue[8].problem, /Invalid payout amount/);
  const summary = siblingPayrollSummary(state);
  assert.equal(summary.ready.length, 1);
  assert.equal(summary.shortfall.USDC, 1_000_000n);
});

test('sibling payout batches one recipient with approval first and refuses a changed queue', async () => {
  const { loadSiblingPayroll, paySiblingRows, siblingSource } = await load();
  const source = siblingSource('TheJollyLaMa/DecentBusking');
  const data = files({ contributors: [{ github: 'alice', walletAddress: ALICE }],
    pending: [entry(1, 'alice', ALICE, { role: 'implementer' }), entry(2, 'alice', ALICE, { role: 'idea-originator', amount: '0.5' })] });
  const router = fakeRouter({ balance: 10_000_000n, approved: false });
  const state = await loadSiblingPayroll({ source, ethers, fetchImpl: fakeFetch(data), router });
  const result = await paySiblingRows({ source, rows: state.rows, signer, ethers, fetchImpl: fakeFetch(data), router });
  assert.equal(result.txHash, '0xpayoutBatch');
  const names = router.calls.map(call => call[0]);
  assert.deepEqual(names, ['setContributorApproved', 'payoutBatch.static', 'payoutBatch']);
  const [, fundId, asset, recipient, amounts, references, repositories, contributors, uris] = router.calls[2];
  assert.equal(fundId, ethers.id('dbusk-repo-dev'));
  assert.equal(asset, USDC);
  assert.equal(recipient, ethers.getAddress(ALICE));
  assert.deepEqual(amounts, [2_000_000n, 500_000n]);
  assert.deepEqual(references, [ethers.id('TheJollyLaMa/DecentBusking#1:alice:implementer:USDC'),
    ethers.id('TheJollyLaMa/DecentBusking#2:alice:idea-originator:USDC')]);
  assert.deepEqual(repositories, [ethers.id('TheJollyLaMa/DecentBusking'), ethers.id('TheJollyLaMa/DecentBusking')]);
  assert.deepEqual(contributors, [ethers.id('alice'), ethers.id('alice')]);
  assert.deepEqual(uris, ['https://github.com/TheJollyLaMa/DecentBusking/issues/1', 'https://github.com/TheJollyLaMa/DecentBusking/issues/2']);

  const changed = structuredClone(data);
  changed['payroll-queue.json'].pending[1].amount = '5';
  await assert.rejects(paySiblingRows({ source, rows: state.rows, signer, ethers, fetchImpl: fakeFetch(changed), router: fakeRouter({ balance: 10_000_000n }) }),
    /payroll changed/);
});

test('funding opens a missing allocation, approves the exact amount, then deposits', async () => {
  const { fundSiblingAllocation, siblingSource } = await load();
  const source = siblingSource('TheJollyLaMa/DecentCanopy');
  const asset = { address: USDC, decimals: 6 };
  const tokenCalls = [];
  const token = {
    decimals: async () => 6n,
    balanceOf: async () => 20_000_000n,
    allowance: async () => 0n,
    approve: async (...args) => { tokenCalls.push(args); return { hash: '0xapprove', wait: async () => ({ status: 1 }) }; },
  };
  const router = fakeRouter({ fundExists: false });
  const result = await fundSiblingAllocation({ source, signer, ethers, asset, amountUnits: 10_000_000n, router, token });
  assert.equal(result.createdTxHash, '0xcreateFund');
  assert.deepEqual(router.calls.map(call => call[0]), ['createFund.static', 'createFund', 'fundToken.static', 'fundToken']);
  assert.deepEqual(router.calls[1].slice(1), [ethers.id('decentcanopy-repo-dev'), source.fundMetadataUri]);
  assert.deepEqual(router.calls[3].slice(1), [ethers.id('decentcanopy-repo-dev'), USDC, 10_000_000n]);
  assert.deepEqual(tokenCalls, [[ROUTER, 10_000_000n]]);

  await assert.rejects(fundSiblingAllocation({ source, signer, ethers, asset, amountUnits: 10_000_000n, token,
    router: fakeRouter({ fundExists: false, roles: [ROLE.payroll] }) }), /router admin wallet/);
});
