const test = require('node:test');
const assert = require('node:assert/strict');

test('ENS gifts require one recipient-owned name with a bounded mainnet ETH cap', async () => {
  const { campaignGifts, ensNameGiftConfig, ensNameGiftTerms, campaignGiftWinners } =
    await import('../js/promotions.mjs');
  const config = { capAsset: 'eth', capUnits: '5000000000000000', minLength: 5 };
  assert.deepEqual(ensNameGiftConfig(config), config);
  assert.equal(ensNameGiftConfig({ ...config, capAsset: 'usd' }), null);
  assert.equal(ensNameGiftConfig({ ...config, capUnits: '0' }), null);
  assert.equal(ensNameGiftConfig({ ...config, minLength: 4 }), null);
  assert.equal(ensNameGiftConfig({ ...config, minLength: 64 }), null);
  const gifts = campaignGifts([{ trigger: 'participation', amountUnits: '0', supporter: false, ensName: config }]);
  assert.deepEqual(gifts[0].ensName, config);
  assert.equal(campaignGifts([
    ...gifts, { trigger: 'top', amountUnits: '0', supporter: false, ensName: config },
  ]), null, 'one wallet cannot earn two ENS gifts from one campaign');
  assert.match(ensNameGiftTerms(gifts), /Ethereum mainnet/);
  assert.match(ensNameGiftTerms(gifts, 6), /At most 6 names.*Ξ0\.03 total/);
  const awards = campaignGiftWinners({ id: 'pilot', template: 'musician-referral', maxAwards: 1,
    curatedReferrers: ['0x' + '11'.repeat(20)], gifts }, [{
    campaignId: 'pilot', wallet: '0x' + '11'.repeat(20), status: 'approved',
  }]);
  assert.deepEqual(awards.map(item => item.ensName), [config]);
});

test('ENS labels are normalized and limited to one label', async () => {
  const { normalizeEnsGiftLabel, ensGiftMaxValueWei, ensGiftCapWei, renderEnsGiftCard } =
    await import('../js/ens-name-gift.mjs');
  const normalize = value => value.toLowerCase();
  assert.equal(normalizeEnsGiftLabel('  Musician.ETH ', 5, normalize), 'musician');
  assert.throws(() => normalizeEnsGiftLabel('tiny.eth', 5, normalize), /at least 5/);
  assert.throws(() => normalizeEnsGiftLabel('two.words.eth', 5, normalize), /single name/);
  assert.throws(() => normalizeEnsGiftLabel('bad_name.eth', 5, () => { throw new Error('invalid code point'); }), /ENSIP-15/);
  assert.equal(ensGiftCapWei({ capAsset: 'eth', capUnits: '1000' }), 1000n);
  assert.equal(ensGiftMaxValueWei(100n, 105n), '105');
  assert.throws(() => ensGiftMaxValueWei(106n, 105n), /above the gift cap/);
  const markup = renderEnsGiftCard({ campaign: { id: 'x', title: '<script>' },
    award: { ensName: { status: 'chosen', name: '<img>' } }, gift: { capText: '0.005 ETH', minLength: 5 } });
  assert.doesNotMatch(markup, /<script>|<img>/);
  assert.match(markup, /&lt;script&gt;/);
});

test('delivered ENS gifts retain expiry and renewal guidance without a name chooser', async () => {
  const { renderEnsGiftCard, ensGiftStatusText } = await import('../js/ens-name-gift.mjs');
  const markup = renderEnsGiftCard({ campaign: { id: 'offer', title: 'Welcome' },
    award: { id: 'gift-participation', ensName: {
      status: 'delivered', name: 'newmusician.eth', expiresAt: '2027-12-01T12:00:00Z',
    } }, gift: { capText: '0.005 ETH', minLength: 5 } });
  assert.match(markup, /newmusician\.eth is yours/);
  assert.match(markup, /2027-12-01/);
  assert.match(markup, /app\.ens\.domains/);
  assert.match(markup, /Someone else can pay the renewal without taking ownership/);
  assert.doesNotMatch(markup, /data-ens-gift-form/);
  assert.match(ensGiftStatusText({ status: 'committed', name: 'newmusician.eth' }), /not reserved/);
});

