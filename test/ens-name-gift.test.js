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

test('with an unsigned proof relay the ENS runner stays on Ethereum and checks funds before each mainnet transaction', async () => {
  const realEthers = require('../discord-bot/node_modules/ethers');
  const { runEnsGiftRegistration, prepareEnsGiftPlan } = await import('../js/ens-name-gift.mjs');
  const admin = '0x' + '22'.repeat(20), wallet = '0x' + '33'.repeat(20), giftId = 'ens-' + '34'.repeat(8);
  const journal = new Map();
  const storage = { getItem: k => journal.get(k) ?? null, setItem: (k, v) => journal.set(k, v), removeItem: k => journal.delete(k) };
  const commitment = prepareEnsGiftPlan({ scope: giftId, label: 'creator', owner: wallet, ethers: realEthers, storage });
  const sent = [], switches = [], proofs = [];
  let balance = 10n ** 18n;
  const ethers = { ...realEthers,
    BrowserProvider: class {
      getNetwork = async () => ({ chainId: 1n });
      getSigner = async () => ({ getAddress: async () => admin });
      getBalance = async () => balance;
      getFeeData = async () => ({ maxFeePerGas: 10n ** 9n });
      getBlock = async () => ({ timestamp: 2000 });
    },
    Contract: class {
      makeCommitment = async registration => realEthers.keccak256(realEthers.AbiCoder.defaultAbiCoder().encode(
        ['tuple(string label, address owner, uint256 duration, bytes32 secret, address resolver, bytes[] data, uint8 reverseRecord, bytes32 referrer)'],
        [registration]));
      available = async () => true;
      rentPrice = async () => ({ base: 3n * 10n ** 15n, premium: 0n });
      minCommitmentAge = async () => 60n;
      maxCommitmentAge = async () => 86400n;
      commitments = async () => 1000n;
      commit = async () => { sent.push('commit'); return { hash: '0x' + 'c1'.repeat(32), wait: async () => {} }; };
      register = async (_, { value }) => { sent.push(`register:${value}`); return { hash: '0x' + 'e1'.repeat(32), wait: async () => {} }; };
    } };
  const ethereum = { request: async ({ params }) => { switches.push(params[0].chainId); } };
  const award = { id: giftId, wallet, ensName: { status: 'prepared', label: 'creator', name: 'creator.eth', commitment,
    maxValueWei: String(10n ** 16n) } };
  const proof = async body => {
    proofs.push([body.action, body.txHash]);
    const status = body.action === 'record-ens-commit' ? 'committed' : 'delivered';
    return { campaigns: [], ensGifts: [{ ...award, ensName: { ...award.ensName, status } }] };
  };
  const run = () => runEnsGiftRegistration({ award, storage, adminAddress: admin, ethers, ethereum, proof,
    command: async () => assert.fail('no signed command is needed') });
  balance = 3n * 10n ** 15n;
  await assert.rejects(run(), /Add 0\.0007 ETH on Ethereum mainnet.*Nothing was sent/);
  assert.deepEqual([sent, switches], [[], ['0x1', '0x2105']], 'a short wallet commits nothing');
  balance = 10n ** 18n; switches.length = 0;
  const result = await run();
  assert.deepEqual(sent, ['commit', `register:${33n * 10n ** 14n}`]);
  assert.deepEqual(switches, ['0x1', '0x2105'], 'one switch to Ethereum and one back to Base');
  assert.deepEqual(proofs, [['record-ens-commit', '0x' + 'c1'.repeat(32)], ['record-ens-registration', '0x' + 'e1'.repeat(32)]]);
  assert.equal(result.registerTxHash, '0x' + 'e1'.repeat(32));
  assert.equal(journal.size, 0, 'the local secret is cleared once ownership is recorded');
});