test('ENS mainnet verifier refuses an RPC connected to another chain', async () => {
  const { createEnsNameGiftVerifier } = await import('../discord-bot/ens-name-gift-verifier.js');
  const calls = [];
  const verifier = createEnsNameGiftVerifier({ provider: {
    getNetwork: async () => ({ chainId: 8453n }),
    getTransactionReceipt: async () => { calls.push('receipt'); },
  } });
  await assert.rejects(verifier.quote('example'), /not connected to Ethereum mainnet/);
  await assert.rejects(verifier.verifyCommit({ txHash: '0x' + '11'.repeat(32), commitment: '0x' + '22'.repeat(32),
    admin: '0x' + '33'.repeat(20) }), /not connected to Ethereum mainnet/);
  assert.deepEqual(calls, []);
});

test('DecentCanopy ENS gifts can be declined, name their app, and reconcile from ensGiftAwards', async () => {
  const { ENS_GIFT_STATUSES, ensGiftStatusText, ensGiftInstructions, runEnsGiftRegistration } = await import('../js/ens-name-gift.mjs');
  assert.ok(ENS_GIFT_STATUSES.includes('declined'));
  assert.equal(ensGiftStatusText({ status: 'declined' }), 'ENS gift declined');
  assert.equal(ensGiftStatusText({ status: 'declined', name: 'creator.eth' }), 'creator.eth gift declined');
  const ens = { status: 'delivered', name: 'creator.eth', expiresAt: '2027-12-01T12:00:00Z' };
  assert.match(ensGiftInstructions(ens).at(-1), /^DecentBusking does not hold/);
  assert.match(ensGiftInstructions(ens, { app: 'DecentCanopy' }).at(-1), /^DecentCanopy does not hold/);
  const wallet = '0x' + '11'.repeat(20), commitment = '0x' + 'aa'.repeat(32), registerTxHash = '0x' + 'bb'.repeat(32);
  const journal = new Map([[`decentbusking:ens-gift:offer:${wallet}`,
    JSON.stringify({ commitment, secret: '0x' + 'cc'.repeat(32), commitTxHash: '0x' + 'dd'.repeat(32), registerTxHash })]]);
  const storage = { getItem: k => journal.get(k) ?? null, setItem: (k, v) => journal.set(k, v), removeItem: k => journal.delete(k) };
  const award = { id: 'ens-name', wallet, ensName: { status: 'committed', commitment, label: 'creator', name: 'creator.eth' } };
  const commands = [];
  const result = await runEnsGiftRegistration({ campaign: { id: 'offer' }, award, storage, adminAddress: wallet,
    command: async body => {
      commands.push(body);
      return { campaigns: [{ id: 'offer', ensGiftAwards: [{ ...award, ensName: { ...award.ensName, status: 'delivered' } }] }] };
    } });
  assert.deepEqual(commands.map(c => [c.action, c.giftId, c.txHash]), [['record-ens-registration', 'ens-name', registerTxHash]]);
  assert.equal(result.registerTxHash, registerTxHash);
  assert.equal(journal.size, 0, 'the local secret is cleared once ownership is recorded');
  const direct = { ...award, id: 'ens-' + '12'.repeat(8) };
  journal.set(`decentbusking:ens-gift:${direct.id}:${wallet}`, JSON.stringify({ commitment, secret: '0x' + 'cc'.repeat(32), registerTxHash }));
  commands.length = 0;
  await runEnsGiftRegistration({ award: direct, storage, adminAddress: wallet, command: async body => {
    commands.push(body);
    return { campaigns: [], ensGifts: [{ ...direct, ensName: { ...direct.ensName, status: 'delivered' } }] };
  } });
  assert.deepEqual(commands, [{ action: 'record-ens-registration', giftId: direct.id, wallet, txHash: registerTxHash }],
    'a campaign-free gift is addressed by its own id');
  assert.equal(journal.size, 0);
});

// One mock Contract serves the ENSv2 registrar, Chainlink, USDC and the Uniswap quoter.
function ensMainnetMocks(realEthers, { admin, sent, usdc }) {
  return {
    BrowserProvider: class {
      getNetwork = async () => ({ chainId: 1n });
      getSigner = async () => ({ getAddress: async () => admin, sendTransaction: async tx => {
        sent.push(['swap', tx.to, tx.value, tx.data]);
        return { hash: '0x' + 'b1'.repeat(32), wait: async () => { usdc.balance += usdc.swapOut; } };
      } });
      getBalance = async () => usdc.eth;
      getFeeData = async () => ({ maxFeePerGas: 10n ** 9n });
      getBlock = async () => ({ timestamp: 2000 });
    },
    Contract: class {
      makeCommitment = async (...args) => realEthers.keccak256(realEthers.AbiCoder.defaultAbiCoder().encode(
        ['string', 'address', 'bytes32', 'address', 'address', 'uint64', 'bytes32'], args));
      isAvailable = async () => true;
      getRegisterPrice = async () => ({ base: 8000000n, premium: 0n });
      MIN_COMMITMENT_AGE = async () => 60n;
      MAX_COMMITMENT_AGE = async () => 86400n;
      commitmentAt = async () => 1000n;
      latestRoundData = async () => ({ answer: 2000n * 10n ** 8n });
      balanceOf = async () => usdc.balance;
      allowance = async () => usdc.allowance;
      quoteExactOutputSingle = async ({ amount }) => ({ amountIn: amount * 10n ** 12n / 2000n });
      commit = async () => {
        if (usdc.commitFails) { usdc.commitFails = false; throw Object.assign(new Error('execution reverted (no data present)'), { code: 'CALL_EXCEPTION' }); }
        sent.push(['commit']);
        return { hash: '0x' + 'c1'.repeat(32), wait: async () => {} };
      };
      approve = async (spender, amount) => {
        sent.push(['approve', spender, amount]);
        return { hash: '0x' + 'a1'.repeat(32), wait: async () => { usdc.allowance = amount; } };
      };
      register = async (...args) => { sent.push(['register', args[1], args[6]]); return { hash: '0x' + 'e1'.repeat(32), wait: async () => {} }; };
    },
  };
}

test('ENSv2 runner buys missing USDC with ETH, approves it and registers, relaying proofs without leaving Ethereum', async () => {
  const realEthers = require('../discord-bot/node_modules/ethers');
  const { runEnsGiftRegistration, prepareEnsGiftPlan, ENS_GIFT_PAYMENT, ENS_MAINNET } = await import('../js/ens-name-gift.mjs');
  const admin = '0x' + '22'.repeat(20), wallet = '0x' + '33'.repeat(20), giftId = 'ens-' + '34'.repeat(8);
  const journal = new Map();
  const storage = { getItem: k => journal.get(k) ?? null, setItem: (k, v) => journal.set(k, v), removeItem: k => journal.delete(k) };
  const commitment = prepareEnsGiftPlan({ scope: giftId, label: 'creator', owner: wallet, ethers: realEthers, storage });
  const sent = [], switches = [], proofs = [], statuses = [];
  const usdc = { eth: 3n * 10n ** 15n, balance: 0n, allowance: 0n, swapOut: 8000000n, commitFails: false };
  const ethers = { ...realEthers, ...ensMainnetMocks(realEthers, { admin, sent, usdc }) };
  const ethereum = { request: async ({ params }) => { switches.push(params[0].chainId); } };
  const award = { id: giftId, wallet, ensName: { status: 'prepared', label: 'creator', name: 'creator.eth', commitment,
    maxValueWei: String(10n ** 16n) } };
  const proof = async body => {
    proofs.push([body.action, body.txHash]);
    const status = body.action === 'record-ens-commit' ? 'committed' : 'delivered';
    return { campaigns: [], ensGifts: [{ ...award, ensName: { ...award.ensName, status } }] };
  };
  const run = () => runEnsGiftRegistration({ award, storage, adminAddress: admin, ethers, ethereum, proof,
    onStatus: text => statuses.push(text), command: async () => assert.fail('no signed command is needed') });
  // 8 USDC at $2000/ETH: swap 0.004 ETH + 1% slippage; gas for commit, swap, approve and register at 1 gwei.
  await assert.rejects(run(), /Add 0\.00167 ETH on Ethereum mainnet.*needs about 0\.00467 ETH.*Nothing was sent/);
  assert.deepEqual([sent, switches], [[], ['0x1', '0x2105']], 'a short wallet sends nothing');
  usdc.eth = 10n ** 18n; usdc.commitFails = true; switches.length = 0;
  await assert.rejects(run(), /^Error: Ethereum rejected the ENS commit; nothing more was spent/);
  assert.deepEqual([sent, switches], [[], ['0x1', '0x2105']], 'a bare revert becomes a readable message');
  switches.length = 0;
  const result = await run();
  const swapWei = 404n * 10n ** 13n;
  assert.deepEqual(sent.map(([kind, ...rest]) => [kind, ...rest.slice(0, 2)]), [
    ['commit'], ['swap', ENS_GIFT_PAYMENT.swapRouter, swapWei], ['approve', ENS_MAINNET.registrar, 8000000n],
    ['register', wallet, ENS_GIFT_PAYMENT.usdc],
  ]);
  const router = new realEthers.Interface(['function multicall(uint256 deadline, bytes[] data)',
    'function exactOutputSingle(tuple(address tokenIn, address tokenOut, uint24 fee, address recipient, uint256 amountOut, uint256 amountInMaximum, uint160 sqrtPriceLimitX96) params)',
    'function refundETH()']);
  const multicall = router.parseTransaction({ data: sent[1][3] });
  const [swap, refund] = multicall.args.data.map(data => router.parseTransaction({ data }));
  assert.equal(multicall.args.deadline, 3800n);
  assert.deepEqual([swap.args.params.recipient, swap.args.params.amountOut, swap.args.params.amountInMaximum, refund.name],
    [realEthers.getAddress(admin), 8000000n, swapWei, 'refundETH'], 'the swap buys exactly the shortfall and refunds unused ETH');
  assert.ok(statuses.includes('Transaction 1 of 4: commit the name privately · confirm in your wallet…'));
  assert.ok(statuses.includes('Transaction 4 of 4: register creator.eth for 8.00 USDC · confirm in your wallet…'));
  assert.deepEqual(switches, ['0x1', '0x2105'], 'one switch to Ethereum and one back to Base');
  assert.deepEqual(proofs, [['record-ens-commit', '0x' + 'c1'.repeat(32)], ['record-ens-registration', '0x' + 'e1'.repeat(32)]]);
  assert.equal(result.registerTxHash, '0x' + 'e1'.repeat(32));
  assert.equal(journal.size, 0, 'the local secret is cleared once ownership is recorded');
});

test('a plan made for the retired ENSv1 controller is replaced with one signed command before any mainnet transaction', async () => {
  const realEthers = require('../discord-bot/node_modules/ethers');
  const { runEnsGiftRegistration, legacyEnsGiftCommitment, ensGiftJournal } = await import('../js/ens-name-gift.mjs');
  const admin = '0x' + '22'.repeat(20), wallet = '0x' + '33'.repeat(20), giftId = 'ens-' + '56'.repeat(8);
  const secret = '0x' + '77'.repeat(32);
  const legacy = legacyEnsGiftCommitment(realEthers, { label: 'creator', owner: wallet, secret });
  const journal = new Map([[`decentbusking:ens-gift:${giftId}:${wallet}`,
    JSON.stringify({ commitment: legacy, secret, commitTxHash: '0x' + 'dd'.repeat(32) })]]);
  const storage = { getItem: k => journal.get(k) ?? null, setItem: (k, v) => journal.set(k, v), removeItem: k => journal.delete(k) };
  const sent = [], commands = [];
  const usdc = { eth: 10n ** 14n, balance: 0n, allowance: 0n, swapOut: 0n };
  const ethers = { ...realEthers, ...ensMainnetMocks(realEthers, { admin, sent, usdc }) };
  const award = { id: giftId, wallet, ensName: { status: 'committed', label: 'creator', name: 'creator.eth', commitment: legacy,
    commitTxHash: '0x' + 'dd'.repeat(32), committedAt: new Date().toISOString(), maxValueWei: String(10n ** 16n) } };
  await assert.rejects(runEnsGiftRegistration({ award, storage, adminAddress: admin, ethers,
    ethereum: { request: async () => {} }, proof: async () => assert.fail('nothing is confirmed yet'),
    command: async body => {
      commands.push(body);
      return { campaigns: [], ensGifts: [{ ...award, ensName: { status: 'prepared', label: 'creator', name: 'creator.eth',
        commitment: body.commitment, maxValueWei: award.ensName.maxValueWei } }] };
    } }), /Nothing was sent/);
  assert.deepEqual(commands.map(c => [c.action, c.giftId, c.wallet]), [['prepare-ens-commit', giftId, wallet]]);
  const saved = ensGiftJournal(giftId, wallet, storage);
  assert.equal(saved.commitment, commands[0].commitment);
  assert.notEqual(saved.commitment, legacy);
  assert.notEqual(saved.secret, secret, 'the replacement plan has a fresh secret');
  assert.equal(saved.commitTxHash, undefined, 'the retired commit is never reused');
  assert.deepEqual(sent, []);
});
