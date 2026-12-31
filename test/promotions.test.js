const test = require('node:test');
const assert = require('node:assert/strict');
const { Wallet, Interface, id, ZeroHash } = require('../discord-bot/node_modules/ethers');
const owner = Wallet.createRandom();
const alice = Wallet.createRandom();
const bob = Wallet.createRandom();
const carol = Wallet.createRandom();
const dave = Wallet.createRandom();
const routerAddress = '0x' + 'ab'.repeat(20);
const txHash = '0x' + 'ab'.repeat(32);
const blockHash = '0x' + '12'.repeat(32);
const origin = 'https://busking.example';
const epoch = Date.parse('2026-10-30T18:00:00Z');
const input = (extra = {}) => ({ template: 'album', title: 'Bring an album', criteria: 'Approved album with delivery proof',
  terms: 'One reward, public evidence and activity on IPFS, admin review, no stacking. Disputes reviewed by steward.',
  rewardUnits: '10000000', budgetUnits: '10000000', maxAwards: 1, minOriginalTracks: 3, minPurchaseUnits: '5000000',
  requiredReferrals: 2, activityWindow: 'current-week',
  startsAt: '2026-10-30T17:00:00Z', endsAt: '2026-11-06T18:00:00Z',
  claimDeadline: '2026-11-13T18:00:00Z', ...extra });

async function fixture(options = {}, initialCheckpoint = null) {
  const { createPromotions } = await import('../discord-bot/promotions.js');
  const shared = await import('../js/promotions.mjs');
  let stored = structuredClone(initialCheckpoint), clock = epoch, balance = 100000000n, receipt = null, transaction = null;
  const provider = { getNetwork: async () => ({ chainId: 8453n }), getTransactionReceipt: async () => receipt,
    getTransaction: async () => transaction, getBlockNumber: async () => 100, getBlock: async () => ({ hash: blockHash }) };
  const cfg = { restore: async () => stored, save: async next => { stored = structuredClone(next); return 'ipfs://checkpoint'; },
    provider, routerAddress, ownerWallet: owner.address, readFunding: async () => balance,
    voteOnRadio: async v => ({ playId: v.playId, vote: v.vote }), now: () => clock, ...options };
  const service = createPromotions(cfg);
  const body = async (command, who = owner, overrides = {}) => {
    const b = { command, address: who.address, origin, issuedAt: new Date(clock).toISOString(),
      ...(options.application ? { application: options.application } : {}), ...overrides };
    b.signature = await who.signMessage(shared.promotionAuthorization(b));
    return b;
  };
  const view = async (who = owner) => service.execute(await body({ action: 'view' }, who), origin);
  const exec = async (c, who = owner) => service.execute(await body({ revision: (await view(who)).revision, ...c }, who), origin);
  const create = async campaign => {
    const snapshot = await exec({ action: 'save', campaign: campaign || input() });
    return snapshot.campaigns.at(-1);
  };
  const publish = c => exec({ action: 'status', campaignId: c.id, status: 'published' });
  const join = (c, who = alice, referrer = '') => exec({ action: 'join', campaignId: c.id, referrer,
    acceptTerms: true, termsVersion: c.version }, who);
  const claim = async (c, who = alice) => {
    const result = await exec({ action: 'claim', campaignId: c.id, evidence: 'Catalog and approved delivery proof' }, who);
    return result.claims.at(-1);
  };
  return { service, cfg, exec, view, body, create, publish, join, claim, shared,
    stored: () => stored, setTime: t => { clock = t; }, setBalance: b => { balance = b; },
    setReceipt: r => { receipt = r ? { blockHash, ...r } : r; }, setTransaction: tx => { transaction = tx; } };
}
const firstProjectInput = () => input({ application: 'decentcanopy', template: 'first-project',
  qualificationVersion: 'canopy-first-project-v1', fund: 'decentcanopy-promotionals', asset: 'usdc',
  title: 'First Project', maxAwards: 12, rewardUnits: '5000000', budgetUnits: '60000000' });

function migrationFixture() {
  const links = new Map();
  return {
    link(from, to) {
      const wallets = [from, to].map(w => w.address.toLowerCase());
      const profile = { originWallet: wallets[0], currentWallet: wallets[1], wallets };
      for (const w of wallets) links.set(w, profile);
    },
    profileIdentity: w => links.get(w) || { originWallet: w, currentWallet: w, wallets: [w] },
  };
}

test('linked profiles continue inviter attribution, curated eligibility, minted evidence and distinct votes without moving payment authority', async () => {
  const m = migrationFixture(), artist = Wallet.createRandom(), current = Wallet.createRandom();
  const ref = alice.address.toLowerCase(), subject = artist.address.toLowerCase(), newArtist = current.address.toLowerCase();
  const f = await fixture({ profileIdentity: m.profileIdentity, readPlaylist: () => [{ trackId: 'linked-track', tokenId: '7',
    mintStatus: 'minted', title: 'New mint', mintRecipient: newArtist }] });
  const c = await f.create(input({ template: 'musician-referral', rewardUnits: '25000000', budgetUnits: '150000000',
    maxAwards: 6, curatedReferrers: [alice.address] }));
  f.setBalance(150000000n);
  await f.publish(c);
  await f.exec({ action: 'set-inviter', referrer: alice.address }, artist);
  const radio = (w, n) => f.service.recordRadioVote({ wallet: w.address, voterId: 'same-browser-and-profile', playId: `linked-${n}` });
  await radio(artist, 0);
  m.link(alice, bob); m.link(artist, current);
  const before = f.stored().revision;
  await assert.rejects(radio(artist, 1), /current profile wallet/);
  await assert.rejects(f.exec({ action: 'set-inviter', referrer: bob.address }, current), /already recorded/);
  await assert.rejects(f.join(c, current, bob.address), /Already registered/);
  await assert.rejects(f.exec({ action: 'vote', campaignId: c.id, subjectWallet: artist.address, playId: 'linked-1',
    voterId: 'same-browser-and-profile', vote: 1 }, current), /own wallet/);
  assert.equal(f.stored().revision, before);
  assert.equal((await radio(current, 0))[0].outcome, 'already');
  for (let i = 1; i < 10; i++) await radio(current, i);
  const snapshot = await f.view(bob);
  assert.equal(snapshot.viewerWallet, bob.address.toLowerCase());
  assert.equal(snapshot.participantStats[0].invited, true);
  assert.deepEqual(snapshot.members.map(r => r.wallet), [ref, subject]);
  assert.equal(snapshot.votes.length, 10);
  assert.equal(snapshot.votes.at(-1).signerWallet, newArtist);
  const [claim] = snapshot.claims;
  assert.deepEqual([claim.wallet, claim.subjectWallet, claim.qualification.track.mintRecipient], [ref, subject, newArtist]);
  await assert.rejects(f.exec({ action: 'claim', campaignId: c.id, musicianWallet: newArtist, evidence: 'Again?' }, bob), /already recorded/);
  const forged = await f.body({ action: 'set-inviter', referrer: dave.address }, alice, { address: bob.address });
  await assert.rejects(f.service.execute(forged, origin), /authorization/);
  await assert.rejects(f.exec({ action: 'set-inviter', referrer: current.address }, bob), /loop/);
  const approved = (await f.exec({ action: 'review', claimId: claim.id, decision: 'approved', reason: 'Reviewed linked musician' })).claims[0];
  assert.equal(approved.legs[0].nextPaymentWallet, undefined);
  assert.equal(f.shared.promotionWorkReference(approved, 'referrer'), f.shared.promotionWorkReference(claim, 'referrer'));
  assert.deepEqual(await f.service.syncCampaigns(), { joined: 0, claimed: 0 });
  const state = await f.service.publicState();
  const { referralJourney } = await import('../js/referral-journey.mjs');
  const journey = referralJourney(state, current.address, { campaignId: c.id, now: epoch });
  assert.equal(journey.inviter, ref);
  assert.equal(journey.steps.find(s => s.id === 'review').status, 'done');
  assert.equal(state.participantProfiles.filter(p => p.wallet === bob.address.toLowerCase()).length, 1);
});

test('promotion migration evidence blocks independent destination records before link and refuses their use even if linking races', async () => {
  const m = migrationFixture();
  const f = await fixture({ profileIdentity: m.profileIdentity });
  const c = await f.create(); await f.publish(c); await f.join(c, alice); await f.join(c, bob);
  const claim = await f.claim(c, alice);
  const check = () => f.service.migrationEvidence(alice.address, bob.address);
  const revision = f.stored().revision;
  assert.ok((await check()).items.some(i => i.blocksLink && i.status === 'blocked'));
  m.link(alice, bob);
  assert.ok((await check()).items.some(i => i.blocksLink));
  await assert.rejects(f.claim(c, bob), /Conflicting promotion/);
  await assert.rejects(f.exec({ action: 'set-inviter', referrer: carol.address }, alice), /current profile wallet/);
  await assert.rejects(f.exec({ action: 'review', claimId: claim.id, decision: 'approved', reason: 'Collision' }), /Conflicting promotion/);
  assert.equal(f.stored().revision, revision);
});

test('linking during asynchronous verification cannot journal a stale signer vote', async () => {
  const m = migrationFixture();
  const f = await fixture({ profileIdentity: m.profileIdentity, voteOnRadio: async v => { m.link(alice, bob); return v; } });
  const c = await f.create(); await f.publish(c); await f.join(c, alice);
  await assert.rejects(f.exec({ action: 'vote', campaignId: c.id, playId: 'race-song', voterId: 'race-browser-00000000', vote: 1 }, alice), /migration changed/);
  assert.equal(f.stored().votes.length, 0);
});

test('gift and Supporter payments pin the independently resolved payee, retain the earning reference, and report old-wallet preparations', async () => {
  const m = migrationFixture(), source = alice.address.toLowerCase(), target = bob.address.toLowerCase();
  let route = source;
  const f = await fixture({ profileIdentity: m.profileIdentity, resolveBuskingPayee: w => w === source ? route : w,
    readPlaylist: () => [{ trackId: 'gift-track', title: 'Gift track', tokenId: '1', mintStatus: 'minted', mintRecipient: carol.address }] });
  const campaign = await f.create(input({ template: 'musician-referral', asset: 'eth', maxAwards: 1, requiredVotes: 1,
    rewardUnits: '200', budgetUnits: '200', legAmounts: { referrer: '100', musician: '100', 'dbusk-top10': '0', 'dbusk-playback': '0' },
    curatedReferrers: [alice.address], gifts: [{ trigger: 'top', amountUnits: '11', supporter: true }] }));
  await f.publish(campaign); await f.join(campaign, alice); await f.join(campaign, carol, source);
  await f.exec({ action: 'vote', campaignId: campaign.id, subjectWallet: carol.address, voterId: 'gift-browser-00000000', playId: 'song', vote: 1 }, carol);
  const [claim] = (await f.exec({ action: 'claim', campaignId: campaign.id, musicianWallet: carol.address, evidence: 'Qualified' }, alice)).claims;
  await f.exec({ action: 'review', claimId: claim.id, decision: 'approved', reason: 'Reviewed conversion' });
  await f.exec({ action: 'award-gifts', campaignId: campaign.id });
  await f.exec({ action: 'prepare-payment', legId: 'referrer', claimId: claim.id });
  m.link(alice, bob); route = target;
  const evidence = () => f.service.migrationEvidence(source, target);
  let items = (await evidence()).items;
  assert.ok(items.some(i => i.key.endsWith(`${claim.id}:referrer`) && i.status === 'blocked' && !i.blocksLink));
  assert.ok(items.some(i => i.key.includes(':gift:') && i.status === 'done'));
  const gift = { campaignId: campaign.id, giftId: 'gift-top', wallet: source };
  await assert.rejects(f.exec({ action: 'prepare-gift', ...gift }), /destination changed/);
  await f.exec({ action: 'prepare-gift', ...gift, expectedRecipient: target });
  const lot = { campaignId: campaign.id, wallet: source };
  await assert.rejects(f.exec({ action: 'prepare-supporter', ...lot, expectedRecipient: source }), /destination changed/);
  await f.exec({ action: 'prepare-supporter', ...lot, expectedRecipient: target });
  route = dave.address.toLowerCase();
  await f.exec({ action: 'release-gift-preparation', ...gift, confirmNoBroadcast: true, reason: 'Confirmed no broadcast' });
  await assert.rejects(f.exec({ action: 'prepare-gift', ...gift, expectedRecipient: route }), /destination changed/);
  await f.exec({ action: 'prepare-gift', ...gift, expectedRecipient: target });
  const iface = new Interface(['event PayrollPaid(bytes32 indexed fundId,address indexed asset,address indexed recipient,uint256 amount,bytes32 workReference,bytes32 repositoryIdHash,bytes32 contributorIdHash,string metadataUri,bytes32 metadataHash)']);
  const proof = (w, refWallet) => ({ status: 1, to: routerAddress, blockNumber: 99, logs: [{ address: routerAddress,
    ...iface.encodeEventLog('PayrollPaid', [id(campaign.fund), f.shared.PROMOTIONS_ETH, w, 11n,
      id(f.shared.promotionWorkReference({ campaignId: campaign.id, wallet: refWallet }, gift.giftId)), id('repo'), id('winner'), '', ZeroHash]) }] });
  for (const [w, ref] of [[source, source], [target, target]]) {
    f.setReceipt(proof(w, ref)); await assert.rejects(f.exec({ action: 'reconcile-gift', ...gift, txHash }), /proofs/);
  }
  f.setReceipt(proof(target, source)); await f.exec({ action: 'reconcile-gift', ...gift, txHash });
  const nft = f.shared.SUPPORTER_REWARD, transfers = new Interface(f.shared.SUPPORTER_REWARD_ABI), nftHash = '0x' + '99'.repeat(32);
  const transfer = w => ({ status: 1, to: nft.contract, blockNumber: 99, logs: [{ address: nft.contract,
    ...transfers.encodeEventLog('TransferSingle', [owner.address, owner.address, w, nft.tokenId, 1]) }] });
  f.setReceipt(transfer(source)); await assert.rejects(f.exec({ action: 'reconcile-supporter', ...lot, txHash: nftHash }), /Missing a transfer/);
  f.setReceipt(transfer(target)); await f.exec({ action: 'reconcile-supporter', ...lot, txHash: nftHash });
  items = (await evidence()).items;
  for (const hash of [txHash, nftHash]) assert.ok(items.some(i => i.status === 'done' && i.evidence.includes(target) && i.evidence.includes(hash)));
  assert.deepEqual(f.shared.supporterRewardQueue((await f.view()).campaigns).map(r => [r.wallet, r.recipient, r.status]), [[source, target, 'delivered']]);
});
const mixedReferralInput = (shared, extra = {}) => input({
  template: 'musician-referral', settlementVersion: shared.REFERRAL_MIXED_SETTLEMENT_VERSION,
  asset: 'mixed', rewardUnits: '1', budgetUnits: '8', maxAwards: 8, requiredVotes: 10,
  legAssets: { referrer: 'eth', musician: 'eth', 'dbusk-top10': 'usdc', 'dbusk-playback': 'usdc' },
  legAmounts: { referrer: '2500000000000000', musician: '1250000000000000', 'dbusk-top10': '5000000', 'dbusk-playback': '5000000' },
  curatedReferrers: [alice.address, bob.address, carol.address], gifts: [], supporterRewards: [shared.SUPPORTER_REWARD],
  ...extra,
});

test('campaign names and referrer display names persist without changing campaign promises or granting a role', async () => {
  const f = await fixture();
  const c = await f.create(mixedReferralInput(f.shared, { supporterRewards: [] }));
  await assert.rejects(f.exec({ action: 'rename-campaign', campaignId: c.id, title: 'Mine' }, alice), /Only the configured admin/);
  for (const title of ['', 'x'.repeat(101)]) {
    await assert.rejects(f.exec({ action: 'rename-campaign', campaignId: c.id, title }), /Campaign name/);
  }
  const before = structuredClone(f.stored().campaigns[0]);
  await f.exec({ action: 'rename-campaign', campaignId: c.id, title: 'More voices on the radio' });
  const renamed = f.stored().campaigns[0];
  assert.equal(renamed.title, 'More voices on the radio');
  assert.deepEqual(renamed.nameHistory.map(h => [h.before, h.after]), [[before.title, renamed.title]]);
  for (const key of ['id', 'version', 'budgetUnits', 'maxAwards', 'terms', 'legAmounts', 'supporterRewards']) {
    assert.deepEqual(renamed[key], before[key]);
  }
  await f.exec({ action: 'curate-referrer', campaignId: c.id, referrer: dave.address, name: 'Bobdub', reason: 'New invited referrer' });
  assert.equal(f.stored().campaigns[0].curatedReferrerNames[dave.address.toLowerCase()], 'Bobdub');
  assert.equal(f.stored().campaigns[0].curationHistory[0].name, 'Bobdub');
  const { validatePromotionCheckpoint } = await import('../discord-bot/promotions.js');
  assert.doesNotThrow(() => validatePromotionCheckpoint(f.stored()));
});

test('mixed campaign expansion funds extra slots, preserves earned gifts and settlement work, and restores its history', async () => {
  const musician = Wallet.createRandom();
  let stock = 1n, deadline = Date.parse('2026-11-13T18:00:00Z') / 1000;
  const balances = { eth: 3750000000000000n, usdc: 10000000n };
  const f = await fixture({
    readFunding: async (_fund, asset) => balances[asset],
    readEscrowHeld: async () => stock,
    readEscrowInfo: async () => ({ depositor: owner.address, claimDeadline: deadline, tokenKind: 1 }),
    readPlaylist: () => [{ trackId: 'expanding-track', title: 'Campaign song', mintStatus: 'minted',
      tokenId: '1', mintRecipient: musician.address }],
  });
  const c = await f.create(mixedReferralInput(f.shared, { maxAwards: 1, budgetUnits: '1', requiredVotes: 1 }));
  await f.publish(c);
  await f.join(c, alice);
  await f.join(c, musician, alice.address);
  await f.exec({ action: 'vote', campaignId: c.id, subjectWallet: musician.address, playId: 'growth-vote',
    voterId: 'growth-browser-0000000', vote: 1 }, musician);
  const claim = (await f.exec({ action: 'claim', campaignId: c.id, musicianWallet: musician.address,
    evidence: 'Mint and distinct campaign vote' }, alice)).claims[0];
  await f.exec({ action: 'review', claimId: claim.id, decision: 'approved', reason: 'Reviewed musician' });
  await f.exec({ action: 'prepare-fund-match-source', claimId: claim.id, legId: 'dbusk-top10' });
  const claimsBefore = structuredClone(f.stored().claims);
  const expansion = { action: 'amend', campaignId: c.id, maxAwards: 3, endsAt: '2026-11-20T18:00:00Z',
    claimDeadline: '2026-11-27T18:00:00Z', reason: 'Welcome more musicians; same rewards' };
  await assert.rejects(f.exec(expansion, bob), /Only the configured admin/);
  await assert.rejects(f.exec({ ...expansion, maxAwards: 101 }), /cannot exceed 100/);
  await assert.rejects(f.exec(expansion), /Fund balance/);
  balances.eth *= 3n; balances.usdc *= 3n;
  await assert.rejects(f.exec(expansion), /Escrow 3 copies/);
  stock = 3n;
  await assert.rejects(f.exec(expansion), /Escrow 3 copies/, 'a date extension requires matching NFT coverage through the new deadline');
  deadline = Date.parse(expansion.claimDeadline) / 1000;
  const expanded = (await f.exec(expansion)).campaigns[0];
  assert.equal(expanded.maxAwards, 3);
  assert.equal(expanded.budgetUnits, '3');
  assert.equal(expanded.baseBudgetUnits, '1');
  assert.equal(expanded.remainingAwards, 2);
  assert.deepEqual(expanded.legAmounts, c.legAmounts);
  assert.deepEqual(expanded.supporterToken.eligibleWallets, [alice.address.toLowerCase()]);
  assert.deepEqual(f.stored().claims, claimsBefore, 'existing cash obligations and work references are unchanged');
  assert.equal(f.shared.supporterRewardQueue([expanded]).length, 1, 'an already-earned gift remains owed before the new slots fill');
  assert.equal(f.shared.referralFundMatchQueue([expanded], f.stored().claims, epoch).length, 2, 'already-available fund matches remain actionable');
  assert.match(expanded.terms, /^3 successful newcomers/);
  await assert.rejects(f.exec(expansion), /does not change/, 'repeating an absolute target cannot add more slots');
  await assert.rejects(f.exec({ ...expansion, maxAwards: 2 }), /must not decrease/);
  const { validatePromotionCheckpoint, createPromotions } = await import('../discord-bot/promotions.js');
  assert.doesNotThrow(() => validatePromotionCheckpoint(f.stored()));
  const restored = createPromotions({ ...f.cfg, restore: async () => f.stored() });
  assert.equal((await restored.publicState()).campaigns[0].maxAwards, 3);
});

test('eight mixed conversions reserve ETH and USDC separately and unlock escrowed baskets only after the final approval', async () => {
  const musicians = Array.from({ length: 8 }, () => Wallet.createRandom());
  let stock = 0n;
  const balances = { eth: 30000000000000000n, usdc: 80000000n };
  const f = await fixture({
    readFunding: async (_fund, asset) => balances[asset],
    readEscrowHeld: async () => stock,
    readEscrowInfo: async () => ({ depositor: owner.address, claimDeadline: Date.parse('2026-11-13T18:00:00Z') / 1000, tokenKind: 1 }),
    readPlaylist: () => musicians.map((who, i) => ({ trackId: `mixed-track-${i}`, title: 'Campaign song',
      mintStatus: 'minted', tokenId: String(i + 1), mintRecipient: who.address })),
  });
  const second = { ...f.shared.SUPPORTER_REWARD, tokenId: '79' };
  const c = await f.create(mixedReferralInput(f.shared, { supporterRewards: [f.shared.SUPPORTER_REWARD, second] }));
  assert.deepEqual(f.shared.campaignAssetBudgets(c), { eth: '30000000000000000', usdc: '80000000' });
  await assert.rejects(f.publish(c), /Escrow 3 copies/);
  stock = 2n;
  await assert.rejects(f.publish(c), /Escrow 3 copies/);
  stock = 3n;
  balances.usdc--;
  await assert.rejects(f.publish(c), /Fund balance/);
  balances.usdc++;
  await f.publish(c);
  await f.join(c, alice); await f.join(c, bob);
  const claims = [];
  for (const [i, musician] of musicians.entries()) {
    const referrer = i % 2 ? bob : alice;
    await f.join(c, musician, referrer.address);
    for (let vote = 0; vote < 10; vote++) await f.exec({ action: 'vote', campaignId: c.id, subjectWallet: musician.address,
      playId: `mixed-${i}-song-${vote}`, voterId: `mixed-browser-${i}-${vote}-0000000`, vote: vote % 2 ? 1 : -1 }, musician);
    let claim = (await f.view()).claims.find(item => item.subjectWallet === musician.address.toLowerCase());
    if (!claim) claim = (await f.exec({ action: 'claim', campaignId: c.id, musicianWallet: musician.address,
      evidence: 'Minted track and ten distinct votes' }, referrer)).claims.at(-1);
    assert.deepEqual(f.shared.supporterRewardQueue((await f.view()).campaigns), []);
    await f.exec({ action: 'review', claimId: claim.id, decision: 'approved', reason: 'Reviewed conversion evidence' });
    claims.push(claim);
  }
  const snapshot = await f.view();
  assert.equal(snapshot.campaigns[0].remainingAwards, 0);
  assert.deepEqual(snapshot.campaigns[0].supporterToken.eligibleWallets.sort(),
    [alice.address.toLowerCase(), bob.address.toLowerCase()].sort());
  assert.equal(f.shared.supporterRewardQueue(snapshot.campaigns).length, 4);
  const queue = f.shared.referralFundMatchQueue(snapshot.campaigns, snapshot.claims, epoch);
  assert.equal(queue.length, 16);
  assert.ok(queue.every(leg => leg.sourceAsset === 'usdc' && leg.amountUnits === '5000000' && leg.usdcUnits === '5000000'));
  const stats = (await f.service.publicState()).participantProfiles.find(p => p.wallet === alice.address.toLowerCase());
  assert.equal(stats.assetUnits.eth.approvedUnits, '10000000000000000');
  assert.equal(stats.assetUnits.usdc.approvedUnits, '0');
  assert.equal(f.shared.participantMoneyText(stats, 'approvedUnits'), 'Ξ0.01');
  const claim = claims[0];
  await f.exec({ action: 'prepare-payment', claimId: claim.id, legId: 'referrer' });
  const iface = new Interface([
    'event PayrollPaid(bytes32 indexed fundId,address indexed asset,address indexed recipient,uint256 amount,bytes32 workReference,bytes32 repositoryIdHash,bytes32 contributorIdHash,string metadataUri,bytes32 metadataHash)',
    'event FundFunded(bytes32 indexed fundId,address indexed asset,address indexed funder,uint256 amount)',
    'event Transfer(address indexed from,address indexed to,uint256 value)',
  ]);
  const receipt = asset => ({ status: 1, to: routerAddress, blockNumber: 99, logs: [{
    address: routerAddress, ...iface.encodeEventLog('PayrollPaid', [id(f.shared.REFERRALS_FUND), asset, alice.address,
      2500000000000000n, id(f.shared.promotionWorkReference(claim, 'referrer')), id('repo'), id('alice'), '', ZeroHash]),
  }] });
  f.setReceipt(receipt(f.shared.PROMOTIONS_USDC));
  await assert.rejects(f.exec({ action: 'reconcile', claimId: claim.id, legId: 'referrer', txHash }), /payment|event|match/i);
  f.setReceipt(receipt(f.shared.CAMPAIGN_ASSETS.eth.address));
  await f.exec({ action: 'reconcile', claimId: claim.id, legId: 'referrer', txHash });
  const paid = (await f.view()).campaigns[0];
  assert.equal(paid.assetTotals.eth.paidUnits, '2500000000000000');
  assert.equal(paid.assetTotals.usdc.paidUnits, '0');
  const target = { claimId: claim.id, legId: 'dbusk-top10' };
  await f.exec({ action: 'prepare-fund-match-source', ...target });
  const sourceReceipt = asset => ({ status: 1, to: routerAddress, blockNumber: 99, logs: [
    { address: routerAddress, ...iface.encodeEventLog('PayrollPaid', [id(f.shared.REFERRALS_FUND), asset,
      owner.address, 5000000n, id(f.shared.promotionWorkReference(claim, target.legId)), id('repo'), id('owner'), '', ZeroHash]) },
    { address: f.shared.PROMOTIONS_USDC, ...iface.encodeEventLog('Transfer', [routerAddress, owner.address, 5000000n]) },
  ] });
  const sourceHash = '0x' + '33'.repeat(32), depositHash = '0x' + '44'.repeat(32);
  f.setReceipt(sourceReceipt(f.shared.PROMOTIONS_ETH));
  await assert.rejects(f.exec({ action: 'reconcile-fund-match-source', ...target, txHash: sourceHash }), /proofs/);
  f.setReceipt(sourceReceipt(f.shared.PROMOTIONS_USDC));
  await f.exec({ action: 'reconcile-fund-match-source', ...target, txHash: sourceHash });
  await f.exec({ action: 'prepare-fund-match-deposit', ...target });
  const depositReceipt = amount => ({ status: 1, to: routerAddress, blockNumber: 99, logs: [
    { address: routerAddress, ...iface.encodeEventLog('FundFunded', [id('dbusk-top10'), f.shared.PROMOTIONS_USDC, owner.address, amount]) },
    { address: f.shared.PROMOTIONS_USDC, ...iface.encodeEventLog('Transfer', [owner.address, routerAddress, amount]) },
  ] });
  f.setReceipt(depositReceipt(5000001n));
  await assert.rejects(f.exec({ action: 'reconcile-fund-match-deposit', ...target, txHash: depositHash }), /proofs/);
  f.setReceipt(depositReceipt(5000000n));
  const settled = await f.exec({ action: 'reconcile-fund-match-deposit', ...target, txHash: depositHash });
  assert.equal(settled.claims[0].legs.find(leg => leg.id === 'dbusk-top10').status, 'paid');
  assert.equal(settled.campaigns[0].assetTotals.usdc.paidUnits, '5000000');
  assert.equal(f.shared.participantMoneyText({ ...stats, assetUnits: undefined }, 'paidUnits'), 'Amounts unavailable');
  await f.exec({ action: 'prepare-supporter', campaignId: c.id, wallet: bob.address, tokenKey: f.shared.supporterRewardKey(second) });
  await assert.rejects(f.exec({ action: 'review', claimId: claims[2].id, decision: 'rejected', reason: 'Reverse after gift started' }), /basket transfer/);
  const { validatePromotionCheckpoint, createPromotions } = await import('../discord-bot/promotions.js');
  assert.doesNotThrow(() => validatePromotionCheckpoint(f.stored()));
  const restored = createPromotions({ ...f.cfg, restore: async () => f.stored() });
  assert.equal((await restored.publicState()).campaigns[0].assetTotals.eth.paidUnits, '2500000000000000');
});

test('mixed referrals permit no NFT gift but reject wrong fund currencies, unsupported extras and invalid escrow ownership or deadlines', async () => {
  let info = { depositor: alice.address, claimDeadline: Date.parse('2026-11-13T18:00:00Z') / 1000, tokenKind: 1 };
  const f = await fixture({ readFunding: async () => 10n ** 20n, readEscrowHeld: async () => 3n, readEscrowInfo: async () => info });
  const c = await f.create(mixedReferralInput(f.shared));
  await assert.rejects(f.publish(c), /Escrow 3 copies/);
  info = { ...info, depositor: owner.address, claimDeadline: epoch / 1000 };
  await assert.rejects(f.publish(c), /Escrow 3 copies/);
  info = { ...info, claimDeadline: Date.parse(c.claimDeadline) / 1000, tokenKind: 2 };
  await assert.rejects(f.publish(c), /Escrow 3 copies/);
  const noGift = await f.create(mixedReferralInput(f.shared, { supporterRewards: [] }));
  await f.publish(noGift);
  assert.deepEqual(f.shared.promotionSupporterRewards((await f.view()).campaigns.find(x => x.id === noGift.id)), []);
  await assert.rejects(f.create(mixedReferralInput(f.shared, {
    legAssets: { referrer: 'eth', musician: 'eth', 'dbusk-top10': 'eth', 'dbusk-playback': 'usdc' },
  })), /breakdown/);
  await assert.rejects(f.create(mixedReferralInput(f.shared, { extraRewards: [{ asset: 'usdc', rewardUnits: '1' }] })), /split legs/);
});
const verifiedProject = ({ wallet, projectKey = 'first-project', mintTxHash = txHash, listingId = '1' }) => ({
  version: 'canopy-first-project-v1', wallet, projectKey,
  projectId: `decent-project:${wallet}:${projectKey}`, projectHash: id(`decent-project:${wallet}:${projectKey}`),
  mintTxHash, listingId, sourceRevision: 'a'.repeat(40),
});
test('First Project uses its signed Canopy domain, separate allocation and fixed twelve-by-five policy', async () => {
  const readFirstProject = Object.assign(async args => verifiedProject(args), { deployment: { chainId: 8453 } });
  const f = await fixture({ application: 'decentcanopy', readFirstProject });
  // Canopy re-reads features over unsigned GET before approving, so the public view must carry them too.
  const { features } = await f.service.publicState();
  assert.equal(features.firstProject, 'canopy-first-project-v1');
  assert.deepEqual(features.supporterContracts, { chainId: 8453 });
  const c = await f.create(firstProjectInput());
  assert.equal(c.application, 'decentcanopy');
  assert.equal(c.fund, 'decentcanopy-promotionals');
  assert.equal(c.rewardUnits, '5000000');
  await f.publish(c);
  const { publicCalendarData } = await import('../js/dbusk-calendar-core.mjs');
  assert.equal(publicCalendarData({}, await f.service.publicState()).campaigns.length, 0);
  await assert.rejects(f.create({ ...firstProjectInput(), maxAwards: 13 }), /twelve|12 rewards/);
  await assert.rejects(f.create({ ...firstProjectInput(), rewardUnits: '4999999' }), /12 rewards/);
  const unconfigured = await fixture({ application: 'decentcanopy' });
  const draft = await unconfigured.create(firstProjectInput());
  await assert.rejects(unconfigured.publish(draft), /unavailable/);
  const busking = await fixture();
  await assert.rejects(busking.create(firstProjectInput()), /restricted/);
  const body = await f.body({ action: 'join', campaignId: c.id, acceptTerms: true, termsVersion: 1 }, alice);
  await assert.rejects(f.service.execute({ ...body, application: undefined }, origin), /authorization/);
  const wrongDomain = await f.body({ action: 'status', campaignId: c.id, status: 'closed' }, owner, { application: undefined });
  await assert.rejects(f.service.execute(wrongDomain, origin), /different application/);
});
test('First Project rechecks public mint/listing evidence on claim, steward review and payment preparation', async () => {
  let available = true, verifications = 0;
  const f = await fixture({ application: 'decentcanopy', readFirstProject: async args => {
    verifications++;
    if (!available) throw new Error('Published project or active listing is unavailable');
    return verifiedProject(args);
  } });
  const c = await f.create(firstProjectInput());
  await f.publish(c); await f.join(c);
  const claim = await f.claim(c);
  assert.equal(verifications, 1);
  await assert.rejects(f.exec({ action: 'review', claimId: claim.id, decision: 'approved', reason: 'Reviewed' }), /Review the participant/);
  available = false;
  await assert.rejects(f.exec({ action: 'review', claimId: claim.id, decision: 'approved',
    reason: 'Reviewed', confirmParticipantReview: true }), /unavailable/);
  assert.equal((await f.view()).claims[0].status, 'submitted');
  available = true;
  await f.exec({ action: 'review', claimId: claim.id, decision: 'approved', reason: 'Reviewed', confirmParticipantReview: true });
  available = false;
  await assert.rejects(f.exec({ action: 'prepare-payment', claimId: claim.id }), /unavailable/);
  assert.equal((await f.view()).claims[0].status, 'approved');
  available = true;
  await f.exec({ action: 'prepare-payment', claimId: claim.id });
  assert.equal((await f.view()).claims[0].status, 'payment-pending');
  const wrongDomain = await f.body({ action: 'reconcile', claimId: claim.id, txHash }, owner, { application: undefined });
  await assert.rejects(f.service.execute(wrongDomain, origin), /different application/);
  const { validatePromotionCheckpoint, createPromotions } = await import('../discord-bot/promotions.js');
  assert.doesNotThrow(() => validatePromotionCheckpoint(f.stored()));
  const restored = createPromotions({ ...f.cfg, restore: async () => f.stored() });
  assert.equal((await restored.publicState()).claims[0].status, 'payment-pending');
  assert.equal(f.shared.promotionWorkReference(claim), `decentcanopy:first-project:v1:8453:${alice.address.toLowerCase()}`);
});
test('a Busking profile link does not assume Canopy membership, payee or signing authority', async () => {
  const m = migrationFixture(), source = alice.address.toLowerCase(), target = bob.address.toLowerCase();
  const f = await fixture({ application: 'decentcanopy', profileIdentity: m.profileIdentity, resolveBuskingPayee: () => target,
    readFirstProject: async args => verifiedProject(args) });
  const c = await f.create(firstProjectInput());
  await f.publish(c); await f.join(c); const claim = await f.claim(c);
  m.link(alice, bob);
  assert.equal((await f.view(bob)).participation.length, 0);
  await assert.rejects(f.claim(c, bob), /Register before/);
  await f.exec({ action: 'review', claimId: claim.id, decision: 'approved', reason: 'Reviewed', confirmParticipantReview: true });
  await assert.rejects(f.exec({ action: 'prepare-payment', claimId: claim.id, expectedRecipient: target }), /destination changed/);
  await f.exec({ action: 'prepare-payment', claimId: claim.id, expectedRecipient: source });
  const { items } = await f.service.migrationEvidence(source, target);
  assert.ok(items.some(i => i.key.includes(claim.id) && i.status === 'blocked' && i.evidence.includes(source)));
  assert.ok(items.every(i => !i.blocksLink));
});
test('a Canopy registration with no votes or claims does not hold a wallet migration', async () => {
  const m = migrationFixture(), source = alice.address.toLowerCase(), target = bob.address.toLowerCase();
  const f = await fixture({ application: 'decentcanopy', profileIdentity: m.profileIdentity, resolveBuskingPayee: () => target,
    readFirstProject: async args => verifiedProject(args) });
  const c = await f.create(firstProjectInput());
  await f.publish(c); await f.join(c);
  const external = async () => (await f.service.migrationEvidence(source, target)).items.find(i => i.key.endsWith(':external'));
  assert.equal((await external()).status, 'done');
  await f.claim(c);
  assert.equal((await external()).status, 'blocked');
});
test('First Project reserves exactly twelve rewards and cannot pay a wallet again in another Canopy campaign', async () => {
  const f = await fixture({ application: 'decentcanopy', readFirstProject: async args => verifiedProject(args) });
  f.setBalance(120000000n);
  const c = await f.create(firstProjectInput()); await f.publish(c);
  const wallets = Array.from({ length: 13 }, () => Wallet.createRandom());
  const claims = [];
  for (const who of wallets.slice(0, 12)) {
    await f.join(c, who);
    claims.push(await f.claim(c, who));
  }
  for (const claim of claims.slice(0, 12)) await f.exec({ action: 'review', claimId: claim.id,
    decision: 'approved', reason: 'Steward reviewed participant and published project', confirmParticipantReview: true });
  await assert.rejects(f.join(c, wallets[12]), /participant capacity|twelve registrations/i);
  const snapshot = await f.view();
  assert.equal(snapshot.campaigns[0].committedUnits, '60000000');
  assert.equal(snapshot.campaigns[0].remainingAwards, 0);
  const another = await f.create(firstProjectInput()); await f.publish(another);
  await f.join(another, wallets[0]);
  const repeat = await f.claim(another, wallets[0]);
  await assert.rejects(f.exec({ action: 'review', claimId: repeat.id, decision: 'approved',
    reason: 'Repeat wallet', confirmParticipantReview: true }), /already has another/);
});
test('shared Ommm custom campaigns reserve and settle rewards and gifts in their own token, never USDC', async () => {
  const ommmAddress = '0x' + '56'.repeat(20);
  const seenAssets = [];
  let balance = 10n ** 20n;
  const f = await fixture({ ommmAddress, readFunding: async (fund, asset) => {
    seenAssets.push({ fund, asset }); return balance;
  } });
  const rewardUnits = '100000000000000000';
  const giftUnits = '200000000000000000';
  const c = await f.create(input({ template: 'custom', fund: 'dbusk-promotionals-ommm', asset: 'ommm', rewardUnits, budgetUnits: rewardUnits,
    gifts: [{ trigger: 'participation', amountUnits: giftUnits, supporter: false }] }));
  assert.equal(c.ommm.address, ommmAddress);
  assert.equal(c.ommm.decimals, 18);
  balance = BigInt(rewardUnits) + BigInt(giftUnits) - 1n;
  await assert.rejects(f.publish(c), /Fund balance/);
  balance++;
  await f.publish(c); await f.join(c);
  const claim = await f.claim(c);
  await f.exec({ action: 'review', claimId: claim.id, decision: 'approved', reason: 'Original project delivery' });
  await f.exec({ action: 'award-gifts', campaignId: c.id });
  const award = (await f.view()).campaigns[0].giftAwards[0];
  assert.equal(award.wallet, alice.address.toLowerCase());
  assert.equal(award.amountUnits, giftUnits);
  await f.exec({ action: 'prepare-gift', campaignId: c.id, giftId: award.id, wallet: award.wallet });
  const events = new Interface(['event PayrollPaid(bytes32 indexed fundId,address indexed asset,address indexed recipient,uint256 amount,bytes32 workReference,bytes32 repositoryIdHash,bytes32 contributorIdHash,string metadataUri,bytes32 metadataHash)',
    'event Transfer(address indexed from,address indexed to,uint256 value)']);
  const payroll = events.encodeEventLog(events.getEvent('PayrollPaid'), [id(c.fund), ommmAddress, award.wallet,
    BigInt(giftUnits), id(f.shared.promotionWorkReference({ campaignId: c.id, wallet: award.wallet }, award.id)),
    id('TheJollyLaMa/DecentBusking'), id(award.wallet), '', ZeroHash]);
  const transfer = events.encodeEventLog(events.getEvent('Transfer'), [routerAddress, award.wallet, BigInt(giftUnits)]);
  f.setReceipt({ status: 1, blockNumber: 99, to: routerAddress,
    logs: [{ address: routerAddress, ...payroll }, { address: f.shared.PROMOTIONS_USDC, ...transfer }] });
  await assert.rejects(f.exec({ action: 'reconcile-gift', campaignId: c.id, giftId: award.id, wallet: award.wallet, txHash }), /Ommm transfer proofs/);
  f.setReceipt({ status: 1, blockNumber: 99, to: routerAddress,
    logs: [{ address: routerAddress, ...payroll }, { address: ommmAddress, ...transfer }] });
  const settled = await f.exec({ action: 'reconcile-gift', campaignId: c.id, giftId: award.id, wallet: award.wallet, txHash });
  assert.equal(settled.campaigns[0].giftAwards[0].status, 'paid');
  assert.equal(settled.features.ommm.address, ommmAddress);
  assert.ok(seenAssets.filter(row => row.fund === c.fund).every(row => row.asset === 'ommm'), 'Ommm budgets never query a USDC balance');
  assert.equal(settled.funds.find(fund => fund.slug === c.fund).asset, 'ommm');
  const { validatePromotionCheckpoint } = await import('../discord-bot/promotions.js');
  assert.doesNotThrow(() => validatePromotionCheckpoint(f.stored()));
});
test('Ommm rejects unknown or old assets, keeps exact eighteen-decimal units and does not enter ETH/USD matching', async () => {
  const f = await fixture();
  assert.throws(() => f.shared.campaignAsset({ asset: 'banana' }), /Unsupported/);
  assert.throws(() => f.shared.campaignAsset({ asset: 'ommm' }), /shared Ommm/);
  for (const address of ['0xD5062a20A9eC942322fb63407DC5B327cF9AA8b6',
    '0xFEEe3bEBa3e897f3db00D45CCF4Ed6927e0e301f', '0x8fff93A94eDe08c462C2e6D1A61FE64Fb2F3aDB1']) {
    assert.throws(() => f.shared.configuredOmmmAsset(address), /old DLang prototype/);
  }
  const asset = f.shared.configuredOmmmAsset('0x' + '56'.repeat(20));
  assert.equal(f.shared.promotionUnits('0.000000000000000001', asset), '1');
  assert.equal(f.shared.promotionMoney('1', asset), '0.000000000000000001 Ommm');
  assert.equal(f.shared.formatAssetUnits('1', asset), 'Ommm 0.000000000000000001');
  assert.equal(f.shared.parseAssetAmount('Ommm 0.1', asset), '100000000000000000');
  await assert.rejects(f.create(input({ template: 'custom', asset: 'ommm' })), /not configured/);
  const configured = await fixture({ ommmAddress: asset.address });
  await assert.rejects(configured.create(input({ template: 'album', asset: 'ommm' })), /custom promotional campaigns/);
  await assert.rejects(configured.create(input({ template: 'musician-referral', asset: 'ommm',
    rewardUnits: '25000000', budgetUnits: '150000000', maxAwards: 6 })), /currency must be USDC or ETH/);
});
test('pinner pilot persists only as a capped ETH draft with an unconfigured NFT and cannot be published', async () => {
  const f = await fixture();
  const draftQuote = { ethUsdMicros: '4000000000', quotedAt: new Date(epoch).toISOString() };
  const amounts = f.shared.pinnerPromotionAmounts(draftQuote.ethUsdMicros);
  assert.equal(amounts.rewardUnits, '1250000000000000');
  assert.equal(amounts.budgetUnits, '6250000000000000');
  const campaign = await f.create(input({ template: 'pinner', asset: 'eth', maxAwards: 5, draftQuote, ...amounts }));
  assert.equal(campaign.status, 'draft');
  assert.equal(campaign.asset, 'eth');
  assert.equal(campaign.pinnerPilot.qualifyingDays, 30);
  assert.equal(campaign.pinnerPilot.nftReward, null);
  const { validatePromotionCheckpoint } = await import('../discord-bot/promotions.js');
  assert.doesNotThrow(() => validatePromotionCheckpoint(f.stored()));
  await assert.rejects(f.publish(campaign), /draft-only/);
  const publicState = await f.service.publicState();
  assert.equal(publicState.campaigns[0].status, 'draft', 'draft records remain public under the existing IPFS policy');
  const { publicCalendarData } = await import('../js/dbusk-calendar-core.mjs');
  assert.equal(publicCalendarData({}, publicState).campaigns.length, 0, 'drafts are not advertised on the public calendar');
  const invalid = structuredClone(f.stored());
  invalid.campaigns[0].status = 'published';
  assert.throws(() => validatePromotionCheckpoint(invalid), /Invalid promotions checkpoint/);
  await assert.rejects(f.create(input({ template: 'pinner', asset: 'eth', maxAwards: 6, draftQuote, ...amounts })), /five.*25/);
});

test('custom campaign drafts reuse the promotion checkpoint and are publicly browsable without approving rewards or copying settlement state', async () => {
  const f = await fixture();
  const custom = await f.create(input({ template: 'custom', title: 'Community workshop', criteria: 'Workshop evidence reviewed by steward' }));
  assert.equal(custom.status, 'draft');
  const publicState = await f.service.publicState();
  assert.equal(publicState.campaigns.find(c => c.id === custom.id).template, 'custom');
  const { validatePromotionCheckpoint, createPromotions } = await import('../discord-bot/promotions.js');
  assert.doesNotThrow(() => validatePromotionCheckpoint(f.stored()));
  const restored = createPromotions({ ...f.cfg, restore: async () => f.stored() });
  assert.equal((await restored.publicState()).campaigns.find(c => c.id === custom.id).criteria, custom.criteria);
  const duplicate = await f.create(input({ template: 'custom', title: custom.title, criteria: custom.criteria }));
  assert.notEqual(duplicate.id, custom.id);
  assert.equal(duplicate.status, 'draft');
  assert.equal(duplicate.paidUnits, '0');
  await assert.rejects(f.exec({ action: 'save', campaign: input({ template: 'custom' }) }, alice), /owner|admin/i);
});

test('calendar campaign projection exposes only lightweight dates, status, link and announcement state', async () => {
  const f = await fixture({ siteUrl: origin });
  const campaign = await f.create(input({ template: 'custom', title: 'Calendar campaign' }));
  const { createPromotions } = await import('../discord-bot/promotions.js');
  const restarted = createPromotions({ ...f.cfg, restore: async () => f.stored() });
  const event = (await restarted.calendarEvents()).find(item => item.id === campaign.id);
  assert.deepEqual(event, {
    id: campaign.id, title: campaign.title, status: 'draft',
    startUtc: campaign.startsAt, endUtc: campaign.endsAt, announcementStatus: '',
    campaignLink: `${origin}/?promotion=${campaign.id}`,
  });
});
test('pinning campaigns publish funded fixed bonuses with editable timeboxes, no implicit NFT and immutable terms', async () => {
  const f = await fixture({ siteUrl: 'https://site.example/DecentBusking/', readPinnerProgress: () => ({ status: 'not-enrolled', days: [], completedDays: 0 }) });
  const campaignInput = input({ template: 'pinner', qualificationVersion: f.shared.PINNER_CAMPAIGN_VERSION,
    asset: 'eth', maxAwards: 5, qualifyingDays: 3, supporterRewards: [], fund: 'dbusk-promotionals',
    rewardUsdCents: 500, draftQuote: { ethUsdMicros: '4000000000', quotedAt: new Date(epoch).toISOString() },
    ...f.shared.pinnerEthAmounts('2000000000000000', 5) });
  const c = await f.create(campaignInput);
  assert.equal(c.fund, f.shared.PINNER_CAMPAIGN_FUND, 'pinner bonuses always draw from their own allocation');
  assert.equal(c.rewardUnits, '2000000000000000');
  assert.equal(c.budgetUnits, '10000000000000000');
  assert.equal(c.draftQuote, undefined);
  assert.equal(c.rewardUsdCents, undefined);
  assert.match(c.terms, /0\.002 ETH per approved participant\. The ETH amount is fixed/);
  assert.match(c.terms, /from dbusk-pinner-campaigns/);
  await assert.rejects(f.create({ ...campaignInput, budgetUnits: '20000000000000000' }), /Invalid fixed bonus/);
  const huge = f.shared.pinnerEthAmounts('100000000000000000000', 1);
  await assert.rejects(f.create({ ...campaignInput, maxAwards: 1, rewardUnits: `${huge.rewardUnits}1`, budgetUnits: `${huge.budgetUnits}1` }), /at most 100 ETH/);
  await assert.rejects(f.create(input({ fund: f.shared.PINNER_CAMPAIGN_FUND })), /dedicated/);
  assert.match(c.terms, /3 qualifying full New York calendar days/);
  assert.match(c.terms, /No NFT gift is promised/);
  assert.match(c.terms, /separately from ordinary weekly USDC/);
  f.setBalance(BigInt(c.budgetUnits) - 1n);
  await assert.rejects(f.publish(c), /Fund balance/);
  f.setBalance(BigInt(c.budgetUnits));
  await f.publish(c);
  const { publicCalendarData } = await import('../js/dbusk-calendar-core.mjs');
  const publicState = await f.service.publicState();
  assert.equal(publicCalendarData({}, publicState).campaigns[0].portal.id, c.id);
  assert.equal((await f.service.calendarEvents()).find(item => item.id === c.id).campaignLink, 'https://site.example/DecentBusking/?pinning=network',
    'announcements send the public to the pinning map, not the claim page');
  assert.deepEqual(f.shared.supporterRewardQueue(publicState.campaigns), []);
  await assert.rejects(f.exec({ action: 'save', campaignId: c.id, campaign: campaignInput }), /immutable/);
  const later = await f.create(campaignInput);
  f.setTime(epoch + 3600000);
  f.setBalance(BigInt(c.budgetUnits) * 2n);
  await f.publish(later);
  assert.equal((await f.view()).campaigns.find(x => x.id === later.id).status, 'published', 'fixed ETH bonuses need no quote refresh');
  f.setTime(epoch);
  await assert.rejects(f.create({ ...campaignInput, qualifyingDays: 30 }), /fit inside/);
  const unconfigured = await fixture();
  const missing = await unconfigured.create(campaignInput);
  await assert.rejects(unconfigured.publish(missing), /qualification is not configured/);
  const { validatePromotionCheckpoint } = await import('../discord-bot/promotions.js');
  const invalid = structuredClone(f.stored());
  invalid.campaigns[0].rewardUnits = '1';
  assert.throws(() => validatePromotionCheckpoint(invalid), /Invalid promotions checkpoint/);
});

test('pinning campaigns can promise a fixed USDC bonus from the same pinner fund without changing ETH terms', async () => {
  const f = await fixture({ readPinnerProgress: () => ({ status: 'not-enrolled', days: [], completedDays: 0 }) });
  assert.deepEqual((await f.view()).features.pinnerCampaignAssets, ['eth', 'usdc']);
  const usdc = input({ template: 'pinner', qualificationVersion: f.shared.PINNER_CAMPAIGN_VERSION,
    asset: 'usdc', maxAwards: 4, qualifyingDays: 3, supporterRewards: [],
    ...f.shared.pinnerCampaignAmounts('5000000', 4, 'usdc') });
  const c = await f.create(usdc);
  assert.equal(c.asset, 'usdc');
  assert.equal(c.fund, f.shared.PINNER_CAMPAIGN_FUND);
  assert.equal(c.budgetUnits, '20000000');
  assert.match(c.terms, /5\.00 USDC per approved participant\. The USDC amount is fixed\./);
  assert.doesNotMatch(c.terms, /live estimate/);
  await assert.rejects(f.create({ ...usdc, asset: 'dai' }), /ETH or USDC/);
  await assert.rejects(f.create({ ...usdc, budgetUnits: '20000001' }), /Invalid fixed bonus/);
  f.setBalance(20000000n);
  await f.publish(c);
  assert.equal((await f.view()).campaigns.find(x => x.id === c.id).status, 'published');
  const eth = { ...usdc, asset: 'eth', ...f.shared.pinnerEthAmounts('2000000000000000', 4) };
  assert.match((await f.create(eth)).terms, /0\.002 ETH per approved participant\. The ETH amount is fixed; any USD value shown is a live estimate/);
  const { validatePromotionCheckpoint } = await import('../discord-bot/promotions.js');
  assert.doesNotThrow(() => validatePromotionCheckpoint(structuredClone(f.stored())));
});

test('pinning requirements default to about 90% of the full New York days in the timebox', async () => {
  const shared = await import('../js/promotions.mjs');
  assert.equal(shared.pinnerCampaignFullDays('2026-11-28T17:00:00.000Z', '2026-12-05T17:00:00.000Z'), 6);
  assert.equal(shared.pinnerDefaultQualifyingDays('2026-11-28T17:00:00.000Z', '2026-12-05T17:00:00.000Z'), 6);
  assert.equal(shared.pinnerDefaultQualifyingDays('2026-12-01T05:00:00.000Z', '2026-12-31T05:00:00.000Z'), 27);
  assert.equal(shared.pinnerDefaultQualifyingDays('2026-12-01T05:00:00.000Z', '2026-12-11T05:00:00.000Z'), 9);
  assert.equal(shared.pinnerDefaultQualifyingDays('2026-12-01T05:00:00.000Z', '2026-12-01T12:00:00.000Z'), 1);
});

test('pinning campaign windows count only full days after joining and give the latest join-by time', async () => {
  const shared = await import('../js/promotions.mjs');
  // Live pilot: Nov 28 12:00 NY – Dec 6 12:00 NY has 7 full days (Nov 29 – Dec 5).
  const start = '2026-11-28T17:00:00.000Z', end = '2026-12-06T17:00:00.000Z';
  assert.deepEqual(shared.pinnerCampaignWindow(start, end, 7), { fullDays: 7, countableDays: 7, qualifyingDays: 7,
    firstDayAt: '2026-11-29T05:00:00.000Z', joinBy: '2026-11-29T05:00:00.000Z', reachable: true });
  const late = shared.pinnerCampaignWindow(start, end, 7, '2026-11-30T13:24:00.000Z');
  assert.deepEqual([late.countableDays, late.reachable, late.firstDayAt], [5, false, '2026-12-01T05:00:00.000Z']);
  assert.equal(shared.pinnerCampaignWindow(start, end, 5).joinBy, '2026-12-01T05:00:00.000Z');
  assert.equal(shared.pinnerCampaignWindow(start, end, 8).joinBy, null);
  assert.equal(shared.pinnerCampaignWindow(start, end, 5, '2026-12-01T05:00:00.000Z').reachable, true, 'joining at midnight counts that day');
  assert.equal(shared.pinnerPanelLink('https://site.example/DecentBusking/?promotion=x#top'), 'https://site.example/DecentBusking/?pinning=network');
  assert.equal(shared.pinnerPanelLink('https://site.example/', 'mine'), 'https://site.example/?pinning=mine');
  assert.equal(shared.pinnerPanelLink('https://site.example/', 'bogus'), 'https://site.example/?pinning=network');
});

test('pinning bonuses use first-finisher order, deduplicate identities, expose profile stats and permit separate repeat campaigns', async () => {
  const { newYorkDayPeriod } = await import('../js/payroll-week.mjs');
  const wallets = [alice, bob, carol, dave, Wallet.createRandom(), Wallet.createRandom()];
  const progress = new Map();
  let unavailable = false;
  const f = await fixture({ readPinnerProgress: request => {
    if (unavailable) throw new Error('Node evidence unavailable');
    const row = progress.get(request.wallet);
    return row ? { ...row, participantKey: id(`${request.campaignId}:${row.identity}`) } :
      { status: 'not-enrolled', completedDays: 0, days: [], completedAt: null };
  } });
  const c = await f.create(input({ template: 'pinner', qualificationVersion: f.shared.PINNER_CAMPAIGN_VERSION,
    asset: 'eth', maxAwards: 5, qualifyingDays: 1, supporterRewards: [],
    ...f.shared.pinnerEthAmounts('1250000000000000', 5) }));
  f.setBalance(1000000000000000000n);
  await f.publish(c);
  for (const who of wallets) await f.join(c, who);
  await assert.rejects(f.claim(c), /Finish the required/);
  for (const [index, who] of wallets.entries()) {
    const day = { ...newYorkDayPeriod(new Date(Date.UTC(2026, 9, 31 + index)).toISOString().slice(0, 10)),
      successfulChecks: 18, failedChecks: 2, qualified: true };
    progress.set(who.address.toLowerCase(), { status: 'active', identity: who.address.toLowerCase(),
      completedDays: 1, completedAt: day.endAt, days: [day] });
  }
  f.setTime(Date.parse('2026-11-06T05:00:00Z'));
  const rankedWallets = wallets;
  const winner = rankedWallets[0], last = rankedWallets.at(-1);
  const profiles = (await f.service.publicState()).participantProfiles;
  assert.equal(profiles.find(p => p.wallet === winner.address.toLowerCase()).rank, 1);
  assert.equal(profiles.find(p => p.wallet === last.address.toLowerCase()).eligible, false);
  await assert.rejects(f.claim(c, last), /first campaign bonus slots/);
  const claim = await f.claim(c, winner);
  const approved = await f.exec({ action: 'review', claimId: claim.id, decision: 'approved', reason: 'Verified daily probe journal' });
  assert.equal(approved.claims[0].fund, 'dbusk-pinner-campaigns');
  assert.equal((await f.view(winner)).participantStats.find(p => p.campaignId === c.id).approvedUnits, claim.amountUnits);
  assert.deepEqual(f.shared.supporterRewardQueue(approved.campaigns), []);
  unavailable = true;
  assert.equal((await f.service.publicState()).participantProfiles[0].nodeStatus, 'unavailable');
  await assert.rejects(f.claim(c, rankedWallets[1]), /Node evidence unavailable/);
  unavailable = false;
  // Another wallet for one Discord identity cannot win a second slot.
  progress.get(rankedWallets[1].address.toLowerCase()).identity = winner.address.toLowerCase();
  assert.equal((await f.service.publicState()).participantProfiles.find(p =>
    p.wallet === rankedWallets[1].address.toLowerCase()).eligible, false);
  const { validatePromotionCheckpoint, createPromotions } = await import('../discord-bot/promotions.js');
  assert.doesNotThrow(() => validatePromotionCheckpoint(f.stored()));
  const restored = createPromotions({ ...f.cfg, restore: async () => f.stored() });
  assert.equal((await restored.publicState()).participantProfiles.find(p => p.wallet === winner.address.toLowerCase()).approvedUnits, claim.amountUnits);
  // A second campaign is a new offer, not another draw from weekly pinning USDC.
  const next = await f.create({ ...c, id: undefined, title: 'Second pinning campaign',
    startsAt: '2026-11-06T05:00:00Z', endsAt: '2026-11-09T05:00:00Z', claimDeadline: '2026-11-16T05:00:00Z' });
  await f.publish(next); await f.join(next, winner);
  const day = { ...newYorkDayPeriod('2026-11-07'), successfulChecks: 20, failedChecks: 0, qualified: true };
  progress.set(winner.address.toLowerCase(), { status: 'active', identity: winner.address.toLowerCase(),
    completedDays: 1, completedAt: day.endAt, days: [day] });
  f.setTime(Date.parse(day.endAt));
  const second = await f.claim(next, winner);
  await f.exec({ action: 'review', claimId: second.id, decision: 'approved', reason: 'Separate campaign qualification' });
  assert.doesNotThrow(() => validatePromotionCheckpoint(f.stored()));
});

test('optional pinning NFTs require sufficient inventory and enter the existing protected delivery queue only after approval', async () => {
  const { newYorkDayPeriod } = await import('../js/payroll-week.mjs');
  let stock = 4n;
  const day = { ...newYorkDayPeriod('2026-10-31'), successfulChecks: 20, failedChecks: 0, qualified: true };
  const f = await fixture({ readSupporterInventory: async () => ({ erc1155: true, balanceUnits: stock }),
    readPinnerProgress: ({ wallet }) => ({ status: 'active', participantKey: id(wallet),
      completedDays: 1, completedAt: day.endAt, days: [day] }) });
  const c = await f.create(input({ template: 'pinner', qualificationVersion: f.shared.PINNER_CAMPAIGN_VERSION,
    asset: 'eth', maxAwards: 5, qualifyingDays: 1,
    supporterRewards: [f.shared.SUPPORTER_REWARD], ...f.shared.pinnerEthAmounts('1250000000000000', 5) }));
  f.setBalance(BigInt(c.budgetUnits));
  await assert.rejects(f.publish(c), /inventory cannot cover 5/);
  stock = 5n;
  await f.publish(c); await f.join(c);
  f.setTime(Date.parse(day.endAt));
  const claim = await f.claim(c);
  assert.deepEqual(f.shared.supporterRewardQueue((await f.view()).campaigns), []);
  const approved = await f.exec({ action: 'review', claimId: claim.id, decision: 'approved', reason: 'Verified node campaign' });
  assert.equal(f.shared.supporterRewardQueue(approved.campaigns)[0].token.tokenId, '75');
  await f.exec({ action: 'prepare-supporter', campaignId: c.id, wallet: alice.address,
    tokenKey: f.shared.supporterRewardKey() });
  await assert.rejects(f.exec({ action: 'review', claimId: claim.id, decision: 'rejected', reason: 'Cannot reverse pending NFT' }), /NFT transfer/);
});
test('pinning campaigns can add fixed USDC and Ommm extras with per-asset funding and their own payout ledger', async () => {
  const { newYorkDayPeriod } = await import('../js/payroll-week.mjs');
  const { OMMM_V1_BASE } = await import('../js/promotions.mjs');
  const balances = { eth: 0n, usdc: 0n, ommm: 0n };
  const day = { ...newYorkDayPeriod('2026-10-31'), successfulChecks: 20, failedChecks: 0, qualified: true };
  const f = await fixture({ ommmAddress: OMMM_V1_BASE,
    readFunding: async (_, asset) => balances[asset],
    readPinnerProgress: ({ wallet }) => ({ status: 'active', participantKey: id(wallet), completedDays: 1, completedAt: day.endAt, days: [day] }) });
  assert.deepEqual((await f.view()).features.pinnerExtraRewards, ['eth', 'usdc', 'ommm']);
  const base = input({ template: 'pinner', qualificationVersion: f.shared.PINNER_CAMPAIGN_VERSION, asset: 'eth', maxAwards: 2,
    qualifyingDays: 1, supporterRewards: [], ...f.shared.pinnerEthAmounts('1000000000000000', 2) });
  const ommm = '500000000000000000000';
  const extraRewards = [{ asset: 'usdc', rewardUnits: '3000000' }, { asset: 'ommm', rewardUnits: ommm }];
  await assert.rejects(f.create({ ...base, extraRewards: [{ asset: 'eth', rewardUnits: '1' }] }), /once/);
  const c = await f.create({ ...base, extraRewards });
  assert.deepEqual(c.extraRewards.map(x => x.budgetUnits), ['6000000', '1000000000000000000000']);
  assert.match(c.terms, /Plus 3\.00 USDC and 500 Ommm per approved participant; these amounts are also fixed\./);
  assert.doesNotMatch((await f.create(base)).terms, /Plus/, 'terms without extras stay unchanged');
  Object.assign(balances, { eth: 2000000000000000n, usdc: 6000000n, ommm: 999n });
  await assert.rejects(f.publish(c), /Ommm fund balance/);
  balances.ommm = 1000000000000000000000n;
  await f.publish(c); await f.join(c);
  f.setTime(Date.parse(day.endAt));
  const claim = await f.claim(c);
  const approved = await f.exec({ action: 'review', claimId: claim.id, decision: 'approved', reason: 'Verified node campaign' });
  const awards = approved.campaigns.find(x => x.id === c.id).bonusAwards;
  assert.deepEqual(awards.map(a => [a.id, a.asset, a.amountUnits, a.status]),
    [[`usdc-${claim.id}`, 'usdc', '3000000', 'approved'], [`ommm-${claim.id}`, 'ommm', ommm, 'approved']]);
  const stats = (await f.view(alice)).participantStats.find(p => p.campaignId === c.id);
  assert.deepEqual(stats.extraRewards.map(x => [x.asset, x.status]), [['usdc', 'approved'], ['ommm', 'approved']]);
  const { validatePromotionCheckpoint } = await import('../discord-bot/promotions.js');
  assert.doesNotThrow(() => validatePromotionCheckpoint(f.stored()));
  const tampered = structuredClone(f.stored());
  tampered.campaigns.find(x => x.id === c.id).bonusAwards[1].amountUnits = '1';
  assert.throws(() => validatePromotionCheckpoint(tampered), /Invalid promotions checkpoint/);
  balances.ommm = 1n;
  await assert.rejects(f.exec({ action: 'prepare-gift', campaignId: c.id, giftId: `ommm-${claim.id}`, wallet: alice.address }), /cover/);
  balances.ommm = 1000000000000000000000n;
  await f.exec({ action: 'prepare-gift', campaignId: c.id, giftId: `ommm-${claim.id}`, wallet: alice.address });
  await assert.rejects(f.exec({ action: 'review', claimId: claim.id, decision: 'rejected', reason: 'Too late' }), /extra bonus payment/);
});
const escrowInfo = async () => ({ depositor: owner.address, tokenKind: 1, claimDeadline: Date.parse('2027-01-01T00:00:00Z') / 1000 });
test('First Project reserves ETH/Ommm extras and queues its configured Supporter basket only after review', async () => {
  const { OMMM_V1_BASE } = await import('../js/promotions.mjs');
  let stock = 12n;
  const fundedAssets = [];
  const balances = { usdc: 60000000n, eth: 12000000000000000n, ommm: 60000000000000000000n };
  const f = await fixture({ application: 'decentcanopy', ommmAddress: OMMM_V1_BASE,
    readFirstProject: async args => verifiedProject(args),
    readEscrowHeld: async () => stock, readEscrowInfo: escrowInfo,
    readSupporterInventory: async () => ({ erc1155: true, balanceUnits: 0n }),
    readFunding: async (_, asset) => { fundedAssets.push(asset); return balances[asset]; } });
  const c = await f.create({ ...firstProjectInput(),
    extraRewards: [{ asset: 'eth', rewardUnits: '1000000000000000' },
      { asset: 'ommm', rewardUnits: '5000000000000000000' }],
    supporterRewards: [f.shared.SUPPORTER_REWARD] });
  assert.throws(() => f.shared.campaignExtraRewards({ asset: 'usdc', maxAwards: 12,
    extraRewards: [{ asset: 'usdc', rewardUnits: '1' }] }), /once/);
  assert.deepEqual(c.extraRewards.map(x => [x.asset, x.budgetUnits]),
    [['eth', '12000000000000000'], ['ommm', '60000000000000000000']]);
  balances.ommm--;
  fundedAssets.length = 0;
  let publishError;
  try { await f.publish(c); } catch (error) { publishError = error; }
  assert.match(publishError?.message || '', /Ommm fund balance/);
  assert.ok(fundedAssets.includes('ommm'), JSON.stringify(fundedAssets));
  balances.ommm++;
  stock = 11n;
  await assert.rejects(f.publish(c), /Escrow 12 copies/);
  stock = 12n;
  await f.publish(c); await f.join(c);
  const claim = await f.claim(c);
  const approved = await f.exec({ action: 'review', claimId: claim.id, decision: 'approved',
    reason: 'Reviewed the participant and published project', confirmParticipantReview: true });
  const saved = approved.campaigns.find(item => item.id === c.id);
  assert.deepEqual(saved.bonusAwards.map(a => [a.kind, a.asset, a.amountUnits, a.status]),
    [['campaign-bonus', 'eth', '1000000000000000', 'approved'],
      ['campaign-bonus', 'ommm', '5000000000000000000', 'approved']]);
  assert.deepEqual(f.shared.supporterRewardQueue(approved.campaigns).map(x => [x.wallet, x.status]),
    [[alice.address.toLowerCase(), 'owed']]);
  await f.exec({ action: 'prepare-supporter', campaignId: c.id, wallet: alice.address });
  await assert.rejects(f.exec({ action: 'review', claimId: claim.id, decision: 'rejected', reason: 'Too late' }), /Supporter transfer/);
  await f.exec({ action: 'release-supporter-preparation', campaignId: c.id, wallet: alice.address,
    confirmNoBroadcast: true, reason: 'Wallet history shows no transfer' });
  await f.exec({ action: 'prepare-gift', campaignId: c.id, giftId: `ommm-${claim.id}`, wallet: alice.address });
  await assert.rejects(f.exec({ action: 'review', claimId: claim.id, decision: 'rejected', reason: 'Too late' }), /extra bonus payment/);
  const { validatePromotionCheckpoint } = await import('../discord-bot/promotions.js');
  assert.doesNotThrow(() => validatePromotionCheckpoint(f.stored()));
  const tampered = structuredClone(f.stored());
  tampered.campaigns.find(item => item.id === c.id).extraRewards[0].budgetUnits = '1';
  assert.throws(() => validatePromotionCheckpoint(tampered), /Invalid promotions checkpoint/);
});
test('Referral campaigns can fund and approve ETH, USDC, Ommm and a Supporter basket', async () => {
  const { OMMM_V1_BASE } = await import('../js/promotions.mjs');
  const balances = { usdc: 6000000n, eth: 2000000000000000n, ommm: 2000000000000000000n };
  const f = await fixture({ ommmAddress: OMMM_V1_BASE,
    readSupporterInventory: async () => ({ erc1155: true, balanceUnits: 2n }),
    readFunding: async (_, asset) => balances[asset] });
  const c = await f.create(input({ template: 'referral', asset: 'eth',
    rewardUnits: '1000000000000000', budgetUnits: '2000000000000000', maxAwards: 2,
    extraRewards: [{ asset: 'usdc', rewardUnits: '3000000' }, { asset: 'ommm', rewardUnits: '1000000000000000000' }],
    supporterRewards: [f.shared.SUPPORTER_REWARD] }));
  assert.deepEqual((await f.view()).features.campaignExtraRewards, ['eth', 'usdc', 'ommm']);
  assert.deepEqual(c.extraRewards.map(x => [x.asset, x.budgetUnits]),
    [['usdc', '6000000'], ['ommm', '2000000000000000000']]);
  await f.publish(c); await f.join(c, alice);
  for (const [person, voterId] of [[bob, 'browser_ref_bob_0000'], [carol, 'browser_ref_carol_00']]) {
    await f.join(c, person, alice.address);
    await f.exec({ action: 'vote', campaignId: c.id, playId: `song-${voterId}`, voterId, vote: 1 }, person);
  }
  const claim = await f.claim(c, alice);
  const approved = await f.exec({ action: 'review', claimId: claim.id, decision: 'approved', reason: 'Reviewed referral evidence' });
  const saved = approved.campaigns.find(item => item.id === c.id);
  assert.equal(saved.asset, 'eth');
  assert.deepEqual(saved.bonusAwards.map(a => [a.asset, a.amountUnits, a.status]),
    [['usdc', '3000000', 'approved'], ['ommm', '1000000000000000000', 'approved']]);
  assert.deepEqual(f.shared.supporterRewardQueue(approved.campaigns).map(x => x.wallet), [alice.address.toLowerCase()]);
  assert.doesNotThrow(() => f.shared.campaignExtraRewards(saved));
});
test('Musician referrals can opt into extra assets and preserve their versioned Supporter settlement', async () => {
  const { OMMM_V1_BASE } = await import('../js/promotions.mjs');
  const balances = { usdc: 150000000n, eth: 6000000000000000n, ommm: 0n };
  const f = await fixture({ ommmAddress: OMMM_V1_BASE,
    readSupporterInventory: async () => ({ erc1155: true, balanceUnits: 6n }),
    readFunding: async (_, asset) => balances[asset] });
  const c = await f.create(input({ template: 'musician-referral', asset: 'usdc',
    rewardUnits: '25000000', budgetUnits: '150000000', maxAwards: 6,
    extraRewards: [{ asset: 'eth', rewardUnits: '1000000000000000' }],
    supporterRewards: [f.shared.SUPPORTER_REWARD] }));
  assert.equal(c.settlementVersion, f.shared.REFERRAL_SETTLEMENT_VERSION);
  assert.deepEqual(c.extraRewards.map(x => [x.asset, x.budgetUnits]), [['eth', '6000000000000000']]);
  await f.publish(c);
  const { validatePromotionCheckpoint } = await import('../discord-bot/promotions.js');
  assert.doesNotThrow(() => validatePromotionCheckpoint(f.stored()));
});
async function matchFixture({ slots = 1, gifts = [], rewards, stock = 11n } = {}) {
  const musician = Wallet.createRandom();
  const f = await fixture({ readPlaylist: () => [{ trackId: 'match-track', title: 'Trial song', mintStatus: 'minted', tokenId: '7',
    mintRecipient: musician.address }], readSupporterInventory: async () => ({ erc1155: true, balanceUnits: stock }) });
  const share = '200000000000000';
  const campaignInput = input({ template: 'musician-referral', asset: 'eth', rewardUnits: '800000000000000',
    budgetUnits: (800000000000000n * BigInt(slots)).toString(), maxAwards: slots, requiredVotes: 10,
    legAmounts: { referrer: share, musician: share, 'dbusk-top10': share, 'dbusk-playback': share },
    curatedReferrers: [alice.address], gifts, settlementVersion: f.shared.REFERRAL_SETTLEMENT_VERSION,
    supporterRewards: rewards || [f.shared.SUPPORTER_REWARD],
    fundMatchQuote: { ethUsdMicros: '4000000000', quotedAt: new Date(epoch).toISOString() } });
  f.setBalance(950000000000000n * BigInt(slots));
  const campaign = (await f.exec({ action: 'run', campaign: campaignInput })).campaigns[0];
  const qualify = async () => {
    await f.join(campaign, alice);
    await f.exec({ action: 'join', campaignId: campaign.id, referrer: alice.address, trackId: 'match-track',
      acceptTerms: true, termsVersion: campaign.version }, musician);
    for (let i = 0; i < 10; i++) await f.exec({ action: 'vote', campaignId: campaign.id, playId: `match-song-${i}`,
      voterId: `match-browser-${i}-0000000000`, subjectWallet: musician.address, vote: 1 }, musician);
    const claim = (await f.exec({ action: 'claim', campaignId: campaign.id, musicianWallet: musician.address,
      evidence: 'Minted track and ten votes' }, alice)).claims[0];
    return (await f.exec({ action: 'review', claimId: claim.id, decision: 'approved', reason: 'Verified newcomer' })).claims[0];
  };
  const iface = new Interface([
    'event PayrollPaid(bytes32 indexed fundId,address indexed asset,address indexed recipient,uint256 amount,bytes32 workReference,bytes32 repositoryIdHash,bytes32 contributorIdHash,string metadataUri,bytes32 metadataHash)',
    'event FundFunded(bytes32 indexed fundId,address indexed asset,address indexed funder,uint256 amount)',
    'event Transfer(address indexed from,address indexed to,uint256 value)',
  ]);
  const payoutReceipt = (claim, legId, recipient, extra = {}) => {
    const event = iface.encodeEventLog('PayrollPaid', [id(f.shared.REFERRALS_FUND), f.shared.CAMPAIGN_ASSETS.eth.address,
      recipient, BigInt(share), id(f.shared.promotionWorkReference(claim, legId)), id('repo'), id('recipient'), '', ZeroHash]);
    return { status: 1, to: routerAddress, blockNumber: 99, logs: [{ ...event, address: routerAddress }], ...extra };
  };
  const depositReceipt = (fund, extra = {}) => {
    const funded = iface.encodeEventLog('FundFunded', [id(fund), f.shared.PROMOTIONS_USDC, owner.address, 800000n]);
    const transfer = iface.encodeEventLog('Transfer', [owner.address, routerAddress, 800000n]);
    return { status: 1, to: routerAddress, blockNumber: 99, logs: [
      { ...funded, address: routerAddress }, { ...transfer, address: f.shared.PROMOTIONS_USDC }], ...extra };
  };
  return { ...f, campaign, campaignInput, musician, qualify, iface, payoutReceipt, depositReceipt };
}

test('four-way 0.0008 ETH trial debits the referral fund and settles only after both exact receipts', async () => {
  const f = await matchFixture();
  const queue = async () => f.shared.referralFundMatchQueue((await f.view()).campaigns, (await f.view()).claims, epoch);
  assert.deepEqual(await queue(), []);
  const claim = await f.qualify();
  const target = legId => ({ claimId: claim.id, legId });
  assert.deepEqual((await queue()).map(item => [item.fund, item.amountUnits, item.usdcUnits]), [
    ['dbusk-top10', '200000000000000', '800000'], ['dbusk-playback', '200000000000000', '800000']]);
  await assert.rejects(f.exec({ action: 'prepare-fund-match-deposit', ...target('dbusk-top10') }), /source payout/);
  await assert.rejects(f.exec({ action: 'reconcile-funding-leg', ...target('dbusk-top10'), txHash }), /two-stage/);
  let balance = 950000000000000n;
  f.setTime(Date.parse(f.campaign.endsAt) + 1000);
  for (const [i, legId, recipient] of [[1, 'referrer', alice.address], [2, 'musician', f.musician.address]]) {
    await f.exec({ action: 'prepare-payment', ...target(legId) });
    f.setReceipt(f.payoutReceipt(claim, legId, recipient));
    await f.exec({ action: 'reconcile', ...target(legId), txHash: `0x${String(i).repeat(64)}` });
    balance -= 200000000000000n; f.setBalance(balance);
  }
  assert.deepEqual((await f.view()).campaigns[0].supporterToken.eligibleWallets, [alice.address.toLowerCase()],
    'post-campaign fund matching must not prevent the earned Supporter basket');
  f.setTime(Date.parse(f.campaign.endsAt) + 1000);
  await f.exec({ action: 'prepare-fund-match-source', ...target('dbusk-top10') });
  await assert.rejects(f.exec({ action: 'prepare-fund-match-source', ...target('dbusk-top10') }), /unresolved/);
  for (const wrong of [
    f.payoutReceipt(claim, 'dbusk-top10', alice.address),
    f.payoutReceipt(claim, 'dbusk-playback', owner.address),
    f.payoutReceipt(claim, 'dbusk-top10', owner.address, { to: alice.address }),
  ]) {
    f.setReceipt(wrong);
    await assert.rejects(f.exec({ action: 'reconcile-fund-match-source', ...target('dbusk-top10'), txHash }), /proofs|target/);
  }
  f.setReceipt(f.payoutReceipt(claim, 'dbusk-top10', owner.address, { blockNumber: 100 }));
  await f.exec({ action: 'reconcile-fund-match-source', ...target('dbusk-top10'), txHash });
  await assert.rejects(f.exec({ action: 'release-fund-match-preparation', ...target('dbusk-top10'),
    phase: 'source', confirmNoBroadcast: true, reason: 'Not authorized with a recorded hash' }), /unbroadcast/);
  f.setReceipt(f.payoutReceipt(claim, 'dbusk-top10', owner.address));
  let state = await f.exec({ action: 'reconcile-fund-match-source', ...target('dbusk-top10'), txHash });
  balance -= 200000000000000n; f.setBalance(balance);
  assert.equal(state.campaigns[0].paidUnits, '600000000000000');
  assert.equal(state.claims[0].legs[2].status, 'funding-needed');
  const { referralFundAvailability } = await import('../js/referral-campaign-editor.mjs');
  assert.equal(referralFundAvailability({ balanceUnits: balance, campaigns: state.campaigns, asset: 'eth', budgetUnits: 0n }).available, 150000000000000n);
  await assert.rejects(f.exec({ action: 'review', claimId: claim.id, decision: 'rejected', reason: 'Do not undo a source payment' }), /reverse/);
  await assert.rejects(f.exec({ action: 'amend', campaignId: f.campaign.id, budgetIncreaseUnits: '800000000000000',
    reason: 'Late amendment' }), /after fund matching starts/);
  const originalGetBlock = f.cfg.provider.getBlock;
  f.cfg.provider.getBlock = async () => ({ hash: ZeroHash });
  await assert.rejects(f.exec({ action: 'prepare-fund-match-deposit', ...target('dbusk-top10') }), /no longer canonical/);
  f.cfg.provider.getBlock = originalGetBlock;
  await f.exec({ action: 'prepare-fund-match-deposit', ...target('dbusk-top10') });
  const depositHash = '0x' + 'cd'.repeat(32);
  for (const wrong of [
    f.depositReceipt('dbusk-playback'),
    f.depositReceipt('dbusk-top10', { logs: f.depositReceipt('dbusk-top10').logs.slice(0, 1) }),
    f.depositReceipt('dbusk-top10', { to: alice.address }),
  ]) {
    f.setReceipt(wrong);
    await assert.rejects(f.exec({ action: 'reconcile-fund-match-deposit', ...target('dbusk-top10'), txHash: depositHash }), /proofs|target/);
  }
  for (const args of [
    [id('dbusk-top10'), f.shared.PROMOTIONS_ETH, owner.address, 800000n],
    [id('dbusk-top10'), f.shared.PROMOTIONS_USDC, alice.address, 800000n],
    [id('dbusk-top10'), f.shared.PROMOTIONS_USDC, owner.address, 800001n],
  ]) {
    const event = f.iface.encodeEventLog('FundFunded', args);
    f.setReceipt(f.depositReceipt('dbusk-top10', { logs: [
      { ...event, address: routerAddress }, f.depositReceipt('dbusk-top10').logs[1]] }));
    await assert.rejects(f.exec({ action: 'reconcile-fund-match-deposit', ...target('dbusk-top10'), txHash: depositHash }), /proofs/);
  }
  const originalDepositHash = '0x' + '78'.repeat(32);
  f.setReceipt(null);
  await f.exec({ action: 'reconcile-fund-match-deposit', ...target('dbusk-top10'), txHash: originalDepositHash });
  f.setReceipt(f.depositReceipt('dbusk-top10'));
  const routerIface = new Interface(f.shared.PROMOTIONS_ROUTER_ABI);
  const data = routerIface.encodeFunctionData('fundToken', [id('dbusk-top10'), f.shared.PROMOTIONS_USDC, 800000n]);
  f.cfg.provider.getTransaction = async hash => ({ from: owner.address, to: routerAddress, data, value: 0n,
    nonce: hash === originalDepositHash ? 9 : 10 });
  await assert.rejects(f.exec({ action: 'reconcile-fund-match-deposit', ...target('dbusk-top10'), txHash: depositHash }), /replaces the original/);
  f.cfg.provider.getTransaction = async () => ({ from: owner.address, to: routerAddress, data, value: 0n, nonce: 9 });
  f.setReceipt(f.depositReceipt('dbusk-top10'));
  state = await f.exec({ action: 'reconcile-fund-match-deposit', ...target('dbusk-top10'), txHash: depositHash });
  assert.equal(state.claims[0].legs[2].status, 'paid');
  await f.exec({ action: 'prepare-fund-match-source', ...target('dbusk-playback') });
  await assert.rejects(f.exec({ action: 'reconcile-fund-match-source', ...target('dbusk-playback'), txHash }), /already assigned/);
  f.setReceipt(f.payoutReceipt(claim, 'dbusk-playback', owner.address));
  await f.exec({ action: 'reconcile-fund-match-source', ...target('dbusk-playback'), txHash: '0x' + '34'.repeat(32) });
  balance -= 200000000000000n; f.setBalance(balance);
  assert.equal(balance, 150000000000000n);
  await f.exec({ action: 'prepare-fund-match-deposit', ...target('dbusk-playback') });
  await assert.rejects(f.exec({ action: 'reconcile-fund-match-deposit', ...target('dbusk-playback'), txHash: depositHash }), /already assigned/);
  f.setReceipt(f.depositReceipt('dbusk-playback'));
  state = await f.exec({ action: 'reconcile-fund-match-deposit', ...target('dbusk-playback'), txHash: '0x' + '56'.repeat(32) });
  assert.equal(state.claims[0].status, 'paid');
  assert.equal(state.campaigns[0].paidUnits, '800000000000000');
  const { validatePromotionCheckpoint, createPromotions } = await import('../discord-bot/promotions.js');
  validatePromotionCheckpoint(f.stored());
  const damaged = structuredClone(f.stored()); damaged.claims[0].legs[2].match.usdcUnits = '900000';
  assert.throws(() => validatePromotionCheckpoint(damaged), /Invalid promotions checkpoint/);
  const restarted = createPromotions({ ...f.cfg, restore: async () => f.stored() });
  assert.equal((await restarted.publicState()).claims[0].legs[2].match.source.txHash, txHash);
});

test('unfilled slots create no fund-match obligations and stale quotes or missing Supporters block publication', async () => {
  const f = await matchFixture({ slots: 2 });
  const claim = await f.qualify();
  assert.deepEqual(f.shared.referralFundMatchQueue((await f.view()).campaigns, (await f.view()).claims, epoch), []);
  await assert.rejects(f.exec({ action: 'prepare-fund-match-source', claimId: claim.id, legId: 'dbusk-top10' }), /after the campaign/);
  f.setTime(Date.parse(f.campaign.endsAt) + 1000);
  assert.equal(f.shared.referralFundMatchQueue((await f.view()).campaigns, (await f.view()).claims,
    Date.parse(f.campaign.endsAt) + 1000).length, 2);
  await assert.rejects(f.exec({ action: 'run', campaign: f.campaignInput }), /Refresh the publication quote/);
  await assert.rejects(matchFixture({ stock: 0n }), /Admin must hold/);
});

test('Supporter basket delivery binds contract, token, recipient and receipt identity and restores per-token status', async () => {
  const { SUPPORTER_REWARD, supporterRewardKey } = await import('../js/promotions.mjs');
  const custom = { ...SUPPORTER_REWARD, contract: '0x' + 'cd'.repeat(20), tokenId: '123', name: 'Other Supporter' };
  const f = await matchFixture({ rewards: [SUPPORTER_REWARD, custom],
    gifts: [{ trigger: 'participation', amountUnits: '0', supporter: true }] });
  await f.qualify();
  const target = token => ({ campaignId: f.campaign.id, wallet: alice.address, tokenKey: supporterRewardKey(token) });
  await assert.rejects(f.exec({ action: 'prepare-supporter', ...target({ ...custom, tokenId: '124' }) }), /not in the published/);
  await f.exec({ action: 'prepare-supporter', ...target(custom) });
  await f.exec({ action: 'prepare-supporter', ...target(SUPPORTER_REWARD) });
  const iface = new Interface(f.shared.SUPPORTER_REWARD_ABI);
  const receipt = (token, recipient = alice.address, quantity = 1n) => {
    const event = iface.encodeEventLog('TransferSingle', [owner.address, owner.address, recipient, BigInt(token.tokenId), quantity]);
    return { status: 1, to: token.contract, blockNumber: 99, logs: [{ ...event, address: token.contract }] };
  };
  for (const wrong of [receipt(SUPPORTER_REWARD), receipt(custom, bob.address), receipt(custom, alice.address, 2n)]) {
    f.setReceipt(wrong);
    await assert.rejects(f.exec({ action: 'reconcile-supporter', ...target(custom), txHash }), /target|exactly/);
  }
  f.setReceipt(receipt(custom));
  await f.exec({ action: 'reconcile-supporter', ...target(custom), txHash });
  await assert.rejects(f.exec({ action: 'reconcile-supporter', ...target(SUPPORTER_REWARD), txHash }), /already assigned/);
  f.setReceipt(receipt(SUPPORTER_REWARD));
  await f.exec({ action: 'reconcile-supporter', ...target(SUPPORTER_REWARD), txHash: '0x' + 'ef'.repeat(32) });
  const { createPromotions } = await import('../discord-bot/promotions.js');
  const restarted = createPromotions({ ...f.cfg, restore: async () => f.stored() });
  const queue = f.shared.supporterRewardQueue((await restarted.publicState()).campaigns);
  assert.deepEqual(queue.map(item => [item.token.tokenId, item.status]), [['75', 'delivered'], ['123', 'delivered']]);
});
test('drafts, evidence and attribution are public without a wallet and recover after restart', async () => {
  const f = await fixture();
  const c = await f.create();
  assert.equal((await f.service.publicState()).campaigns[0].status, 'draft');
  await f.publish(c); await f.join(c); const claim = await f.claim(c);
  assert.equal((await f.view(bob)).claims[0].id, claim.id);
  const publicState = await f.service.publicState();
  assert.equal(publicState.claims[0].evidence, claim.evidence);
  assert.equal(publicState.members[0].wallet, alice.address.toLowerCase());
  assert.match(publicState.notice, /public.*IPFS/);
  publicState.claims[0].evidence = 'Changed outside the service';
  assert.equal((await f.service.publicState()).claims[0].evidence, claim.evidence);
  const { createPromotions } = await import('../discord-bot/promotions.js');
  const restarted = createPromotions({ ...f.cfg, restore: async () => f.stored() });
  assert.equal((await restarted.execute(await f.body({ action: 'view' }, alice), origin)).claims[0].id, claim.id);
  assert.equal((await f.view()).claims[0].status, 'submitted');
});
test('campaign totals distinguish review, approval and pending payment', async () => {
  const f = await fixture(); const c = await f.create(); await f.publish(c); await f.join(c);
  const claim = await f.claim(c);
  let summary = (await f.view()).campaigns[0];
  assert.equal(summary.awaitingReview, 1);
  assert.equal(summary.remainingUnits, '10000000');
  await f.exec({ action: 'review', claimId: claim.id, decision: 'approved', reason: 'Reviewed' });
  summary = (await f.view()).campaigns[0];
  assert.equal(summary.awaitingReview, 0);
  assert.equal(summary.approvedUnits, '10000000');
  assert.equal(summary.paymentPendingUnits, '0');
  await f.exec({ action: 'prepare-payment', claimId: claim.id });
  summary = (await f.view()).campaigns[0];
  assert.equal(summary.approvedUnits, '0');
  assert.equal(summary.paymentPendingUnits, '10000000');
  assert.equal(summary.remainingUnits, '0');
});
test('authorization binds wallet, origin, exact command and expiry; only admin can edit or pay', async () => {
  const f = await fixture(); const c = await f.create();
  await assert.rejects(f.exec({ action: 'status', campaignId: c.id, status: 'published' }, alice), /admin/);
  const b = await f.body({ action: 'view' });
  b.command.action = 'save';
  await assert.rejects(f.service.execute(b, origin), /authorization/);
  const b2 = await f.body({ action: 'view' });
  await assert.rejects(f.service.execute(b2, 'https://evil.example'), /authorization/);
  f.setTime(epoch + 301000);
  await assert.rejects(f.service.execute(await f.body({ action: 'view' }, owner, { issuedAt: new Date(epoch).toISOString() }), origin), /expired/);
});
test('activation reads fund coverage at a pinned recent block instead of a cached pre-deposit latest balance', async () => {
  const shared = await import('../js/promotions.mjs');
  const router = new Interface(shared.PROMOTIONS_ROUTER_ABI);
  const erc20 = new Interface(['function balanceOf(address) view returns (uint256)', 'function decimals() view returns (uint8)']);
  const tags = [];
  // Mirrors the shared RPC router: `latest` eth_calls are served from a cache filled before the USDC deposit.
  const call = async ({ to, data, blockTag }) => {
    tags.push(blockTag ?? 'latest');
    const funded = typeof blockTag === 'number' || /^0x[0-9a-f]+$/i.test(String(blockTag || ''));
    const units = funded ? 10000000n : 0n;
    if (String(to).toLowerCase() !== routerAddress) {
      const fn = erc20.parseTransaction({ data }).name;
      return erc20.encodeFunctionResult(fn, [fn === 'decimals' ? 6 : units]);
    }
    const fn = router.parseTransaction({ data }).name;
    const values = { funds: ['', true, true], fundBalances: [units], paused: [false], hasRole: [true],
      DEFAULT_ADMIN_ROLE: [ZeroHash], approvedAssets: [true] }[fn];
    if (!values) throw new Error(`unexpected router call ${fn}`);
    return router.encodeFunctionResult(fn, values);
  };
  // The public `view` keeps cheap cached reads (it sees the stale 0); only money gates pay for a pinned read.
  const f = await fixture({ readFunding: null, provider: { getNetwork: async () => ({ chainId: 8453n }),
    getBlockNumber: async () => 100, getBlock: async () => ({ hash: blockHash }), call } });
  const c = await f.create();
  await f.publish(c);
  assert.equal(f.stored().campaigns[0].status, 'published');
  assert.ok(tags.some(tag => tag !== 'latest'), 'the activation gate pins its reads to a block');
  const sharedProvider = { getNetwork: async () => ({ chainId: 8453n }), getBlockNumber: async () => 100,
    call: async input => call({ ...input, blockTag: 'latest' }) };
  const f2 = await fixture({ readFunding: null, provider: sharedProvider,
    activationProvider: { ...sharedProvider, call: async input => call({ ...input, blockTag: 100 }) } });
  const justFunded = await f2.create();
  await f2.publish(justFunded);
  assert.equal(f2.stored().campaigns[0].status, 'published', 'production activation does not see the cached balance');
});

test('invalid caps, money, dates and terms fail; publishing requires budget and freezes terms', async () => {
  const f = await fixture();
  for (const change of [{ maxAwards: 0 }, { rewardUnits: '-1' }, { budgetUnits: '1' }, { criteria: '' },
    { terms: '' }, { endsAt: '2026-10-01' }, { template: 'fake' }]) {
    await assert.rejects(f.create(input(change)));
  }
  const c = await f.create();
  f.setBalance(1n);
  await assert.rejects(f.publish(c), /balance/);
  f.setBalance(10000000n);
  await f.publish(c);
  await assert.rejects(f.exec({ action: 'save', campaignId: c.id, campaign: input() }), /immutable/);
  const c2 = await f.create();
  await assert.rejects(f.publish(c2), /earmarked/);
});
test('registration signs the exact published terms and respects opening, closing and claim boundaries', async () => {
  const f = await fixture(); const c = await f.create(); await f.publish(c);
  f.setTime(Date.parse(c.startsAt) - 1);
  await assert.rejects(f.join(c), /not accepting/);
  f.setTime(Date.parse(c.startsAt));
  await assert.rejects(f.exec({ action: 'join', campaignId: c.id, acceptTerms: false, termsVersion: c.version }, alice), /Accept/);
  await assert.rejects(f.exec({ action: 'join', campaignId: c.id, acceptTerms: true, termsVersion: 999 }, alice), /Accept/);
  await f.join(c);
  const member = (await f.view(alice)).members[0];
  assert.equal(member.termsVersion, c.version);
  assert.equal(member.acceptedAt, c.startsAt);
  f.setTime(Date.parse(c.endsAt));
  await assert.rejects(f.join(c, bob), /not accepting/);
  f.setTime(Date.parse(c.claimDeadline));
  assert.equal((await f.claim(c)).status, 'submitted');
  await assert.rejects(f.create(input({ startsAt: '2026-02-31T12:00:00Z' })), /Invalid/);
  await assert.rejects(f.create(input({ startsAt: '2026-10-30T12:00' })), /timezone/);
});
test('dedicated promotional sources have separate budget accounting and exclude payroll funds', async () => {
  const f = await fixture({ readFunding: async () => 10000000n });
  await assert.rejects(f.create(input({ fund: 'dbusk-playback' })), /dedicated/);
  const one = await f.create(input({ fund: 'dbusk-promotionals-album' }));
  const two = await f.create(input({ fund: 'dbusk-promotionals-referral' }));
  await f.publish(one); await f.publish(two);
  await f.join(one, alice); await f.join(two, bob);
  const a = await f.claim(one, alice), b = await f.claim(two, bob);
  await f.exec({ action: 'review', claimId: a.id, decision: 'approved', reason: 'Reviewed' });
  await f.exec({ action: 'review', claimId: b.id, decision: 'approved', reason: 'Reviewed' });
  assert.deepEqual(new Set((await f.view()).claims.map(c => c.fund)), new Set([one.fund, two.fund]));
});
test('first-sponsor matching is a bounded draft and cannot publish an unsupported fund transfer', async () => {
  const f = await fixture();
  const c = await f.create(input({ template: 'sponsor-match', matchTargetFund: 'dbusk-playback',
    minContributionUnits: '5000000' }));
  assert.equal(c.status, 'draft');
  assert.equal(c.matchTargetFund, 'dbusk-playback');
  await assert.rejects(f.publish(c), /draft-only/);
  await assert.rejects(f.create(input({ template: 'sponsor-match', matchTargetFund: 'dbusk-promotionals',
    minContributionUnits: '5000000' })), /different/);
});
test('referral qualification needs two registered new wallets voting this New York week, either direction', async () => {
  const f = await fixture(); const c = await f.create(input({ template: 'referral' }));
  await f.publish(c); await f.join(c, alice);
  await assert.rejects(f.join(c, bob, bob.address), /Referrer/);
  await f.join(c, bob, alice.address);
  await assert.rejects(f.claim(c), /Two registered/);
  await f.exec({ action: 'vote', campaignId: c.id, playId: 'live-song', voterId: 'browser_bob_000000', vote: -1 }, bob);
  await f.join(c, carol, alice.address);
  await assert.rejects(f.exec({ action: 'vote', campaignId: c.id, playId: 'live-song', voterId: 'browser_bob_000000', vote: 1 }, carol), /browser/);
  await f.exec({ action: 'vote', campaignId: c.id, playId: 'live-song', voterId: 'browser_carol_0000', vote: 1 }, carol);
  const claim = await f.claim(c);
  assert.deepEqual(new Set(claim.qualification.wallets), new Set([bob.address.toLowerCase(), carol.address.toLowerCase()]));
  assert.ok(claim.qualification.activity.every(vote => vote.playId === 'live-song' && vote.at && vote.week === claim.qualification.week));
  f.setTime(Date.parse('2026-11-02T05:00:00Z'));
  await assert.rejects(f.exec({ action: 'review', claimId: claim.id, decision: 'approved', reason: 'Reviewed people and evidence' }), /this New York week/);
  await f.exec({ action: 'vote', campaignId: c.id, playId: 'new-song', voterId: 'browser_bob_000000', vote: 1 }, bob);
  await f.exec({ action: 'vote', campaignId: c.id, playId: 'new-song', voterId: 'browser_carol_0000', vote: -1 }, carol);
  const approved = await f.exec({ action: 'review', claimId: claim.id, decision: 'approved', reason: 'Reviewed' });
  assert.equal(approved.claims[0].status, 'approved');
  assert.ok(approved.claims[0].qualification.activity.every(vote => vote.playId === 'new-song'));
  const { createPromotions } = await import('../discord-bot/promotions.js');
  const corrupt = structuredClone(f.stored());
  corrupt.claims[0].qualification.activity[0].playId = 'forged';
  await assert.rejects(createPromotions({ ...f.cfg, restore: async () => corrupt }).publicState(), /checkpoint/);
});
test('referral count and activity window are editable, published, and enforced at review', async () => {
  const f = await fixture();
  await assert.rejects(f.create(input({ template: 'referral', requiredReferrals: 1 })), /referral/);
  await assert.rejects(f.create(input({ template: 'referral', activityWindow: 'unknown' })), /activity window/);
  const c = await f.create(input({ template: 'referral', requiredReferrals: 3, activityWindow: 'offer-window',
    endsAt: '2026-11-13T18:00:00Z', claimDeadline: '2026-11-20T18:00:00Z' }));
  await f.publish(c); await f.join(c, alice);
  for (const [person, browser] of [[bob, 'browser_bob_000000'], [carol, 'browser_carol_0000'], [dave, 'browser_dave_00000']]) {
    await f.join(c, person, alice.address);
    await f.exec({ action: 'vote', campaignId: c.id, playId: 'song', voterId: browser, vote: 1 }, person);
    if (person === carol) await assert.rejects(f.claim(c), /3 registered referrals/);
  }
  f.setTime(Date.parse('2026-11-02T05:00:00Z'));
  const participation = (await f.view(alice)).participation[0];
  assert.equal(participation.activeThisWeek, 0);
  assert.equal(participation.activeDuringOffer, 3);
  const claim = await f.claim(c);
  assert.equal(claim.qualification.wallets.length, 3);
  assert.equal(claim.qualification.window, 'offer-window');
  await f.exec({ action: 'review', claimId: claim.id, decision: 'approved', reason: 'Reviewed people and activity' });
  assert.equal((await f.view()).claims[0].status, 'approved');
  await assert.rejects(f.exec({ action: 'save', campaignId: c.id,
    campaign: input({ template: 'referral', requiredReferrals: 2, activityWindow: 'current-week' }) }), /immutable/);
});
test('activity and referral counts are scoped to each offer, including later registrations', async () => {
  const f = await fixture();
  const first = await f.create(), second = await f.create(input({ template: 'referral' }));
  await f.publish(first); await f.publish(second);
  await f.join(first, alice); await f.join(second, alice);
  await f.join(first, bob, alice.address); await f.join(second, carol, alice.address);
  await f.exec({ action: 'vote', campaignId: first.id, playId: 'song', voterId: 'browser_bob_000000', vote: 1 }, bob);
  await f.exec({ action: 'vote', campaignId: second.id, playId: 'song', voterId: 'browser_carol_0000', vote: -1 }, carol);
  await f.join(first, dave);
  await f.exec({ action: 'vote', campaignId: first.id, playId: 'song', voterId: 'browser_dave_00000', vote: 1 }, dave);
  f.setTime(epoch + 1000);
  await f.join(second, dave);
  assert.equal((await f.view(dave)).participation.find(p => p.campaignId === second.id).voted, false);
  await f.exec({ action: 'vote', campaignId: second.id, playId: 'song', voterId: 'browser_dave_00000', vote: 1 }, dave);
  assert.equal((await f.view(dave)).participation.find(p => p.campaignId === second.id).voted, true);
  const participation = (await f.view(alice)).participation;
  for (const offer of [first, second]) {
    const result = participation.find(p => p.campaignId === offer.id);
    assert.equal(result.registered, 1);
    assert.equal(result.activeThisWeek, 1);
  }
  await assert.rejects(f.claim(second, alice), /Two registered/);
});
test('the admin can audit attribution corrections but cannot rewrite reserved referral evidence', async () => {
  const f = await fixture(); const c = await f.create(input({ template: 'referral' }));
  await f.publish(c); await f.join(c, alice); await f.join(c, dave); await f.join(c, bob, alice.address);
  const correction = { action: 'correct-attribution', campaignId: c.id, memberWallet: bob.address,
    referrer: dave.address, reason: 'Reviewed original invitation' };
  await assert.rejects(f.exec(correction, alice), /admin/);
  await f.exec(correction);
  assert.equal((await f.view()).members.find(m => m.wallet === bob.address.toLowerCase()).attributionHistory.length, 1);
  await f.join(c, carol, dave.address);
  await f.exec({ action: 'vote', campaignId: c.id, playId: 'song', voterId: 'browser_bob_000000', vote: 1 }, bob);
  await f.exec({ action: 'vote', campaignId: c.id, playId: 'song', voterId: 'browser_carol_0000', vote: -1 }, carol);
  const claim = await f.claim(c, dave);
  await f.exec({ action: 'review', claimId: claim.id, decision: 'approved', reason: 'Reviewed' });
  await assert.rejects(f.exec({ ...correction, referrer: alice.address, reason: 'Dispute' }), /frozen evidence/);
});
test('buddy claims distinguish helper and musician and cannot duplicate a reserved referral', async () => {
  const f = await fixture(); const referral = await f.create(input({ template: 'referral' }));
  await f.publish(referral); await f.join(referral, alice);
  await f.join(referral, bob, alice.address); await f.join(referral, carol, alice.address);
  await f.exec({ action: 'vote', campaignId: referral.id, playId: 'song', voterId: 'browser_bob_000000', vote: 1 }, bob);
  await f.exec({ action: 'vote', campaignId: referral.id, playId: 'song', voterId: 'browser_carol_0000', vote: -1 }, carol);
  const referred = await f.claim(referral, alice);
  await f.exec({ action: 'review', claimId: referred.id, decision: 'approved', reason: 'Reviewed' });
  const buddy = await f.create(input({ template: 'buddy' })); await f.publish(buddy);
  await f.join(buddy, dave); await f.join(buddy, bob);
  const command = { action: 'claim', campaignId: buddy.id, evidence: 'Approved recording', subjectWallet: bob.address };
  await assert.rejects(f.exec({ ...command, subjectWallet: dave.address }, dave), /different wallets/);
  const claimed = (await f.exec(command, dave)).claims.find(c => c.campaignId === buddy.id);
  await assert.rejects(f.exec({ ...command, subjectWallet: bob.address }, bob), /different wallets/);
  await assert.rejects(f.exec({ action: 'review', claimId: claimed.id, decision: 'approved', reason: 'Reviewed' }), /already counted/);
});
test('failed radio votes cannot create qualification and anonymous votes are not silently attributed', async () => {
  const f = await fixture({ voteOnRadio: async () => { throw new Error('Song ended'); } });
  const c = await f.create(); await f.publish(c); await f.join(c);
  await assert.rejects(f.exec({ action: 'vote', campaignId: c.id, voterId: 'browser_alice_0000', playId: 'ended', vote: 1 }, alice), /Song ended/);
  assert.equal((await f.view(alice)).activity.voted, false);
  assert.equal(f.stored().votes.length, 0);
});
test('a previously anonymous vote cannot become qualifying activity after registration', async () => {
  let duplicate = true;
  const f = await fixture({ voteOnRadio: async v => ({ ...v, duplicate }) });
  const c = await f.create(); await f.publish(c); await f.join(c);
  const vote = { action: 'vote', campaignId: c.id, voterId: 'browser_alice_0000', playId: 'song', vote: 1 };
  await assert.rejects(f.exec(vote, alice), /earlier anonymous/);
  assert.equal(f.stored().votes.length, 0);
  duplicate = false;
  await f.exec({ ...vote, playId: 'next-song' }, alice);
  duplicate = true;
  await f.exec({ ...vote, playId: 'next-song' }, alice);
  assert.equal(f.stored().votes.length, 1);
});
test('active-listener week changes exactly at New York midnight after DST fallback', async () => {
  const f = await fixture(); const c = await f.create(); await f.publish(c); await f.join(c);
  f.setTime(Date.parse('2026-11-02T04:59:59.999Z'));
  await f.exec({ action: 'vote', campaignId: c.id, playId: 'live-song', voterId: 'browser_alice_0000', vote: -1 }, alice);
  assert.deepEqual((await f.view(alice)).activity, { week: 'NY-2026-10-26', voted: true });
  f.setTime(Date.parse('2026-11-02T05:00:00Z'));
  assert.deepEqual((await f.view(alice)).activity, { week: 'NY-2026-11-02', voted: false });
});
test('sponsor rewards require a confirmed positive matching DVert conversion and reject duplicate claims', async () => {
  const source = '0x' + 'cd'.repeat(20);
  const f = await fixture({ devertContractAddress: source });
  const c = await f.create(input({ template: 'sponsor', budgetUnits: '20000000', maxAwards: 2 }));
  await f.publish(c); await f.join(c); await f.join(c, bob);
  const iface = new Interface(['event CampaignCreated(uint256 indexed campaignId,address indexed advertiser,uint64 indexed weekId,string title,string audioURI,uint128 offerUnits,uint64 startedAt,uint64 expiresAt)']);
  const transferInterface = new Interface(['event Transfer(address indexed from,address indexed to,uint256 value)']);
  const purchaseLogs = (campaignId = 1n, amount = 20000000n, startedAt = BigInt(epoch / 1000)) => [{
    address: f.shared.PROMOTIONS_USDC, ...transferInterface.encodeEventLog('Transfer', [carol.address, source, amount]),
  }, {
    address: source, ...iface.encodeEventLog('CampaignCreated', [campaignId, carol.address, 1n, 'Ad', 'ipfs://ad', amount,
      startedAt, startedAt + 86400n]),
  }];
  const makeReceipt = (extra = {}) => ({ status: 1, blockNumber: 99, logs: purchaseLogs(), ...extra });
  const command = { action: 'claim', campaignId: c.id, evidence: 'Sponsor campaign proof',
    purchaseHash: txHash, purchaser: carol.address, advertId: '1' };
  await assert.rejects(f.exec({ ...command, purchaser: alice.address }, alice), /self-referrals/);
  await assert.rejects(f.exec(command, alice), /two confirmed/);
  f.setReceipt(makeReceipt({ blockNumber: 100 }));
  await assert.rejects(f.exec(command, alice), /two confirmed/);
  f.setReceipt(makeReceipt({ blockHash: txHash }));
  await assert.rejects(f.exec(command, alice), /canonical/);
  f.setReceipt(makeReceipt({ logs: [makeReceipt().logs[1]] }));
  await assert.rejects(f.exec(command, alice), /purchase transfer/);
  f.setReceipt(makeReceipt({ logs: purchaseLogs(1n, 4999999n) }));
  await assert.rejects(f.exec(command, alice), /below the published minimum/);
  f.setReceipt(makeReceipt({ logs: purchaseLogs(1n, 20000000n, BigInt(Date.parse(c.endsAt) / 1000)) }));
  await assert.rejects(f.exec(command, alice), /No matching/);
  f.setReceipt(makeReceipt({ logs: [...purchaseLogs(), purchaseLogs(2n)[1]] }));
  await assert.rejects(f.exec({ ...command, advertId: '2' }, alice), /purchase transfer/);
  f.setReceipt(makeReceipt());
  await assert.rejects(f.exec({ ...command, purchaser: bob.address }, alice), /No matching/);
  await assert.rejects(f.exec({ ...command, advertId: '2' }, alice), /No matching/);
  const claimed = (await f.exec(command, alice)).claims[0];
  assert.equal(claimed.qualification.amountUnits, '20000000');
  const { createPromotions } = await import('../discord-bot/promotions.js');
  const corrupt = structuredClone(f.stored());
  corrupt.claims[0].qualification.amountUnits = '1';
  const damaged = createPromotions({ ...f.cfg, restore: async () => corrupt });
  await assert.rejects(damaged.publicState(), /checkpoint/);
  await assert.rejects(f.exec(command, bob), /already claimed/);
  f.setReceipt(makeReceipt({ logs: [] }));
  await assert.rejects(f.exec({ action: 'review', claimId: claimed.id, decision: 'approved', reason: 'Reviewed conversion',
    confirmNewAdvertiser: true, confirmRefundAndDisputeReview: true }), /No matching/);
  f.setReceipt(makeReceipt());
  await assert.rejects(f.exec({ action: 'review', claimId: claimed.id, decision: 'approved', reason: 'Reviewed conversion' }), /refund/);
  await f.exec({ action: 'review', claimId: claimed.id, decision: 'approved', reason: 'Reviewed conversion',
    confirmNewAdvertiser: true, confirmRefundAndDisputeReview: true });
  await assert.rejects(f.exec({ action: 'prepare-payment', claimId: claimed.id }), /Recheck refund/);
});
test('approvals recheck real funding and do not stack participant rewards across offers', async () => {
  const f = await fixture(); const c = await f.create(); await f.publish(c); await f.join(c);
  const a = await f.claim(c);
  f.setBalance(1n);
  await assert.rejects(f.exec({ action: 'review', claimId: a.id, decision: 'approved', reason: 'Reviewed' }), /balance/);
  assert.equal((await f.view()).claims[0].status, 'submitted');
  f.setBalance(100000000n);
  await f.exec({ action: 'review', claimId: a.id, decision: 'approved', reason: 'Reviewed' });
  f.setBalance(1n);
  await assert.rejects(f.exec({ action: 'prepare-payment', claimId: a.id }), /balance/);
  assert.equal((await f.view()).claims[0].status, 'approved');
  f.setBalance(100000000n);
  const c2 = await f.create(); await f.publish(c2); await f.join(c2);
  const a2 = await f.claim(c2);
  await assert.rejects(f.exec({ action: 'review', claimId: a2.id, decision: 'approved', reason: 'Reviewed' }), /another approved/);
});
test('restoration rejects inconsistent finances, duplicate identities and malformed checkpoint records', async () => {
  const { createPromotions } = await import('../discord-bot/promotions.js');
  const f = await fixture(); const c = await f.create(); await f.publish(c); await f.join(c); await f.claim(c);
  for (const corrupt of [
    v => { v.revision = -1; },
    v => { v.campaigns[0].rewardUnits = '0'; },
    v => { v.campaigns[0].maxAwards = 0; },
    v => { v.claims[0].amountUnits = '99999999'; },
    v => { v.claims[0].status = 'paid'; },
    v => { v.claims[0].status = 'paid'; v.claims[0].txHash = txHash; },
    v => { v.claims[0].history = null; },
    v => { v.members.push(v.members[0]); },
    v => { v.campaigns[0].id = '<unsafe>'; },
    v => { v.campaigns = []; },
  ]) {
    const checkpoint = structuredClone(f.stored()); corrupt(checkpoint);
    const restored = createPromotions({ ...f.cfg, restore: async () => checkpoint });
    await assert.rejects(restored.publicState());
    await assert.rejects(restored.execute(await f.body({ action: 'view' }), origin));
  }
});
test('concurrent last-slot approvals serialize with revision and capacity checks; duplicate claims fail', async () => {
  const f = await fixture(); const c = await f.create(); await f.publish(c);
  await f.join(c, alice); await f.join(c, bob);
  const a = await f.claim(c, alice), b = await f.claim(c, bob);
  await assert.rejects(f.claim(c, alice), /One claim/);
  const revision = (await f.view()).revision;
  const results = await Promise.allSettled([a, b].map(async claim => f.service.execute(await f.body({
    action: 'review', revision, claimId: claim.id, decision: 'approved', reason: 'Reviewed unique participant',
  }), origin)));
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
  await assert.rejects(f.exec({ action: 'review', claimId: b.id, decision: 'approved', reason: 'Retry' }), /capacity/);
  const snapshot = await f.view();
  assert.equal(snapshot.campaigns[0].remainingAwards, 0);
  assert.equal(snapshot.campaigns[0].committedUnits, '10000000');
});
test('pause/close block new registrations, preserve existing claims and enforce deadlines/archive commitments', async () => {
  const f = await fixture(); const c = await f.create(); await f.publish(c); await f.join(c);
  await f.exec({ action: 'status', campaignId: c.id, status: 'paused' });
  await assert.rejects(f.join(c, bob), /not accepting/);
  const claim = await f.claim(c);
  await f.exec({ action: 'status', campaignId: c.id, status: 'closed' });
  await assert.rejects(f.exec({ action: 'status', campaignId: c.id, status: 'archived' }), /outstanding/);
  await f.exec({ action: 'review', claimId: claim.id, decision: 'needs-evidence', reason: 'Supply delivery proof' });
  await f.exec({ action: 'evidence', claimId: claim.id, evidence: 'Updated delivery evidence' }, alice);
  assert.equal((await f.view()).claims[0].status, 'submitted');
  f.setTime(Date.parse('2026-11-14T00:00:00Z'));
  await assert.rejects(f.claim(c, bob), /closed/);
});

test('a submitted musician conversion reserves the final slot and closes enrollment until rejection', async () => {
  const f = await matchFixture();
  await f.join(f.campaign, alice);
  await f.exec({ action: 'join', campaignId: f.campaign.id, referrer: alice.address, trackId: 'match-track',
    acceptTerms: true, termsVersion: f.campaign.version }, f.musician);
  for (let i = 0; i < 10; i++) await f.exec({ action: 'vote', campaignId: f.campaign.id,
    playId: `full-song-${i}`, voterId: `full-browser-${i}-00000000`, subjectWallet: f.musician.address, vote: 1 }, f.musician);
  const submission = await f.exec({ action: 'claim', campaignId: f.campaign.id, musicianWallet: f.musician.address,
    evidence: 'Qualified conversion' }, alice);
  const state = await f.view();
  assert.equal(state.campaigns[0].remainingAwards, 0);
  const profile = (await f.service.publicState()).participantProfiles
    .find(item => item.wallet === alice.address.toLowerCase());
  assert.equal(profile.remainingConversions, 0);
  assert.equal(profile.maxEarningsUnits, '0');
  await assert.rejects(f.join(f.campaign, bob), /not accepting/);
  await f.exec({ action: 'review', claimId: submission.claims.at(-1).id, decision: 'rejected', reason: 'Rejected test claim' });
  assert.equal((await f.view()).campaigns[0].remainingAwards, 1);
  await f.join(f.campaign, bob);
});

test('payment proof must match fund, token, amount, reference, recipient and actual USDC transfer', async () => {
  const f = await fixture(); const c = await f.create(); await f.publish(c); await f.join(c);
  const claim = await f.claim(c);
  await f.exec({ action: 'review', claimId: claim.id, decision: 'approved', reason: 'Delivery verified' });
  await f.exec({ action: 'prepare-payment', claimId: claim.id });
  const iface = new Interface([
    'event PayrollPaid(bytes32 indexed fundId,address indexed asset,address indexed recipient,uint256 amount,bytes32 workReference,bytes32 repositoryIdHash,bytes32 contributorIdHash,string metadataUri,bytes32 metadataHash)',
    'event Transfer(address indexed from,address indexed to,uint256 value)',
  ]);
  const payout = iface.encodeEventLog('PayrollPaid', [id(f.shared.PROMOTIONS_FUND), f.shared.PROMOTIONS_USDC,
    alice.address, 10000000n, id(f.shared.promotionWorkReference(claim)), id('repo'), id('alice'), '', ZeroHash]);
  const transfer = iface.encodeEventLog('Transfer', [routerAddress, alice.address, 10000000n]);
  const receipt = { status: 1, to: routerAddress, blockNumber: 99,
    logs: [{ ...payout, address: routerAddress }, { ...transfer, address: f.shared.PROMOTIONS_USDC }] };
  f.setReceipt(null);
  assert.equal((await f.exec({ action: 'reconcile', claimId: claim.id, txHash })).claims[0].status, 'payment-pending');
  f.setReceipt({ status: 0, to: routerAddress, blockNumber: 99 });
  await assert.rejects(f.exec({ action: 'reconcile', claimId: claim.id, txHash: '0x' + 'cd'.repeat(32) }), /Original payment/);
  assert.equal((await f.view()).claims[0].txHash, txHash);
  f.setReceipt({ ...receipt, logs: [receipt.logs[0]] });
  await assert.rejects(f.exec({ action: 'reconcile', claimId: claim.id, txHash }), /proofs/);
  f.setReceipt({ ...receipt, to: alice.address });
  await assert.rejects(f.exec({ action: 'reconcile', claimId: claim.id, txHash }), /target/);
  f.setReceipt({ ...receipt, blockHash: txHash });
  await assert.rejects(f.exec({ action: 'reconcile', claimId: claim.id, txHash }), /canonical/);
  for (const change of [{ fundId: id('another-fund') }, { asset: bob.address }, { recipient: bob.address },
    { amount: 1n }, { reference: id('wrong-reference') }]) {
    const wrong = iface.encodeEventLog('PayrollPaid', [change.fundId || id(f.shared.PROMOTIONS_FUND),
      change.asset || f.shared.PROMOTIONS_USDC, change.recipient || alice.address, change.amount || 10000000n,
      change.reference || id(f.shared.promotionWorkReference(claim)), id('repo'), id('alice'), '', ZeroHash]);
    f.setReceipt({ ...receipt, logs: [{ ...wrong, address: routerAddress }, receipt.logs[1]] });
    await assert.rejects(f.exec({ action: 'reconcile', claimId: claim.id, txHash }), /proofs/);
  }
  f.setReceipt(receipt);
  const paid = await f.exec({ action: 'reconcile', claimId: claim.id, txHash });
  assert.equal(paid.claims[0].status, 'paid');
  assert.equal(paid.campaigns[0].paidUnits, '10000000');
  await assert.rejects(f.exec({ action: 'prepare-payment', claimId: claim.id }), /not approved/);
});

test('a newly prepared migrated payout is bound to the reviewed destination and preserves its work reference', async () => {
  const old = alice.address.toLowerCase(), fresh = dave.address.toLowerCase();
  let destination = old;
  const f = await fixture({ resolveBuskingPayee: wallet => wallet === old ? destination : wallet });
  const campaign = await f.create();
  await f.publish(campaign);
  await f.join(campaign, alice);
  const claim = await f.claim(campaign, alice);
  const reference = f.shared.promotionWorkReference(claim);
  const claimId = claim.id;
  await f.exec({ action: 'review', claimId, decision: 'approved', reason: 'Delivery verified' });

  const iface = new Interface([
    'event PayrollPaid(bytes32 indexed fundId,address indexed asset,address indexed recipient,uint256 amount,bytes32 workReference,bytes32 repositoryIdHash,bytes32 contributorIdHash,string metadataUri,bytes32 metadataHash)',
    'event Transfer(address indexed from,address indexed to,uint256 value)',
  ]);
  const receipt = recipient => ({ status: 1, to: routerAddress, blockNumber: 99, logs: [
    { address: routerAddress, ...iface.encodeEventLog('PayrollPaid', [id(claim.fund), f.shared.PROMOTIONS_USDC,
      recipient, BigInt(claim.amountUnits), id(reference), id('repo'), id('alice'), '', ZeroHash]) },
    { address: f.shared.PROMOTIONS_USDC, ...iface.encodeEventLog('Transfer', [routerAddress, recipient, BigInt(claim.amountUnits)]) },
  ] });

  destination = fresh;
  assert.equal((await f.service.publicState()).claims[0].nextPaymentWallet, fresh);
  assert.equal(f.stored().claims[0].nextPaymentWallet, undefined, 'the read-time destination is not a paid receipt');
  await assert.rejects(f.exec({ action: 'prepare-payment', claimId }), /destination changed/);
  await assert.rejects(f.exec({ action: 'prepare-payment', claimId, expectedRecipient: old }), /destination changed/);
  const prepared = (await f.exec({ action: 'prepare-payment', claimId, expectedRecipient: fresh })).claims[0];
  assert.equal(prepared.preparedWallet, fresh);
  assert.equal(prepared.wallet, old);
  assert.equal(f.shared.promotionWorkReference(prepared), reference);
  await f.exec({ action: 'release-payment-preparation', claimId, confirmNoBroadcast: true, reason: 'Reviewed wallet history' });

  const { createPromotions } = await import('../discord-bot/promotions.js');
  const restored = createPromotions(f.cfg);
  assert.equal((await restored.publicState()).claims[0].preparedWallet, fresh);
  const reconcile = async () => restored.execute(await f.body({ action: 'reconcile', claimId, txHash,
    revision: (await restored.publicState()).revision }), origin);
  f.setReceipt(receipt(old));
  await assert.rejects(reconcile(), /proofs/);
  f.setReceipt(receipt(fresh));
  const paid = (await reconcile()).claims[0];
  assert.equal(paid.status, 'paid');
  assert.equal(paid.preparedWallet, fresh);
  assert.equal(paid.wallet, old);
  assert.equal(f.shared.promotionWorkReference(paid), reference);
});

test('a preparation made before migration retains its original destination after release', async () => {
  const old = alice.address.toLowerCase(), fresh = dave.address.toLowerCase();
  let destination = old;
  const f = await fixture({ resolveBuskingPayee: wallet => wallet === old ? destination : wallet });
  const campaign = await f.create();
  await f.publish(campaign);
  await f.join(campaign, alice);
  const { id: claimId } = await f.claim(campaign, alice);
  await f.exec({ action: 'review', claimId, decision: 'approved', reason: 'Delivery verified' });
  await f.exec({ action: 'prepare-payment', claimId });
  await f.exec({ action: 'release-payment-preparation', claimId, confirmNoBroadcast: true, reason: 'Reviewed wallet history' });
  destination = fresh;
  assert.equal((await f.view()).claims[0].nextPaymentWallet, undefined);
  await assert.rejects(f.exec({ action: 'prepare-payment', claimId, expectedRecipient: fresh }), /destination changed/);
  assert.equal((await f.exec({ action: 'prepare-payment', claimId, expectedRecipient: old })).claims[0].status, 'payment-pending');
});

test('reverted payments release only their own hash; failed storage stops further writes', async () => {
  const f = await fixture(); const c = await f.create(); await f.publish(c); await f.join(c);
  const claim = await f.claim(c);
  await f.exec({ action: 'review', claimId: claim.id, decision: 'approved', reason: 'Verified' });
  f.setReceipt({ status: 0, to: routerAddress, blockNumber: 99 });
  f.setTransaction({ to: routerAddress, from: bob.address, data: '0x' });
  await assert.rejects(f.exec({ action: 'reconcile', claimId: claim.id, txHash }), /exact owner-authorized/);
  assert.equal((await f.view()).claims[0].status, 'approved');
  const router = new Interface(f.shared.PROMOTIONS_ROUTER_ABI);
  f.setTransaction({ to: routerAddress, from: owner.address, data: router.encodeFunctionData('payout', [
    id(f.shared.PROMOTIONS_FUND), f.shared.PROMOTIONS_USDC, alice.address, 10000000n,
    id(f.shared.promotionWorkReference(claim)), id('repo'), id('alice'), '', ZeroHash,
  ]) });
  await f.exec({ action: 'reconcile', claimId: claim.id, txHash });
  assert.equal((await f.view()).claims[0].status, 'approved');
  const fail = await fixture({ save: async () => { throw new Error('Storage down'); } });
  await assert.rejects(fail.create(), /Writes stopped/);
  await assert.rejects(fail.create(), /Writes stopped/);
});

test('musician conversion reconciles direct legs separately and never marks funding allocations paid', async () => {
  const musician = Wallet.createRandom();
  const playlist = [{ trackId: 'track', title: 'Minted', mintStatus: 'minted', tokenId: '7',
    mintRecipient: musician.address }];
  const f = await fixture({ readPlaylist: () => playlist });
  const c = await f.create(input({ template: 'musician-referral', rewardUnits: '25000000',
    budgetUnits: '150000000', maxAwards: 6 }));
  f.setBalance(150000000n); await f.publish(c); await f.join(c, alice);
  await f.exec({ action: 'join', campaignId: c.id, referrer: alice.address, trackId: 'track',
    acceptTerms: true, termsVersion: c.version }, musician);
  for (let index = 0; index < 10; index++) await f.exec({ action: 'vote', campaignId: c.id,
    playId: `leg-song-${index}`, subjectWallet: musician.address,
    voterId: `browser-leg-${index}-00000000`, vote: 1 }, musician);
  const conversion = (await f.exec({ action: 'claim', campaignId: c.id, musicianWallet: musician.address,
    evidence: 'Minted playlist evidence' }, alice)).claims[0];
  const approved = await f.exec({ action: 'review', claimId: conversion.id, decision: 'approved', reason: 'All evidence present' });
  assert.equal(approved.claims[0].legs.filter(leg => leg.status === 'approved').length, 2);
  await assert.rejects(f.exec({ action: 'prepare-payment', claimId: conversion.id, legId: 'dbusk-top10' }),
    /funding-needed/);
  await f.exec({ action: 'prepare-payment', claimId: conversion.id, legId: 'referrer' });
  const iface = new Interface([
    'event PayrollPaid(bytes32 indexed fundId,address indexed asset,address indexed recipient,uint256 amount,bytes32 workReference,bytes32 repositoryIdHash,bytes32 contributorIdHash,string metadataUri,bytes32 metadataHash)',
    'event Transfer(address indexed from,address indexed to,uint256 value)',
  ]);
  const payout = iface.encodeEventLog('PayrollPaid', [id(f.shared.REFERRALS_FUND), f.shared.PROMOTIONS_USDC,
    alice.address, 10000000n, id(f.shared.promotionWorkReference(conversion, 'referrer')), id('repo'), id('alice'), '', ZeroHash]);
  const transfer = iface.encodeEventLog('Transfer', [routerAddress, alice.address, 10000000n]);
  f.setReceipt({ status: 1, to: routerAddress, blockNumber: 99,
    logs: [{ ...payout, address: routerAddress }, { ...transfer, address: f.shared.PROMOTIONS_USDC }] });
  const reconciled = await f.exec({ action: 'reconcile', claimId: conversion.id, legId: 'referrer', txHash });
  assert.equal(reconciled.claims[0].legs.find(leg => leg.id === 'referrer').status, 'paid');
  assert.equal(reconciled.claims[0].legs.find(leg => leg.id === 'musician').status, 'approved');
  assert.deepEqual(reconciled.claims[0].legs.filter(leg => leg.kind === 'funding-needed').map(leg => leg.status),
    ['funding-needed', 'funding-needed']);
  assert.equal(reconciled.campaigns[0].paidUnits, '10000000');
  assert.equal(reconciled.campaigns[0].fundingNeededUnits, '10000000');
  const fundingHash = '0x' + 'cd'.repeat(32);
  const fundInterface = new Interface([
    'event FundFunded(bytes32 indexed fundId,address indexed asset,address indexed funder,uint256 amount)',
  ]);
  const funded = fundInterface.encodeEventLog('FundFunded', [id('dbusk-top10'),
    f.shared.PROMOTIONS_USDC, owner.address, 5000000n]);
  f.setReceipt({ status: 1, to: routerAddress, blockNumber: 98,
    logs: [{ ...funded, address: routerAddress }] });
  const fundedState = await f.exec({ action: 'reconcile-funding-leg', claimId: conversion.id,
    legId: 'dbusk-top10', txHash: fundingHash });
  assert.equal(fundedState.claims[0].legs.find(leg => leg.id === 'dbusk-top10').status, 'paid');
  assert.equal(fundedState.campaigns[0].fundingNeededUnits, '5000000');
  assert.equal(fundedState.campaigns[0].supporterToken?.eligibleWallets?.includes(alice.address.toLowerCase()) || false, false);
  f.setBalance(140000000n);
  await f.exec({ action: 'prepare-payment', claimId: conversion.id, legId: 'musician' });
});

test('first upload records its owned track on registration for retroactive musician referral', async () => {
  const musician = Wallet.createRandom();
  const f = await fixture({ readPlaylist: () => [{ trackId: 'first-upload', mintStatus: 'requested',
    tokenId: null, mintRecipient: musician.address }] });
  const c = await f.create(input({ template: 'musician-referral', rewardUnits: '25000000',
    budgetUnits: '150000000', maxAwards: 6 }));
  await f.exec({ action: 'curate-referrer', campaignId: c.id, referrer: alice.address, reason: 'Launch referrer' });
  f.setBalance(150000000n); await f.publish(c);
  await f.exec({ action: 'join', campaignId: c.id, referrer: alice.address, trackId: 'first-upload',
    acceptTerms: true, termsVersion: c.version }, musician);
  const member = f.stored().members.find(item => item.wallet === musician.address.toLowerCase());
  assert.deepEqual(member.uploadTrackIds, ['first-upload']);
  assert.equal(member.referrer, alice.address.toLowerCase());
});
test('an uncertain payment preparation locks all browsers until an audited no-broadcast review', async () => {
  const f = await fixture(); const c = await f.create(); await f.publish(c); await f.join(c);
  const claim = await f.claim(c);
  await f.exec({ action: 'review', claimId: claim.id, decision: 'approved', reason: 'Verified' });
  await f.exec({ action: 'prepare-payment', claimId: claim.id });
  await assert.rejects(f.exec({ action: 'prepare-payment', claimId: claim.id }), /unresolved/);
  await assert.rejects(f.exec({ action: 'release-payment-preparation', claimId: claim.id,
    reason: 'Looked at wallet history' }), /wallet-history/);
  await f.exec({ action: 'release-payment-preparation', claimId: claim.id,
    confirmNoBroadcast: true, reason: 'Wallet history shows the request was rejected before broadcast' });
  const released = (await f.view()).claims[0];
  assert.equal(released.status, 'approved');
  assert.equal(released.paymentHistory[0].action, 'no-broadcast-confirmed');
});
test('Discord requires an exact owner preview, journals before send, and suppresses duplicates', async () => {
  let sends = 0, f;
  const delivery = { messageId: '333', messageUrl: 'https://discord.com/channels/111/222/333',
    announcedAt: new Date(epoch).toISOString() };
  const announcements = {
    check: async () => {},
    send: async (draft, pending) => {
      sends++;
      assert.equal(f.stored().campaigns[0].announcement.status, 'pending');
      assert.equal(pending.draft.posterUrl, draft.posterUrl);
      return delivery;
    },
    reconcile: async () => delivery,
  };
  f = await fixture({ announcements, siteUrl: 'https://site.example/DecentBusking/' });
  const c = await f.create(); await f.publish(c);
  const previewCommand = { action: 'preview-discord', campaignId: c.id,
    posterUrl: 'https://site.example/poster.png', sentence: 'Come hear the new album.' };
  await assert.rejects(f.exec(previewCommand, alice), /admin/);
  await assert.rejects(f.exec({ ...previewCommand, sentence: '@everyone join' }), /sentence/);
  await assert.rejects(f.exec({ ...previewCommand, sentence: 'First sentence. Second sentence.' }), /sentence/);
  const preview = (await f.exec(previewCommand)).announcementPreview;
  assert.equal(sends, 0);
  assert.match(preview.link, /\/DecentBusking\/\?promotion=/);
  await assert.rejects(f.exec({ action: 'send-discord', campaignId: c.id,
    preview: { ...preview, link: 'https://evil.example/' } }), /preview changed/);
  const sent = await f.exec({ action: 'send-discord', campaignId: c.id, preview });
  assert.equal(sent.campaigns[0].announcement.status, 'sent');
  assert.equal((await f.service.publicState()).campaigns[0].announcement.status, 'sent');
  assert.equal((await f.exec({ action: 'send-discord', campaignId: c.id, preview })).announcementDuplicate, true);
  assert.equal(sends, 1);
});
test('uncertain Discord sends recover their journal after restart instead of sending again', async () => {
  let sends = 0;
  const delivery = { messageId: '333', messageUrl: 'https://discord.com/channels/111/222/333',
    announcedAt: new Date(epoch).toISOString() };
  const announcements = { check: async () => {}, send: async () => { sends++; throw new Error('Timeout'); },
    reconcile: async pending => { assert.match(pending.marker, /^Promotion /); return delivery; } };
  const f = await fixture({ announcements, siteUrl: 'https://site.example/' });
  const c = await f.create(); await f.publish(c);
  const preview = (await f.exec({ action: 'preview-discord', campaignId: c.id,
    posterUrl: 'https://site.example/poster.png', sentence: 'See the offer.' })).announcementPreview;
  await assert.rejects(f.exec({ action: 'send-discord', campaignId: c.id, preview }), /uncertain/);
  assert.equal(f.stored().campaigns[0].announcement.status, 'pending');
  const { createPromotions } = await import('../discord-bot/promotions.js');
  const restarted = createPromotions({ ...f.cfg, restore: async () => f.stored() });
  const revision = (await restarted.execute(await f.body({ action: 'view' }), origin)).revision;
  const result = await restarted.execute(await f.body({ action: 'reconcile-discord', campaignId: c.id, revision }), origin);
  assert.equal(result.campaigns[0].announcement.status, 'sent');
  assert.equal(sends, 1);
});
test('Discord poster delivery disables mentions and obeys cooldown', async () => {
  const { createPromotionAnnouncements } = await import('../discord-bot/promotion-announcements.js');
  let cooldown = false, payload;
  const message = { id: '333', url: 'https://discord.com/channels/111/222/333', createdTimestamp: epoch,
    author: { id: 'bot' }, embeds: [{ footer: { text: 'Promotion ' + 'ab'.repeat(16) } }] };
  const channel = { guild: {}, isTextBased: () => true, permissionsFor: () => ({ has: () => true }),
    send: async value => { payload = value; return message; }, messages: { fetch: async () => new Map([['333', message]]) } };
  const client = { user: { id: 'bot' }, isReady: () => true, channels: { fetch: async () => channel } };
  const service = createPromotionAnnouncements({ getClient: () => client, channelId: '222', canAnnounce: () => !cooldown });
  const draft = { posterUrl: 'https://site.example/poster.png', sentence: 'See the offer.', link: 'https://site.example/?promotion=abc' };
  const pending = { marker: message.embeds[0].footer.text, createdAt: new Date(epoch).toISOString() };
  await service.send(draft, pending);
  assert.deepEqual(payload.allowedMentions, { parse: [], roles: [], users: [], repliedUser: false });
  assert.equal(payload.content, `${draft.sentence}\n${draft.link}`);
  assert.equal(payload.embeds[0].image.url, draft.posterUrl);
  assert.equal((await service.reconcile(pending)).messageId, '333');
  cooldown = true;
  await assert.rejects(service.send(draft, pending), /cooldown/);
});
test('durable storage serializes competing services and recovers reservations after restart', async t => {
  const fs = require('node:fs');
  const path = require('node:path');
  const { randomUUID } = require('node:crypto');
  const { initializePromotionStore, createPromotionStore } = await import('../discord-bot/promotions-store.js');
  const file = path.join(__dirname, `.promotions-${randomUUID()}.sqlite`);
  let remote = null;
  const checkpoint = { restore: async () => structuredClone(remote),
    getLatestSnapshotUri: () => 'ipfs://public-checkpoint',
    save: async value => { remote = structuredClone(value); return 'ipfs://public-checkpoint'; } };
  const opened = [];
  t.after(() => {
    for (const store of opened) store.close();
    for (const suffix of ['', '-wal', '-shm']) fs.rmSync(file + suffix, { force: true });
  });
  await assert.rejects(createPromotionStore({ file, checkpoint }));
  assert.equal(fs.existsSync(file), false);
  await initializePromotionStore({ file });
  await assert.rejects(initializePromotionStore({ file }), /exist/i);
  await assert.rejects(createPromotionStore({ file }), /Pinata/);
  const first = await createPromotionStore({ file, checkpoint });
  const second = await createPromotionStore({ file, checkpoint });
  opened.push(first, second);
  const a = await fixture({ restore: first.restore, save: first.save });
  const b = await fixture({ restore: second.restore, save: second.save });
  const c = await a.create(); await a.publish(c); await a.join(c, alice); await a.join(c, bob);
  const one = await a.claim(c, alice), two = await a.claim(c, bob);
  const revision = (await a.view()).revision;
  assert.equal((await b.view()).revision, revision);
  const results = await Promise.allSettled([
    a.service.execute(await a.body({ action: 'review', revision, claimId: one.id, decision: 'approved', reason: 'Reviewed' }), origin),
    b.service.execute(await b.body({ action: 'review', revision, claimId: two.id, decision: 'approved', reason: 'Reviewed' }), origin),
  ]);
  assert.equal(results.filter(result => result.status === 'fulfilled').length, 1);
  assert.match(results.find(result => result.status === 'rejected').reason.message, /changed|capacity/);
  const after = await b.view();
  assert.equal(after.claims.filter(claim => claim.status === 'approved').length, 1);
  assert.equal(after.campaigns[0].remainingAwards, 0);
  const restartedStore = await createPromotionStore({ file, checkpoint });
  opened.push(restartedStore);
  const restarted = await fixture({ restore: restartedStore.restore, save: restartedStore.save });
  assert.equal((await restarted.view()).claims.filter(claim => claim.status === 'approved').length, 1);
  assert.equal(remote.claims.filter(c => c.status === 'approved').length, 1);
  assert.ok(JSON.stringify(remote).includes(alice.address.toLowerCase()));
  assert.ok(JSON.stringify(remote).includes('Catalog and approved delivery proof'));
});
test('HTTP public listing includes claimant data without signing; mutations still require allowed origin', async () => {
  const http = require('node:http');
  const { createWorkerRequestHandler } = await import('../discord-bot/ipfs-worker.js');
  const f = await fixture(); const c = await f.create(); await f.publish(c); await f.join(c); await f.claim(c);
  const server = http.createServer(createWorkerRequestHandler({ ownerWallet: owner.address, allowedOrigins: [origin], promotions: f.service }));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const url = `http://127.0.0.1:${server.address().port}/api/promotions`;
    const result = await fetch(url);
    assert.equal(result.headers.get('cache-control'), 'no-store');
    assert.equal((await result.json()).claims[0].wallet, alice.address.toLowerCase());
    const denied = await fetch(url, { method: 'POST', headers: { origin: 'https://evil.example', 'Content-Type': 'application/json' },
      body: JSON.stringify(await f.body({ action: 'view' })) });
    assert.equal(denied.status, 400);
    const allowed = await fetch(url, { method: 'POST', headers: { origin, 'Content-Type': 'application/json' },
      body: JSON.stringify(await f.body({ action: 'view' }, bob)) });
    assert.equal(allowed.status, 200);
    assert.equal((await allowed.json()).claims[0].wallet, alice.address.toLowerCase());
    server.removeAllListeners('request');
    server.on('request', createWorkerRequestHandler({ ownerWallet: owner.address, allowedOrigins: [origin] }));
    const unavailable = await fetch(url);
    assert.equal(unavailable.status, 400);
    assert.match((await unavailable.json()).error, /Promotions unavailable/);
  } finally { await new Promise(resolve => server.close(resolve)); }
});

test('musician pilot is $150 / six conversions with four explicit legs and all-or-nothing playlist evidence', async () => {
  const musicians = Array.from({ length: 7 }, () => Wallet.createRandom());
  const playlist = musicians.map((wallet, index) => ({ trackId: `track-${index}`, title: `Minted ${index}`,
    mintStatus: 'minted', tokenId: String(index + 1), mintRecipient: wallet.address }));
  const f = await fixture({ readPlaylist: () => playlist });
  const campaignInput = input({ template: 'musician-referral', title: 'First musician referral pilot',
    rewardUnits: '25000000', budgetUnits: '150000000', maxAwards: 6,
    endsAt: '2026-11-13T18:00:00Z', claimDeadline: '2026-11-20T18:00:00Z' });
  await assert.rejects(f.create(input({ template: 'musician-referral' })), /exact multiple|must match the breakdown/);
  const c = await f.create(campaignInput);
  assert.equal(c.rewardUnits, '25000000');
  assert.equal(BigInt(c.rewardUnits) * BigInt(c.maxAwards), 150000000n);
  f.setBalance(150000000n);
  await f.publish(c); await f.join(c, alice);
  for (const [index, musician] of musicians.slice(0, 6).entries()) {
    await f.exec({ action: 'join', campaignId: c.id, referrer: alice.address, trackId: `track-${index}`,
      acceptTerms: true, termsVersion: c.version }, musician);
    for (let vote = 0; vote < 10; vote++) {
      const playId = `song-${index}-${vote}`;
      await f.exec({ action: 'vote', campaignId: c.id, playId, subjectWallet: musician.address,
        voterId: `browser_${index}_${vote}_000000`, vote: 1 }, musician);
    }
    if (index === 0) {
      const missing = structuredClone(musicians[1]);
      void missing;
      const view = (await f.view(alice)).participantStats[0];
      const progress = view.referred.find(item => item.wallet === musician.address.toLowerCase());
      assert.equal(progress.voteProgress, 10);
      assert.equal(progress.trackState, 'minted');
      const musicianStats = (await f.view(musician)).participantStats[0];
      assert.equal(musicianStats.maxEarningsUnits, '65000000');
    }
    const claim = (await f.exec({ action: 'claim', campaignId: c.id, musicianWallet: musician.address,
      evidence: `Playlist mint token ${index + 1}` }, alice)).claims.find(item => item.subjectWallet === musician.address.toLowerCase());
    assert.deepEqual(claim.legs.map(leg => [leg.id, leg.amountUnits, leg.status]), [
      ['referrer', '10000000', 'pending'], ['musician', '5000000', 'pending'],
      ['dbusk-top10', '5000000', 'funding-needed'], ['dbusk-playback', '5000000', 'funding-needed'],
    ]);
    assert.equal(claim.qualification.playIds.length, 10);
  }
  assert.equal(f.stored().claims.length, 6);
  assert.equal(f.stored().claims.reduce((sum, claim) => sum + BigInt(claim.amountUnits), 0n), 150000000n);
  await assert.rejects(f.join(c, musicians[6], alice.address), /not accepting/);
});

test('musician conversion rejects nine votes, an unminted track and duplicate play IDs', async () => {
  const musician = Wallet.createRandom();
  const f = await fixture({ readPlaylist: () => [{ trackId: 'track', title: 'No mint', mintStatus: 'requested',
    tokenId: '9', mintRecipient: musician.address }] });
  const c = await f.create(input({ template: 'musician-referral', rewardUnits: '25000000',
    budgetUnits: '150000000', maxAwards: 6 }));
  f.setBalance(150000000n); await f.publish(c); await f.join(c, alice);
  await f.exec({ action: 'join', campaignId: c.id, referrer: alice.address, trackId: 'track',
    acceptTerms: true, termsVersion: c.version }, musician);
  await f.join(c, bob);
  await assert.rejects(f.exec({ action: 'vote', campaignId: c.id, playId: 'forged-for-musician',
    subjectWallet: musician.address, voterId: 'browser-forged-00000000', vote: 1 }, bob),
    /own wallet/);
  for (let index = 0; index < 9; index++) await f.exec({ action: 'vote', campaignId: c.id,
    playId: `song-${index}`, subjectWallet: musician.address, voterId: `browser-nine-${index}-0000`, vote: 1 }, musician);
  await f.exec({ action: 'vote', campaignId: c.id, playId: 'song-8', subjectWallet: musician.address,
    voterId: 'browser-nine-8-0000', vote: -1 }, musician);
  assert.equal(f.stored().votes.length, 9);
  await assert.rejects(f.exec({ action: 'claim', campaignId: c.id, musicianWallet: musician.address, evidence: 'pilot' }, alice), /9\/10/);
  await f.exec({ action: 'vote', campaignId: c.id, playId: 'song-9', subjectWallet: musician.address,
    voterId: 'browser-ten-00000000', vote: 1 }, musician);
  await assert.rejects(f.exec({ action: 'claim', campaignId: c.id, musicianWallet: musician.address, evidence: 'pilot' }, alice), /minted track/);
});

test('musician referrer curation, participant correction, and explicit immutable amendments persist', async () => {
  const musician = Wallet.createRandom();
  const f = await fixture({ readPlaylist: () => [{ trackId: 'track', title: 'Minted', mintStatus: 'minted',
    tokenId: '9', mintRecipient: musician.address }] });
  const c = await f.create(input({ template: 'musician-referral', rewardUnits: '25000000',
    budgetUnits: '150000000', maxAwards: 6, endsAt: '2026-11-13T18:00:00Z', claimDeadline: '2026-11-20T18:00:00Z' }));
  await f.exec({ action: 'curate-referrer', campaignId: c.id, referrer: alice.address, reason: 'Steward pilot outreach' });
  f.setBalance(250000000n); await f.publish(c); await f.join(c, alice); await f.join(c, musician);
  await f.exec({ action: 'correct-my-attribution', campaignId: c.id, referrer: alice.address,
    reason: 'I followed the curated invite before registration' }, musician);
  await f.exec({ action: 'correct-my-attribution', campaignId: c.id, referrer: alice.address,
    trackId: 'track', reason: 'Attach the first submitted track after upload' }, musician);
  assert.equal((await f.view()).members.find(m => m.wallet === musician.address.toLowerCase()).referrer, alice.address.toLowerCase());
  assert.deepEqual((await f.view()).members.find(m => m.wallet === musician.address.toLowerCase()).uploadTrackIds, ['track']);
  const corrected = await f.exec({ action: 'amend', campaignId: c.id, budgetIncreaseUnits: '25000000',
    endsAt: '2026-11-20T18:00:00Z', claimDeadline: '2026-11-27T18:00:00Z', reason: 'One explicit steward-approved top-up and extension' });
  const amended = corrected.campaigns.find(item => item.id === c.id);
  assert.equal(amended.budgetUnits, '175000000');
  assert.equal(amended.amendments.length, 1);
  assert.equal(amended.amendments[0].before.endsAt, c.endsAt);
  assert.equal(amended.amendments[0].after.endsAt, '2026-11-20T18:00:00.000Z');
  await assert.rejects(f.exec({ action: 'amend', campaignId: c.id, budgetIncreaseUnits: '0',
    endsAt: '2026-11-10T18:00:00Z', claimDeadline: amended.claimDeadline, reason: 'Silent shortening' }), /only extend/);
});

test('musician attribution freezes once that conversion has a submitted claim', async () => {
  const musician = Wallet.createRandom();
  const f = await fixture({ readPlaylist: () => [{ trackId: 'track', title: 'Track', mintStatus: 'minted',
    tokenId: '9', mintRecipient: musician.address }] });
  const c = await f.create(input({ template: 'musician-referral', rewardUnits: '25000000',
    budgetUnits: '150000000', maxAwards: 6 }));
  f.setBalance(150000000n); await f.publish(c); await f.join(c, alice); await f.join(c, bob);
  await f.exec({ action: 'join', campaignId: c.id, referrer: alice.address, trackId: 'track',
    acceptTerms: true, termsVersion: c.version }, musician);
  for (let index = 0; index < 10; index++) await f.exec({ action: 'vote', campaignId: c.id,
    playId: `freeze-${index}`, subjectWallet: musician.address,
    voterId: `freeze-browser-${index}-0000`, vote: 1 }, musician);
  await f.exec({ action: 'claim', campaignId: c.id, musicianWallet: musician.address,
    evidence: 'Mint and ten votes' }, alice);
  await assert.rejects(f.exec({ action: 'correct-my-attribution', campaignId: c.id, referrer: bob.address,
    reason: 'Cannot redirect a submitted conversion' }, musician), /already has a claim/);
});

test('pilot amendment checks every other campaign commitment on the same promotional fund', async () => {
  const f = await fixture();
  const pilot = await f.create(input({ template: 'musician-referral', rewardUnits: '25000000',
    budgetUnits: '150000000', maxAwards: 6 }));
  const other = await f.create(input({ template: 'album', rewardUnits: '10000000',
    budgetUnits: '50000000', maxAwards: 5, fund: f.shared.REFERRALS_FUND }));
  f.setBalance(200000000n);
  await f.publish(pilot); await f.publish(other);
  f.setBalance(175000000n);
  await assert.rejects(f.exec({ action: 'amend', campaignId: pilot.id, budgetIncreaseUnits: '25000000',
    endsAt: '2026-11-07T18:00:00Z', claimDeadline: '2026-11-14T18:00:00Z',
    reason: 'Cannot overcommit the shared fund' }), /other campaign commitments/);
});
test('Run Campaign saves and publishes a funded referral campaign in one signed command', async () => {
  const f = await fixture({ readSupporterInventory: async () => ({ erc1155: true, balanceUnits: 11n }) });
  const pilot = input({ template: 'musician-referral', title: 'Jose', rewardUnits: '25000000',
    budgetUnits: '150000000', maxAwards: 6, fund: 'dbusk-promotionals', curatedReferrers: [alice.address],
    settlementVersion: f.shared.REFERRAL_SETTLEMENT_VERSION, supporterRewards: [f.shared.SUPPORTER_REWARD] });
  await assert.rejects(f.exec({ action: 'run', campaign: { ...pilot, settlementVersion: undefined } }), /Update the calendar editor/);
  f.setBalance(149999999n);
  await assert.rejects(f.exec({ action: 'run', campaign: pilot }), /Fund balance cannot cover/);
  assert.equal((await f.service.publicState()).campaigns.length, 0);
  f.setBalance(150000000n);
  const [campaign] = (await f.exec({ action: 'run', campaign: pilot })).campaigns;
  assert.equal(campaign.status, 'published');
  assert.equal(campaign.title, 'Jose Referral Campaign');
  assert.equal(campaign.fund, 'dbusk-referrals');
  assert.deepEqual(campaign.curatedReferrers, [alice.address.toLowerCase()]);
  await assert.rejects(f.exec({ action: 'run', campaign: pilot }), /Fund balance cannot cover/);
  await assert.rejects(f.exec({ action: 'run', campaign: input() }), /new musician referral campaign/);
});

test('Run Campaign accepts a custom budget, leg breakdown, vote count and referrer names', async () => {
  const f = await fixture({ readSupporterInventory: async () => ({ erc1155: true, balanceUnits: 11n }) });
  const legAmounts = { referrer: '20000000', musician: '10000000', 'dbusk-top10': '0', 'dbusk-playback': '10000000' };
  const custom = input({ template: 'musician-referral', title: 'Spring', rewardUnits: '40000000',
    budgetUnits: '200000000', maxAwards: 5, legAmounts, requiredVotes: 5,
    curatedReferrers: [alice.address], curatedReferrerNames: { [alice.address]: 'Alice', [bob.address]: 'Not curated' },
    settlementVersion: f.shared.REFERRAL_SETTLEMENT_VERSION, supporterRewards: [f.shared.SUPPORTER_REWARD] });
  await assert.rejects(f.exec({ action: 'run', campaign: { ...custom, budgetUnits: '210000000' } }), /exact multiple/);
  await assert.rejects(f.exec({ action: 'run', campaign: { ...custom, maxAwards: 6 } }), /must match the breakdown/);
  await assert.rejects(f.exec({ action: 'run', campaign: { ...custom, legAmounts: { ...legAmounts, referrer: '0' }, rewardUnits: '20000000', maxAwards: 10 } }), /referrer reward/);
  f.setBalance(200000000n);
  const [campaign] = (await f.exec({ action: 'run', campaign: custom })).campaigns;
  assert.equal(campaign.status, 'published');
  assert.deepEqual(campaign.legAmounts, legAmounts);
  assert.equal(campaign.requiredVotes, 5);
  assert.equal(campaign.maxAwards, 5);
  assert.deepEqual(campaign.curatedReferrerNames, { [alice.address.toLowerCase()]: 'Alice' });
  const profile = (await f.service.publicState()).participantProfiles.find(item => item.wallet === alice.address.toLowerCase());
  assert.equal(profile.invited, true);
  assert.equal(profile.registered, false);
  assert.equal(profile.maxEarningsUnits, '100000000');
  assert.equal(profile.requiredVotes, 5);
});
test('inviters are recorded once, reject self and loops, and survive restart; admin corrections are audited', async () => {
  const f = await fixture();
  const set = (who, referrer) => f.exec({ action: 'set-inviter', referrer: referrer.address, source: 'vote' }, who);
  await assert.rejects(set(alice, alice), /yourself/);
  await set(alice, bob);
  await assert.rejects(set(alice, carol), /already recorded/);
  await set(bob, carol);
  await assert.rejects(set(carol, alice), /loop/);
  let state = await f.service.publicState();
  assert.deepEqual(state.inviters.map(i => [i.wallet, i.referrer, i.source]), [
    [alice.address.toLowerCase(), bob.address.toLowerCase(), 'vote'],
    [bob.address.toLowerCase(), carol.address.toLowerCase(), 'vote']]);
  await assert.rejects(f.exec({ action: 'correct-inviter', wallet: alice.address, referrer: dave.address, reason: 'x' }, bob), /Only the configured admin/);
  await assert.rejects(f.exec({ action: 'correct-inviter', wallet: carol.address, referrer: alice.address, reason: 'loop' }), /loop/);
  await f.exec({ action: 'correct-inviter', wallet: alice.address, referrer: dave.address, reason: 'Met at the open mic' });
  const { createPromotions } = await import('../discord-bot/promotions.js');
  state = await createPromotions({ ...f.cfg, restore: async () => f.stored() }).publicState();
  assert.equal(state.inviters[0].referrer, dave.address.toLowerCase());
  assert.equal(state.inviters[0].history[0].from, bob.address.toLowerCase());
  const { validatePromotionCheckpoint } = await import('../discord-bot/promotions.js');
  const looped = structuredClone(f.stored());
  looped.inviters[1].referrer = alice.address.toLowerCase();
  looped.inviters.push({ wallet: dave.address.toLowerCase(), referrer: bob.address.toLowerCase(), at: looped.inviters[0].at, source: 'vote', history: [] });
  assert.throws(() => validatePromotionCheckpoint(looped), /Invalid promotions checkpoint/);
});
test('a referred campaign join also records the app-level inviter', async () => {
  const f = await fixture();
  const c = await f.create(); await f.publish(c);
  await f.join(c, bob);
  await f.join(c, alice, bob.address);
  assert.deepEqual((await f.service.publicState()).inviters.map(i => [i.wallet, i.referrer, i.source]),
    [[alice.address.toLowerCase(), bob.address.toLowerCase(), 'join']]);
});

test('existing musicians can join with their minted song but cannot replace their recorded inviter', async () => {
  const f = await fixture({ readPlaylist: () => [{ trackId: 'earlier-upload', mintStatus: 'minted',
    tokenId: '71', title: 'Earlier song', mintRecipient: bob.address }] });
  const c = await f.create(input({ template: 'musician-referral', rewardUnits: '25000000',
    budgetUnits: '150000000', maxAwards: 6, curatedReferrers: [alice.address, carol.address] }));
  f.setBalance(150000000n);
  await f.publish(c);
  await f.join(c, alice);
  await f.exec({ action: 'set-inviter', referrer: alice.address, source: 'profile' }, bob);
  await assert.rejects(f.join(c, bob, carol.address), /recorded inviter/);
  await f.join(c, bob, alice.address);
  const member = (await f.view()).members.find(item => item.wallet === bob.address.toLowerCase());
  assert.deepEqual(member.uploadTrackIds, ['earlier-upload']);
  await assert.rejects(f.exec({ action: 'correct-my-attribution', campaignId: c.id,
    referrer: carol.address, reason: 'Attempt to replace the existing inviter' }, bob), /recorded inviter/);
  assert.equal((await f.service.publicState()).inviters.length, 1);
});

test('wallet-pass radio votes count toward joined musician campaigns with the signed-vote rules', async () => {
  const musician = Wallet.createRandom();
  const f = await fixture({ readPlaylist: () => [{ trackId: 'track', mintStatus: 'minted', tokenId: '1', mintRecipient: musician.address }] });
  const c = await f.create(input({ template: 'musician-referral', rewardUnits: '25000000', budgetUnits: '150000000', maxAwards: 6 }));
  f.setBalance(150000000n); await f.publish(c); await f.join(c, alice);
  await f.exec({ action: 'join', campaignId: c.id, referrer: alice.address, trackId: 'track', acceptTerms: true, termsVersion: c.version }, musician);
  const voterId = 'browser-musician-0000';
  assert.deepEqual(await f.service.recordRadioVote({ wallet: bob.address, voterId: 'browser-bob-00000000', playId: 'song-0' }), []);
  assert.equal((await f.service.recordRadioVote({ wallet: musician.address, voterId, playId: 'song-0', duplicate: true }))[0].outcome, 'stale');
  const [first] = await f.service.recordRadioVote({ wallet: musician.address, voterId, playId: 'song-1' });
  assert.deepEqual([first.outcome, first.progress, first.required], ['counted', 1, 10]);
  assert.equal((await f.service.recordRadioVote({ wallet: musician.address, voterId, playId: 'song-1', duplicate: true }))[0].outcome, 'already');
  await f.join(c, carol);
  assert.equal((await f.service.recordRadioVote({ wallet: carol.address, voterId, playId: 'song-2' }))[0].outcome, 'other-wallet');
  assert.deepEqual(f.stored().votes.map(v => [v.wallet, v.subjectWallet, v.playId]), [[musician.address.toLowerCase(), musician.address.toLowerCase(), 'song-1']]);
});

test('a whitelisted referrer sees invited musicians on radar; their first signed vote enrolls them and qualification files the claim', async () => {
  const musician = Wallet.createRandom();
  const f = await fixture({ readPlaylist: () => [{ trackId: 'track', title: 'Minted', mintStatus: 'minted', tokenId: '1', mintRecipient: musician.address }] });
  const c = await f.create(input({ template: 'musician-referral', rewardUnits: '25000000', budgetUnits: '150000000', maxAwards: 6,
    curatedReferrers: [alice.address] }));
  f.setBalance(150000000n); await f.publish(c);
  await f.exec({ action: 'set-inviter', referrer: alice.address, source: 'link' }, musician);
  const radar = (await f.service.publicState()).participantProfiles.find(p => p.wallet === alice.address.toLowerCase());
  assert.deepEqual(radar.referred.map(r => [r.wallet, r.radar, r.trackState]),
    [[musician.address.toLowerCase(), true, 'minted']]);
  const voterId = 'browser-musician-0000';
  for (let vote = 0; vote < 10; vote++) {
    const [result] = await f.service.recordRadioVote({ wallet: musician.address, voterId, playId: `song-${vote}` });
    assert.equal(result.outcome, 'counted');
  }
  const stored = f.stored();
  assert.deepEqual(stored.members.map(m => [m.wallet, m.referrer, m.enrollment]), [
    [alice.address.toLowerCase(), '', 'whitelisted-referrer'],
    [musician.address.toLowerCase(), alice.address.toLowerCase(), 'invited-musician']]);
  assert.deepEqual(stored.claims.map(claim => [claim.wallet, claim.subjectWallet, claim.status]),
    [[alice.address.toLowerCase(), musician.address.toLowerCase(), 'submitted']]);
  const card = (await f.service.publicState()).participantProfiles.find(p => p.wallet === alice.address.toLowerCase());
  assert.deepEqual(card.referred.filter(r => !r.self).map(r => [r.wallet, r.voteProgress, !!r.radar]), [[musician.address.toLowerCase(), 10, false]]);
});

test('ETH campaigns fund, reserve gifts and reconcile native gift payouts separately from USDC', async () => {
  const musician = Wallet.createRandom();
  const playlist = [{ trackId: 'eth-track', title: 'Minted', mintStatus: 'minted', tokenId: '9', mintRecipient: musician.address }];
  const balances = { usdc: 0n, eth: 0n };
  const assets = [];
  const f = await fixture({ readPlaylist: () => playlist,
    readFunding: async (slug, asset) => { assets.push(asset); return balances[asset]; } });
  const wei = '1000000000000000';
  const legAmounts = { referrer: wei, musician: wei, 'dbusk-top10': '0', 'dbusk-playback': '0' };
  const gifts = [{ trigger: 'participation', amountUnits: wei, supporter: false },
    { trigger: 'top', amountUnits: '3000000000000000', supporter: true }];
  const pilot = input({ template: 'musician-referral', title: 'Ether', asset: 'eth', legAmounts, requiredVotes: 1,
    rewardUnits: '2000000000000000', budgetUnits: '4000000000000000', maxAwards: 2, gifts,
    curatedReferrers: [alice.address, bob.address] });
  await assert.rejects(f.create({ ...pilot, asset: 'doge' }), /USDC or ETH/);
  await assert.rejects(f.create({ ...pilot, gifts: [...gifts, gifts[0]] }), /one entry per trigger/);
  const campaign = await f.create(pilot);
  // Budget 0.004 + participation 2 × 0.001 + top 0.003 = 0.009 ETH; USDC balance never counts.
  balances.usdc = 10n ** 30n; balances.eth = 8999999999999999n;
  await assert.rejects(f.publish(campaign), /cannot cover campaign budgets and gifts/);
  assert.equal(assets.at(-1), 'eth');
  balances.eth = 9000000000000000n;
  const [published] = (await f.publish(campaign)).campaigns;
  assert.equal(published.asset, 'eth');
  assert.equal(published.giftReserveUnits, '5000000000000000');
  await f.join(campaign, alice);
  await f.exec({ action: 'join', campaignId: campaign.id, referrer: alice.address, trackId: 'eth-track',
    acceptTerms: true, termsVersion: campaign.version }, musician);
  await f.exec({ action: 'vote', campaignId: campaign.id, playId: 'eth-song', subjectWallet: musician.address,
    voterId: 'browser-eth-000000000', vote: 1 }, musician);
  const conversion = (await f.exec({ action: 'claim', campaignId: campaign.id, musicianWallet: musician.address,
    evidence: 'Minted playlist evidence' }, alice)).claims[0];
  await f.exec({ action: 'review', claimId: conversion.id, decision: 'approved', reason: 'Verified' });
  await assert.rejects(f.exec({ action: 'award-gifts', campaignId: campaign.id }), /fills or its claim window closes/);
  f.setTime(Date.parse(campaign.claimDeadline) + 1);
  const awarded = (await f.exec({ action: 'award-gifts', campaignId: campaign.id })).campaigns[0];
  assert.deepEqual(awarded.giftAwards.map(a => [a.id, a.wallet, a.amountUnits, a.status]), [
    ['gift-participation', alice.address.toLowerCase(), wei, 'approved'],
    ['gift-top', alice.address.toLowerCase(), '3000000000000000', 'approved']]);
  assert.equal(awarded.giftReserveUnits, '4000000000000000');
  assert.ok(awarded.supporterToken.eligibleWallets.includes(alice.address.toLowerCase()));
  await assert.rejects(f.exec({ action: 'award-gifts', campaignId: campaign.id }), /already awarded/);
  const pendingCommand = { campaignId: campaign.id, giftId: 'gift-participation', wallet: alice.address };
  await f.exec({ action: 'prepare-gift', ...pendingCommand });
  await assert.rejects(f.exec({ action: 'release-gift-preparation', ...pendingCommand,
    confirmNoBroadcast: true }), /Wallet-history review reason/);
  const released = (await f.exec({ action: 'release-gift-preparation', ...pendingCommand,
    confirmNoBroadcast: true, reason: 'Wallet history confirms no broadcast' })).campaigns[0];
  assert.equal(released.giftAwards.find(a => a.id === 'gift-participation').status, 'approved');
  assert.equal(released.giftAwards.find(a => a.id === 'gift-participation').paymentHistory[0].reason,
    'Wallet history confirms no broadcast');
  const giftCommand = { campaignId: campaign.id, giftId: 'gift-top', wallet: alice.address };
  await f.exec({ action: 'prepare-gift', ...giftCommand });
  const iface = new Interface(['event PayrollPaid(bytes32 indexed fundId,address indexed asset,address indexed recipient,uint256 amount,bytes32 workReference,bytes32 repositoryIdHash,bytes32 contributorIdHash,string metadataUri,bytes32 metadataHash)']);
  const reference = id(f.shared.promotionWorkReference({ campaignId: campaign.id, wallet: alice.address }, 'gift-top'));
  const usdcPayout = iface.encodeEventLog('PayrollPaid', [id(f.shared.REFERRALS_FUND), f.shared.PROMOTIONS_USDC,
    alice.address, 3000000000000000n, reference, id('repo'), id('alice'), '', ZeroHash]);
  f.setReceipt({ status: 1, to: routerAddress, blockNumber: 99, logs: [{ ...usdcPayout, address: routerAddress }] });
  await assert.rejects(f.exec({ action: 'reconcile-gift', ...giftCommand, txHash }), /ETH transfer proofs/);
  const ethPayout = iface.encodeEventLog('PayrollPaid', [id(f.shared.REFERRALS_FUND), f.shared.PROMOTIONS_ETH,
    alice.address, 3000000000000000n, reference, id('repo'), id('alice'), '', ZeroHash]);
  f.setReceipt({ status: 1, to: routerAddress, blockNumber: 99, logs: [{ ...ethPayout, address: routerAddress }] });
  const paid = (await f.exec({ action: 'reconcile-gift', ...giftCommand, txHash })).campaigns[0];
  assert.equal(paid.giftAwards.find(a => a.id === 'gift-top').status, 'paid');
  assert.equal(paid.giftPaidUnits, '3000000000000000');
  const profile = (await f.service.publicState()).participantProfiles.find(p => p.wallet === alice.address.toLowerCase());
  assert.equal(profile.asset, 'eth');
  assert.equal(profile.giftAwards.length, 2);
});

test('earned Supporter tokens queue for admin delivery and settle only on an exact canonical transfer', async () => {
  const musician = Wallet.createRandom();
  const playlist = [{ trackId: 'sup-track', title: 'Minted', mintStatus: 'minted', tokenId: '9', mintRecipient: musician.address }];
  const f = await fixture({ readPlaylist: () => playlist });
  const { SUPPORTER_REWARD, SUPPORTER_REWARD_ABI, supporterRewardQueue } = f.shared;
  const legAmounts = { referrer: '1000000', musician: '1000000', 'dbusk-top10': '0', 'dbusk-playback': '0' };
  const pilot = input({ template: 'musician-referral', title: 'Supporters', legAmounts, requiredVotes: 1,
    rewardUnits: '2000000', budgetUnits: '2000000', maxAwards: 1,
    gifts: [{ trigger: 'top', amountUnits: '0', supporter: true }], curatedReferrers: [alice.address, bob.address] });
  const campaign = await f.create(pilot);
  await f.publish(campaign);
  await f.join(campaign, alice);
  await f.exec({ action: 'join', campaignId: campaign.id, referrer: alice.address, trackId: 'sup-track',
    acceptTerms: true, termsVersion: campaign.version }, musician);
  await f.exec({ action: 'vote', campaignId: campaign.id, playId: 'sup-song', subjectWallet: musician.address,
    voterId: 'browser-sup-000000000', vote: 1 }, musician);
  const conversion = (await f.exec({ action: 'claim', campaignId: campaign.id, musicianWallet: musician.address,
    evidence: 'Minted playlist evidence' }, alice)).claims[0];
  await f.exec({ action: 'review', claimId: conversion.id, decision: 'approved', reason: 'Verified' });
  assert.equal(supporterRewardQueue((await f.service.publicState()).campaigns).length, 0,
    'top-referrer gifts are not owed until the winners are finalized');
  const awarded = (await f.exec({ action: 'award-gifts', campaignId: campaign.id })).campaigns[0];
  assert.equal(awarded.supporterToken.status, 'payroll-queue');
  assert.deepEqual(supporterRewardQueue([awarded]).map(item => [item.wallet, item.status]),
    [[alice.address.toLowerCase(), 'owed']]);

  const target = { campaignId: campaign.id, wallet: alice.address };
  await assert.rejects(f.exec({ action: 'prepare-supporter', campaignId: campaign.id, wallet: bob.address }), /No Supporter token is owed/);
  await assert.rejects(f.exec({ action: 'prepare-supporter', ...target }, alice), /Only the configured admin/);
  await f.exec({ action: 'prepare-supporter', ...target });
  await assert.rejects(f.exec({ action: 'prepare-supporter', ...target }), /already pending or delivered/);
  await assert.rejects(f.exec({ action: 'release-supporter-preparation', ...target, confirmNoBroadcast: true }), /review reason/);
  const released = (await f.exec({ action: 'release-supporter-preparation', ...target, confirmNoBroadcast: true,
    reason: 'Wallet history shows no transfer' })).campaigns[0];
  assert.equal(supporterRewardQueue([released])[0].status, 'owed');

  await f.exec({ action: 'prepare-supporter', ...target });
  const iface = new Interface(SUPPORTER_REWARD_ABI);
  const transfer = (to, tokenId, value, from = owner.address) => ({ address: SUPPORTER_REWARD.contract,
    ...iface.encodeEventLog('TransferSingle', [owner.address, from, to, tokenId, value]) });
  const exact = transfer(alice.address, 75n, 1n);
  f.setReceipt({ status: 1, to: routerAddress, blockNumber: 99, logs: [exact] });
  await assert.rejects(f.exec({ action: 'reconcile-supporter', ...target, txHash }), /Wrong Supporter transfer target/);
  for (const log of [transfer(bob.address, 75n, 1n), transfer(alice.address, 74n, 1n), transfer(alice.address, 75n, 2n),
    transfer(alice.address, 75n, 1n, bob.address)]) {
    f.setReceipt({ status: 1, to: SUPPORTER_REWARD.contract, blockNumber: 99, logs: [log] });
    await assert.rejects(f.exec({ action: 'reconcile-supporter', ...target, txHash }), /Missing a transfer of exactly 1 Supporter #75/);
  }
  const revertHash = '0x' + 'cd'.repeat(32);
  f.setReceipt({ status: 0, to: SUPPORTER_REWARD.contract, blockNumber: 99, logs: [] });
  f.setTransaction({ to: SUPPORTER_REWARD.contract, from: owner.address, value: 0n,
    data: iface.encodeFunctionData('safeTransferFrom', [owner.address, alice.address, 75n, 1n, '0x']) });
  const reverted = (await f.exec({ action: 'reconcile-supporter', ...target, txHash: revertHash })).campaigns[0];
  assert.equal(reverted.supporterToken.deliveries[0].lastRevertedHash, revertHash);
  assert.equal(supporterRewardQueue([reverted])[0].status, 'owed');

  await f.exec({ action: 'prepare-supporter', ...target });
  f.setReceipt(null);
  const pending = (await f.exec({ action: 'reconcile-supporter', ...target, txHash })).campaigns[0];
  assert.equal(supporterRewardQueue([pending])[0].txHash, txHash);
  f.setReceipt({ status: 1, to: SUPPORTER_REWARD.contract, blockNumber: 99, logs: [exact] });
  const delivered = (await f.exec({ action: 'reconcile-supporter', ...target, txHash })).campaigns[0];
  assert.equal(supporterRewardQueue([delivered])[0].status, 'delivered');
  await assert.rejects(f.exec({ action: 'reconcile-supporter', ...target, txHash }), /does not need transfer reconciliation/);
  await assert.rejects(f.exec({ action: 'reconcile', claimId: conversion.id, legId: 'referrer', txHash }), /already assigned/);
  const profile = (await f.service.publicState()).participantProfiles.find(p => p.wallet === alice.address.toLowerCase());
  assert.equal(profile.supporterToken.delivery, 'delivered');
  const restarted = (await import('../discord-bot/promotions.js')).createPromotions(f.cfg);
  assert.equal(supporterRewardQueue((await restarted.publicState()).campaigns)[0].status, 'delivered');
});

test('Supporter deliveries released from the shared NFT escrow settle only with the exact Released event', async () => {
  const escrowAddress = '0x' + '5e'.repeat(20);
  const musician = Wallet.createRandom();
  const playlist = [{ trackId: 'esc-track', title: 'Minted', mintStatus: 'minted', tokenId: '9', mintRecipient: musician.address }];
  const f = await fixture({ readPlaylist: () => playlist, nftEscrow: { address: escrowAddress, version: 'reward-nft-escrow-v1' } });
  const { SUPPORTER_REWARD, SUPPORTER_REWARD_ABI, supporterRewardQueue } = f.shared;
  const { NFT_ESCROW_ABI, nftEscrowLabel, supporterWorkLabel } = await import('../js/nft-escrow.mjs');
  assert.equal((await f.service.publicState()).features.nftEscrow, 'reward-nft-escrow-v1');
  const legAmounts = { referrer: '1000000', musician: '1000000', 'dbusk-top10': '0', 'dbusk-playback': '0' };
  const campaign = await f.create(input({ template: 'musician-referral', title: 'Escrowed', legAmounts, requiredVotes: 1,
    rewardUnits: '2000000', budgetUnits: '2000000', maxAwards: 1,
    gifts: [{ trigger: 'top', amountUnits: '0', supporter: true }], curatedReferrers: [alice.address] }));
  await f.publish(campaign);
  await f.join(campaign, alice);
  await f.exec({ action: 'join', campaignId: campaign.id, referrer: alice.address, trackId: 'esc-track',
    acceptTerms: true, termsVersion: campaign.version }, musician);
  await f.exec({ action: 'vote', campaignId: campaign.id, playId: 'esc-song', subjectWallet: musician.address,
    voterId: 'browser-esc-000000000', vote: 1 }, musician);
  const conversion = (await f.exec({ action: 'claim', campaignId: campaign.id, musicianWallet: musician.address,
    evidence: 'Minted playlist evidence' }, alice)).claims[0];
  await f.exec({ action: 'review', claimId: conversion.id, decision: 'approved', reason: 'Verified' });
  await f.exec({ action: 'award-gifts', campaignId: campaign.id });
  const target = { campaignId: campaign.id, wallet: alice.address };
  await f.exec({ action: 'prepare-supporter', ...target });

  const token = new Interface(SUPPORTER_REWARD_ABI), escrow = new Interface(NFT_ESCROW_ABI);
  const escrowId = id(nftEscrowLabel('campaign', campaign.id));
  const workRef = id(supporterWorkLabel(campaign.id, alice.address, `${SUPPORTER_REWARD.contract}:75`));
  const moved = { address: SUPPORTER_REWARD.contract,
    ...token.encodeEventLog('TransferSingle', [escrowAddress, escrowAddress, alice.address, 75n, 1n]) };
  const released = ref => ({ address: escrowAddress,
    ...escrow.encodeEventLog('Released', [escrowId, SUPPORTER_REWARD.contract, 75n, alice.address, 1n, ref]) });
  for (const logs of [[moved], [moved, released(id('other-work'))], [released(workRef)]]) {
    f.setReceipt({ status: 1, to: escrowAddress, blockNumber: 99, logs });
    await assert.rejects(f.exec({ action: 'reconcile-supporter', ...target, txHash }), /from the campaign escrow/);
  }
  f.setReceipt({ status: 1, to: escrowAddress, blockNumber: 99, logs: [moved, released(workRef)] });
  const delivered = (await f.exec({ action: 'reconcile-supporter', ...target, txHash })).campaigns[0];
  assert.equal(supporterRewardQueue([delivered])[0].status, 'delivered');
});

test('approved Supporter gifts enter payroll immediately, deduplicate, and survive preparation', async () => {
  const musicians = [Wallet.createRandom(), Wallet.createRandom(), Wallet.createRandom()];
  const playlist = musicians.map((musician, index) => ({ trackId: `early-${index}`, title: 'Minted',
    mintStatus: 'minted', tokenId: String(index + 1), mintRecipient: musician.address }));
  const f = await fixture({ readPlaylist: () => playlist });
  const { supporterRewardQueue } = f.shared;
  const legAmounts = { referrer: '1000000', musician: '1000000', 'dbusk-top10': '0', 'dbusk-playback': '0' };
  const pilot = input({ template: 'musician-referral', title: 'Early gifts', legAmounts, requiredVotes: 1,
    rewardUnits: '2000000', budgetUnits: '4000000', maxAwards: 2, curatedReferrers: [alice.address],
    gifts: ['participation', 'completion', 'top'].map(trigger => ({ trigger, amountUnits: '0', supporter: true })) });
  const campaign = await f.create(pilot);
  await f.publish(campaign);
  await f.join(campaign, alice);
  const submit = async index => {
    const musician = musicians[index];
    await f.exec({ action: 'join', campaignId: campaign.id, referrer: alice.address, trackId: `early-${index}`,
      acceptTerms: true, termsVersion: campaign.version }, musician);
    await f.exec({ action: 'vote', campaignId: campaign.id, playId: `early-song-${index}`, subjectWallet: musician.address,
      voterId: `browser-early-00000${index}`, vote: 1 }, musician);
    const result = await f.exec({ action: 'claim', campaignId: campaign.id, musicianWallet: musician.address,
      evidence: 'Minted playlist evidence' }, alice);
    return result.claims.find(claim => claim.subjectWallet === musician.address.toLowerCase());
  };
  const first = await submit(0), second = await submit(1);
  assert.equal(supporterRewardQueue((await f.service.publicState()).campaigns).length, 0);
  const review = (claim, decision) => f.exec({ action: 'review', claimId: claim.id, decision, reason: 'Reviewed evidence' });
  await review(first, 'approved');
  let state = await f.service.publicState();
  assert.deepEqual(supporterRewardQueue(state.campaigns).map(entry => [entry.wallet, entry.status]),
    [[alice.address.toLowerCase(), 'owed']]);
  assert.deepEqual(f.stored().campaigns[0].supporterToken.eligibleWallets, []);
  const restarted = (await import('../discord-bot/promotions.js')).createPromotions(f.cfg);
  assert.equal(supporterRewardQueue((await restarted.publicState()).campaigns).length, 1);
  await review(second, 'approved');
  assert.equal(supporterRewardQueue((await f.service.publicState()).campaigns).length, 1);
  await review(second, 'rejected');
  assert.equal(supporterRewardQueue((await f.service.publicState()).campaigns).length, 1);
  await review(first, 'rejected');
  assert.equal(supporterRewardQueue((await f.service.publicState()).campaigns).length, 0);

  const third = await submit(2);
  await review(third, 'approved');
  await f.exec({ action: 'prepare-supporter', campaignId: campaign.id, wallet: alice.address });
  assert.deepEqual(f.stored().campaigns[0].supporterToken.eligibleWallets, [alice.address.toLowerCase()]);
  await f.exec({ action: 'release-supporter-preparation', campaignId: campaign.id, wallet: alice.address,
    confirmNoBroadcast: true, reason: 'Wallet history shows no transfer' });
  await review(third, 'rejected');
  await f.exec({ action: 'status', campaignId: campaign.id, status: 'closed' });
  await f.exec({ action: 'status', campaignId: campaign.id, status: 'archived' });
  state = await f.service.publicState();
  assert.equal(supporterRewardQueue(state.campaigns)[0].status, 'owed');
  assert.equal(state.participantProfiles.find(profile => profile.wallet === alice.address.toLowerCase()).supporterToken.delivery, 'owed');
});

test('ENS name gifts require recipient choice, admin price approval, and verified mainnet ownership', async () => {
  const musician = Wallet.createRandom();
  const migration = migrationFixture();
  const ensCommitHash = '0x' + 'cd'.repeat(32);
  const ensRegisterHash = '0x' + 'de'.repeat(32);
  const ensCommitBlockHash = '0x' + '34'.repeat(32);
  const ensRegisterBlockHash = '0x' + '56'.repeat(32);
  let premium = 0n, commitState = 'active';
  const f = await fixture({
    profileIdentity: migration.profileIdentity,
    readPlaylist: () => [{ trackId: 'ens-gift-track', title: 'Minted track', mintStatus: 'minted',
      tokenId: '71', mintRecipient: musician.address }],
    readSupporterInventory: async () => ({ erc1155: true, balanceUnits: 11n }),
    quoteEnsGiftName: async () => ({ available: true, baseWei: '4000000000000000', premiumWei: premium.toString() }),
    verifyEnsGiftCommit: async ({ txHash: hash }) => ({ txHash: hash.toLowerCase(),
      blockNumber: 101, blockHash: ensCommitBlockHash,
      committedAt: new Date(epoch).toISOString() }),
    ensGiftCommitStatus: async () => commitState,
    verifyEnsGiftRegistration: async ({ txHash: hash, owner: recipient, capWei }) => {
      assert.equal(capWei, '5000000000000000');
      return { txHash: hash.toLowerCase(), blockNumber: 102, blockHash: ensRegisterBlockHash,
        deliveredAt: new Date(epoch + 1000).toISOString(),
        expiresAt: new Date(epoch + (365 * 24 * 60 * 60 + 1) * 1000).toISOString(),
        owner: recipient.toLowerCase() };
    },
  });
  const { REFERRAL_SETTLEMENT_VERSION, SUPPORTER_REWARD } = f.shared;
  const legAmounts = { referrer: '1000000', musician: '1000000', 'dbusk-top10': '0', 'dbusk-playback': '0' };
  const campaign = await f.create(input({ template: 'musician-referral', title: 'ENS pilot gift',
    rewardUnits: '2000000', budgetUnits: '2000000', maxAwards: 1, requiredVotes: 1, legAmounts,
    curatedReferrers: [alice.address], settlementVersion: REFERRAL_SETTLEMENT_VERSION,
    supporterRewards: [SUPPORTER_REWARD],
    gifts: [{ trigger: 'participation', amountUnits: '0', supporter: false,
      ensName: { capAsset: 'eth', capUnits: '5000000000000000', minLength: 5 } }] }));
  await f.publish(campaign);
  await f.join(campaign, alice);
  await f.exec({ action: 'join', campaignId: campaign.id, referrer: alice.address, trackId: 'ens-gift-track',
    acceptTerms: true, termsVersion: campaign.version }, musician);
  await f.exec({ action: 'vote', campaignId: campaign.id, playId: 'ens-gift-song', subjectWallet: musician.address,
    voterId: 'browser-ens-gift-0000000', vote: 1 }, musician);
  const claim = (await f.exec({ action: 'claim', campaignId: campaign.id, musicianWallet: musician.address,
    evidence: 'Verified minted playlist track' }, alice)).claims[0];
  await f.exec({ action: 'review', claimId: claim.id, decision: 'approved', reason: 'Reviewed the pilot conversion' });
  const awarded = (await f.exec({ action: 'award-gifts', campaignId: campaign.id })).campaigns[0];
  let award = awarded.giftAwards[0];
  assert.equal(award.ensName.status, 'owed');
  await assert.rejects(f.exec({ action: 'choose-ens-name', campaignId: campaign.id, giftId: award.id,
    label: 'myname' }, bob), /no selectable ENS name gift/);
  migration.link(alice, bob);
  await assert.rejects(f.exec({ action: 'choose-ens-name', campaignId: campaign.id, giftId: award.id, label: 'myname.eth' }, alice), /current profile wallet/);
  await f.exec({ action: 'choose-ens-name', campaignId: campaign.id, giftId: award.id, label: 'myname.eth' }, bob);
  assert.ok((await f.service.migrationEvidence(alice.address, bob.address)).items.some(i => i.key.includes(':ens:') && i.status === 'blocked'));
  premium = 1n;
  await assert.rejects(f.exec({ action: 'approve-ens-name', campaignId: campaign.id,
    giftId: award.id, wallet: alice.address }), /Premium ENS names/);
  premium = 0n;
  await f.exec({ action: 'approve-ens-name', campaignId: campaign.id, giftId: award.id, wallet: alice.address });
  await f.exec({ action: 'prepare-ens-commit', campaignId: campaign.id, giftId: award.id, wallet: alice.address,
    commitment: ensCommitHash });
  award = (await f.view()).campaigns[0].giftAwards[0];
  assert.equal(award.ensName.status, 'prepared');
  assert.equal(JSON.stringify(award.ensName).includes('secret'), false, 'the ENS commit secret is never checkpointed');
  await assert.rejects(f.exec({ action: 'reset-ens-commit', campaignId: campaign.id,
    giftId: award.id, wallet: alice.address }), /Only an unbroadcast commitment or an expired ENS commit/);
  await f.exec({ action: 'record-ens-commit', campaignId: campaign.id, giftId: award.id,
    wallet: alice.address, txHash: ensCommitHash });
  assert.equal((await f.view()).campaigns[0].giftAwards[0].ensName.status, 'committed');
  const replacement = '0x' + 'a7'.repeat(32);
  await assert.rejects(f.exec({ action: 'prepare-ens-commit', campaignId: campaign.id, giftId: award.id, wallet: alice.address,
    commitment: replacement }), /still in progress from another browser/);
  commitState = 'retired';
  await f.exec({ action: 'prepare-ens-commit', campaignId: campaign.id, giftId: award.id, wallet: alice.address,
    commitment: replacement });
  const replaced = (await f.view()).campaigns[0].giftAwards[0].ensName;
  assert.deepEqual([replaced.status, replaced.commitment, replaced.commitTxHash, replaced.history.at(-1).reason],
    ['prepared', replacement, undefined, 'ENS retired the controller this commitment was made for'],
    'a plan made for the retired ENSv1 controller is replaced in one command');
  await f.exec({ action: 'record-ens-commit', campaignId: campaign.id, giftId: award.id,
    wallet: alice.address, txHash: ensCommitHash });
  commitState = 'expired';
  await f.exec({ action: 'reset-ens-commit', campaignId: campaign.id, giftId: award.id, wallet: alice.address });
  assert.equal((await f.view()).campaigns[0].giftAwards[0].ensName.status, 'approved');
  await f.exec({ action: 'prepare-ens-commit', campaignId: campaign.id, giftId: award.id, wallet: alice.address,
    commitment: '0x' + 'ef'.repeat(32) });
  await f.exec({ action: 'record-ens-commit', campaignId: campaign.id, giftId: award.id,
    wallet: alice.address, txHash: '0x' + 'ef'.repeat(32) });
  const delivered = (await f.exec({ action: 'record-ens-registration', campaignId: campaign.id, giftId: award.id,
    wallet: alice.address, txHash: ensRegisterHash })).campaigns[0].giftAwards[0].ensName;
  assert.equal(delivered.status, 'delivered');
  assert.equal(delivered.owner, alice.address.toLowerCase());
  assert.equal(delivered.registerTxHash, ensRegisterHash);
  const { validatePromotionCheckpoint } = await import('../discord-bot/promotions.js');
  assert.doesNotThrow(() => validatePromotionCheckpoint(f.stored()));
  const invalidReviewer = structuredClone(f.stored());
  invalidReviewer.campaigns[0].giftAwards[0].ensName.approvedBy = 'not-a-wallet';
  assert.throws(() => validatePromotionCheckpoint(invalidReviewer), /Invalid promotions checkpoint/);
  f.setTime(Date.parse(campaign.claimDeadline) + 1);
  const { activeReferralInvites } = await import('../js/profile-inbox.mjs');
  const publicState = await f.service.publicState();
  const cards = activeReferralInvites(publicState, bob.address, Date.parse(campaign.claimDeadline) + 1);
  assert.equal(cards.length, 1, 'the public profile keeps the card while the approved referral payout is owed');
  assert.equal(cards[0].giftAwards[0].ensName.name, 'myname.eth');
  const monthLater = Date.parse(delivered.deliveredAt) + 30 * 86400000;
  assert.equal(activeReferralInvites(publicState, bob.address, monthLater)[0]?.forYou, 'unsettled', 'the approved referral payout keeps the card until it is paid');
  const { campaignHistory } = await import('../js/campaign-history.mjs');
  const [history] = campaignHistory(publicState, bob.address, monthLater);
  assert.equal(history.gifts[0].ensName.name, 'myname.eth', 'renewal details stay reachable in Campaign history');
  assert.ok(history.receipts.some(receipt => receipt.kind === 'ens'));
});

test('Canopy activation and resume require every lot even with abundant wallet stock', async () => {
  const info = await escrowInfo(), lots = new Map();
  const f = await fixture({ application: 'decentcanopy', canopyPinners: true, readPinnerProgress: () => ({}),
    readSupporterInventory: async () => ({ erc1155: true, balanceUnits: 100n }),
    readEscrowHeld: async ({ campaignId, reward }) => lots.get(`${campaignId}:${reward.tokenId}`) || 0n,
    readEscrowInfo: async () => info });
  const data = input({ template: 'pinner', qualificationVersion: f.shared.PINNER_CAMPAIGN_VERSION,
    asset: 'eth', maxAwards: 2, qualifyingDays: 1, supporterRewards: ['73','79'].map(tokenId => ({ ...canopyGift, tokenId })),
    ...f.shared.pinnerEthAmounts('30000000000000', 2) });
  f.setBalance(10n ** 15n);
  const c = await f.create(data);
  assert.match(c.terms, /locked in Base escrow/);
  lots.set(`${c.id}:73`, 10n);
  await assert.rejects(f.publish(c), /Escrow 2 copies.*#79/);
  await assert.rejects(f.exec({ action: 'save', campaignId: c.id, campaign: { ...data, supporterRewards: [] } }), /locked gifts/);
  lots.set(`${c.id}:79`, 2n);
  for (const change of [{ depositor: alice.address }, { tokenKind: 2 }, { claimDeadline: 1 }]) {
    Object.assign(info, await escrowInfo(), change);
    await assert.rejects(f.publish(c), /Escrow 2 copies/);
  }
  assert.equal(f.stored().campaigns[0].status, 'draft');
  Object.assign(info, await escrowInfo());
  await f.publish(c);
  await f.exec({ action: 'status', status: 'paused', campaignId: c.id });
  lots.set(`${c.id}:73`, 1n);
  await assert.rejects(f.publish(c), /Escrow 2 copies.*#73/);
  assert.equal(f.stored().campaigns[0].status, 'paused');
});

test('Canopy pinning campaigns draw from dcanopy-pinners, read Canopy node progress and carry Canopy work references', async () => {
  const { newYorkDayPeriod } = await import('../js/payroll-week.mjs');
  const day = { ...newYorkDayPeriod('2026-10-31'), successfulChecks: 20, failedChecks: 0, qualified: true };
  const apps = new Set();
  const f = await fixture({ application: 'decentcanopy', canopyPinners: true,
    readPinnerProgress: ({ wallet, application }) => { apps.add(application);
      return { status: 'active', participantKey: id(wallet), completedDays: 1, completedAt: day.endAt, days: [day] }; } });
  const campaignInput = input({ template: 'pinner', qualificationVersion: f.shared.PINNER_CAMPAIGN_VERSION,
    asset: 'eth', maxAwards: 2, qualifyingDays: 1, supporterRewards: [], fund: 'dbusk-promotionals',
    ...f.shared.pinnerEthAmounts('30000000000000', 2) });
  assert.equal((await f.service.publicState()).features.canopyPinnerCampaign, f.shared.PINNER_CAMPAIGN_VERSION);
  const c = await f.create(campaignInput);
  assert.equal(c.application, 'decentcanopy');
  assert.equal(c.fund, 'dcanopy-pinners');
  assert.match(c.terms, /one bonus per published Canopy creator profile/);
  assert.match(c.terms, /from dcanopy-pinners; Canopy pinning has no separate weekly pool/);
  await assert.rejects(f.create(input()), /restricted to the Canopy campaign flow/);
  f.setBalance(10n ** 15n);
  await f.publish(c); await f.join(c);
  const { publicCalendarData } = await import('../js/dbusk-calendar-core.mjs');
  assert.equal(publicCalendarData({}, await f.service.publicState()).campaigns.length, 0, 'Busking calendars hide Canopy offers');
  f.setTime(Date.parse(day.endAt));
  const claim = await f.claim(c);
  assert.equal(claim.application, 'decentcanopy');
  await f.exec({ action: 'review', claimId: claim.id, decision: 'approved', reason: 'Verified Canopy node' });
  assert.deepEqual([...apps], ['decentcanopy']);
  assert.equal(f.shared.promotionWorkReference(claim), `decentcanopy:promotions:v1:8453:${c.id}:${alice.address.toLowerCase()}`);
  const { validatePromotionCheckpoint } = await import('../discord-bot/promotions.js');
  assert.doesNotThrow(() => validatePromotionCheckpoint(f.stored()));
  const moved = structuredClone(f.stored());
  moved.campaigns[0].fund = 'dbusk-pinner-campaigns';
  assert.throws(() => validatePromotionCheckpoint(moved), /Invalid promotions checkpoint/);
  const busking = await fixture();
  await assert.rejects(busking.create(input({ fund: 'dcanopy-pinners' })), /funds are reserved/);
});

const supporterReferralInput = (extra = {}) => input({ template: 'supporter-referral', title: 'Bring a creator', asset: 'eth',
  maxAwards: 2, rewardUnits: '30000000000000', budgetUnits: '60000000000000', ...extra });
test('Canopy Supporter referrals reward the referrer once per referred creator mint, stack, and recheck the mint before payment', async () => {
  let available = true;
  const readSupporterMint = Object.assign(async ({ wallet, mintTxHash }) => {
    if (!available) throw new Error('Creator or project approval is missing or revoked');
    return { version: 'canopy-supporter-referral-v1', wallet: wallet.toLowerCase(), mintTxHash, tokenId: '7',
      projectHash: id(`decent-project:${wallet.toLowerCase()}:first`), mintBlockNumber: 90, mintBlockHash: blockHash,
      mintedAt: new Date(epoch + 60000).toISOString(), checkedBlock: 100 };
  }, { deployment: { chainId: 8453 } });
  const f = await fixture({ application: 'decentcanopy', readSupporterMint });
  f.setBalance(10n ** 15n);
  assert.equal((await f.service.publicState()).features.supporterReferral, 'canopy-supporter-referral-v1');
  const c = await f.create(supporterReferralInput());
  assert.equal(c.fund, 'dcanopy-referral');
  assert.equal(c.application, 'decentcanopy');
  assert.match(c.terms, /mints their own approved Supporter series/);
  assert.match(c.terms, /0\.00003 ETH per approved referral/);
  assert.match(c.terms, /Rewards come from dcanopy-referral/);
  await assert.rejects(f.create(supporterReferralInput({ budgetUnits: '1' })), /Budget must cover|Invalid fixed referral/);
  await f.publish(c);
  await f.join(c, alice); await f.join(c, carol);
  await f.join(c, bob, alice.address); await f.join(c, dave, alice.address);
  const submit = (who, subject) => f.exec({ action: 'claim', campaignId: c.id, subjectWallet: subject.address, mintTxHash: txHash }, who);
  await assert.rejects(submit(carol, bob), /Only the referred creator or their referrer/);
  await assert.rejects(submit(carol, carol), /did not join this offer through a referral link/);
  const claim = (await submit(alice, bob)).claims.at(-1);
  assert.equal(claim.wallet, alice.address.toLowerCase());
  assert.equal(claim.subjectWallet, bob.address.toLowerCase());
  assert.equal(claim.application, 'decentcanopy');
  await assert.rejects(submit(bob, bob), /already recorded/);
  await assert.rejects(f.exec({ action: 'review', claimId: claim.id, decision: 'approved', reason: 'Reviewed' }), /Review the referrer/);
  available = false;
  await assert.rejects(f.exec({ action: 'review', claimId: claim.id, decision: 'approved', reason: 'Reviewed',
    confirmParticipantReview: true }), /revoked/);
  available = true;
  await f.exec({ action: 'review', claimId: claim.id, decision: 'approved', reason: 'Reviewed', confirmParticipantReview: true });
  const second = (await submit(dave, dave)).claims.at(-1);
  await f.exec({ action: 'review', claimId: second.id, decision: 'approved', reason: 'Second creator', confirmParticipantReview: true });
  assert.equal((await f.view()).claims.filter(item => item.status === 'approved').length, 2, 'one referrer may earn once per referred creator');
  available = false;
  await assert.rejects(f.exec({ action: 'prepare-payment', claimId: claim.id }), /revoked/);
  available = true;
  await f.exec({ action: 'prepare-payment', claimId: claim.id });
  assert.equal(f.shared.promotionWorkReference(claim),
    `decentcanopy:promotions:v1:8453:${c.id}:${alice.address.toLowerCase()}:${bob.address.toLowerCase()}`);
  const { validatePromotionCheckpoint } = await import('../discord-bot/promotions.js');
  assert.doesNotThrow(() => validatePromotionCheckpoint(f.stored()));
  const forged = structuredClone(f.stored());
  forged.claims[0].subjectWallet = carol.address.toLowerCase();
  assert.throws(() => validatePromotionCheckpoint(forged), /Invalid promotions checkpoint/);
  const busking = await fixture();
  await assert.rejects(busking.create(supporterReferralInput()), /restricted/);
  const unconfigured = await fixture({ application: 'decentcanopy' });
  unconfigured.setBalance(10n ** 15n);
  await assert.rejects(unconfigured.publish(await unconfigured.create(supporterReferralInput())), /unavailable until/);
});

const splitVersion = 'canopy-supporter-referral-v2', application = 'decentcanopy';
const canopyGift = { chainId: 8453, contract: '0xe63ec9f8228720baac2fd528c0a6d06b3dc5439b', tokenId: '79', quantity: 1 };
const splitInput = (patch = {}) => supporterReferralInput({ qualificationVersion: splitVersion, fund: 'dcanopy-referral', maxAwards: 1,
  rewardUnits: '3', budgetUnits: '3', creatorRewardUnits: '5', creatorBudgetUnits: '5', extraRewards: [], supporterRewards: [canopyGift], ...patch });
async function splitFixture(initial, options = {}) {
  const hooks = { newCreator: true, verified: true, stock: 10n, lots: new Map(), head: 100, eth: 500n, usdc: 500n, creators: new Set() };
  const readSupporterMint = Object.assign(async ({ wallet, mintTxHash, campaign, joinedAt }) => {
    if (!hooks.verified) throw new Error('Project approval unavailable');
    const projectId = `decent-project:${wallet}:first`, profileCid = 'baf' + 'a'.repeat(40);
    const pub = new Date(Date.parse(joinedAt) + 1000).toISOString();
    return { version: campaign.qualificationVersion, wallet, mintTxHash, tokenId: mintTxHash === txHash ? '9' : '10', projectKey: 'first', projectId,
      projectHash: id(projectId), sourceRevision: 'b'.repeat(40), profileCid, firstProjectCid: profileCid, firstProfileCid: profileCid,
      firstProjectRevision: 1, profileRevision: 1, firstProfilePublishedAt: pub, firstProjectPublishedAt: pub,
      collection: canopyGift.contract, minter: '0x3e62ef3e204799ffd658b37b32ff8a359c0af4ad',
      mintBlockNumber: 90, mintBlockHash: id('mint block'), checkedBlock: 95, mintedAt: new Date(Date.parse(joinedAt) + 2000).toISOString() };
  }, { verifyNewcomer: async ({ wallet }) => {
    if (!hooks.newCreator) throw new Error('Already a published Canopy creator');
    return { wallet, sourceRevision: 'a'.repeat(40), blockNumber: 80, blockHash: id('join block'), nextTokenId: '8', creatorProjectCount: '0' };
  }, verifyCreator: async ({ wallet }) => {
    if (!hooks.creators.has(wallet)) throw new Error('Your inviter is not on the Canopy yet');
    return { sourceRevision: 'c'.repeat(40), profileCid: 'baf' + 'c'.repeat(40) };
  } });
  const f = await fixture({ application, readSupporterMint, readFunding: async (_, asset) => hooks[asset] ?? 0n,
    readEscrowHeld: async ({ campaignId }) => hooks.lots.get(campaignId) ?? 10n, readEscrowInfo: escrowInfo,
    readSupporterInventory: async () => ({ erc1155: true, balanceUnits: hooks.stock }), ...options }, initial);
  f.cfg.provider.getBlockNumber = async () => hooks.head;
  return Object.assign(f, { hooks,
    submit: (c, who = bob, subject = bob, hash = txHash) =>
      f.exec({ action: 'claim', campaignId: c.id, subjectWallet: subject.address, mintTxHash: hash }, who),
    approve: claim => f.exec({ action: 'review', claimId: claim.id, decision: 'approved', confirmParticipantReview: true, reason: 'Reviewed parties and independent evidence' }),
  });
}
const payroll = new Interface(['event PayrollPaid(bytes32 indexed fundId,address indexed asset,address indexed recipient,uint256 amount,bytes32 workReference,bytes32 repositoryIdHash,bytes32 contributorIdHash,string metadataUri,bytes32 metadataHash)']);
const payrollArgs = (fund, recipient, amount, reference) => [id(fund), '0x' + '00'.repeat(20), recipient, amount, id(reference), ZeroHash, ZeroHash, '', ZeroHash];

test('split referral publication and expansions cover both ETH budgets and unencumbered inventory across versions, never change rates', async () => {
  const { supporterReferralSplitTerms } = await import('../js/canopy-referral-split.mjs');
  const { validatePromotionCheckpoint } = await import('../discord-bot/promotions.js');
  const f = await splitFixture(), { hooks } = f, features = (await f.service.publicState()).features;
  assert.equal(features.supporterReferralSplit, splitVersion);
  assert.equal(features.supporterReferral, 'canopy-supporter-referral-v1');
  assert.equal(features.canopyReferralExpansion, 'canopy-referral-expansion-v1');
  const legacyOnly = await fixture({ application, readSupporterMint: async () => {} });
  assert.equal((await legacyOnly.view()).features.supporterReferralSplit, null);
  await assert.rejects(legacyOnly.publish(await legacyOnly.create(splitInput())), /unavailable/);
  for (const patch of [{ creatorBudgetUnits: '8' }, { creatorRewardUnits: '0' }, { budgetUnits: '8' }, { asset: 'usdc' },
    { fund: 'dbusk-referrals' }, { extraRewards: [{ asset: 'usdc', rewardUnits: '1' }] },
    { supporterRewards: [] }, { supporterRewards: [{ ...canopyGift, tokenId: '75' }] },
    { supporterRewards: [{ ...canopyGift, quantity: 2 }] }, { curatedReferrers: [bob.address.toLowerCase(), bob.address.toLowerCase()] }]) {
    await assert.rejects(f.create(splitInput(patch)));
  }
  const old = await f.create(supporterReferralInput({ maxAwards: 1, rewardUnits: '7', budgetUnits: '7',
    extraRewards: [{ asset: 'usdc', rewardUnits: '4' }], supporterRewards: [canopyGift] }));
  await f.publish(old); await f.join(old, alice);
  const c = await f.create(splitInput({ maxAwards: 2, budgetUnits: '6', creatorBudgetUnits: '10' }));
  assert.equal(c.terms, supporterReferralSplitTerms(c)); assert.deepEqual(c.extraRewards, []);
  hooks.eth = 22n; await assert.rejects(f.publish(c), /other campaign commitments/);
  hooks.eth = 23n; hooks.lots.set(c.id, 1n); await assert.rejects(f.publish(c), /Escrow 2 copies.*#79/);
  hooks.lots.set(c.id, 2n); hooks.lots.set(old.id, 0n); hooks.stock = 0n;
  await assert.rejects(f.publish(c), /1 promised.*#79/);
  hooks.stock = 1n; await f.publish(c); await f.join(c, alice);
  const expand = (campaign, patch, who) => f.exec({ action: 'expand-canopy-referral', campaignId: campaign.id, addSlots: 1, ...patch }, who);
  for (const patch of [{ addSlots: -1 }, { addSlots: 0 }, { addSlots: 1.5 }, { addSlots: 10000 },
    { creatorRewardUnits: '6' }, { curatedReferrers: [] }, { endsAt: old.startsAt }]) await assert.rejects(expand(c, patch));
  await assert.rejects(expand(c, {}, bob), /Only the configured admin/);
  await assert.rejects(expand(c, {}), /other campaign commitments/);
  hooks.eth = 31n; await assert.rejects(expand(c, {}), /Escrow 3 copies.*#79/);
  hooks.lots.set(c.id, 3n);
  const expanded = (await expand(c, {})).campaigns.find(p => p.id === c.id);
  assert.deepEqual([expanded.version, expanded.maxAwards, expanded.budgetUnits, expanded.creatorBudgetUnits], [1, 3, '9', '15']);
  assert.equal(expanded.referralExpansions[0].originalTerms, c.terms);
  assert.equal(expanded.terms, supporterReferralSplitTerms(expanded));
  hooks.eth = 38n; hooks.stock = 5n; hooks.usdc = 7n;
  await assert.rejects(expand(old, {}), /extra USDC/);
  hooks.usdc = 8n; hooks.lots.set(old.id, 2n);
  const deadline = '2026-12-01T12:00:00.000Z';
  const legacy = (await expand(old, { claimDeadline: deadline })).campaigns.find(p => p.id === old.id);
  assert.equal(legacy.extraRewards[0].budgetUnits, '8'); assert.equal(legacy.rewardUnits, '7');
  assert.equal(legacy.qualificationVersion, old.qualificationVersion); assert.equal(legacy.referralExpansions[0].originalTerms, old.terms);
  await expand(c, { addSlots: 0, claimDeadline: deadline });
  const saved = f.stored(); assert.doesNotThrow(() => validatePromotionCheckpoint(saved));
  assert.equal(saved.members.find(m => m.campaignId === old.id).termsVersion, 1);
  const tampered = structuredClone(saved); tampered.campaigns[1].referralExpansions[1].before.maxAwards--;
  assert.throws(() => validatePromotionCheckpoint(tampered));
});

test('a paid, attributed Busking musician can be new to split Canopy, not v1; curation and both signed joins still apply', async () => {
  const b = await fixture({ readPlaylist: () => [{ trackId: 'song', title: 'Published', mintStatus: 'minted', tokenId: '2', mintRecipient: bob.address }] });
  const old = await b.create(input({ template: 'musician-referral', asset: 'eth', requiredVotes: 1,
    maxAwards: 1, legAmounts: { referrer: '3', musician: '2', 'dbusk-top10': '0', 'dbusk-playback': '0' }, rewardUnits: '5', budgetUnits: '5' }));
  await b.publish(old); await b.join(old, alice); await b.join(old, bob, alice.address);
  await b.exec({ action: 'vote', campaignId: old.id, subjectWallet: bob.address, vote: 1, playId: 'song', voterId: 'browser-paid-musician-fixture' }, bob);
  const music = (await b.exec({ action: 'claim', campaignId: old.id, musicianWallet: bob.address, evidence: 'Minted song' }, alice)).claims[0];
  await b.exec({ action: 'review', decision: 'approved', reason: 'Verified', claimId: music.id });
  for (const leg of music.legs) {
    await b.exec({ action: 'prepare-payment', claimId: music.id, legId: leg.id });
    b.setReceipt({ to: routerAddress, blockNumber: 99, status: 1, logs: [{ address: routerAddress,
      ...payroll.encodeEventLog('PayrollPaid', payrollArgs(music.fund, leg.recipient, leg.amountUnits, b.shared.promotionWorkReference(music, leg.id))) }] });
    await b.exec({ action: 'reconcile', claimId: music.id, legId: leg.id, txHash: id(leg.id) });
  }
  const initial = b.stored(); assert.equal(initial.claims[0].status, 'paid');
  const f = await splitFixture(initial);
  const legacy = await f.create(supporterReferralInput({ maxAwards: 1, rewardUnits: '1', budgetUnits: '1' }));
  await f.publish(legacy); await f.join(legacy, alice);
  await assert.rejects(f.join(legacy, bob, alice.address), /Only new promotion participants/);
  const c = await f.create(splitInput({ curatedReferrers: [alice, dave].map(w => w.address.toLowerCase()) }));
  await f.publish(c); await f.join(c, carol);
  await assert.rejects(f.join(c, bob, dave.address), /recorded inviter/);
  await assert.rejects(f.join(c, dave, dave.address), /different/);
  await assert.rejects(f.join(c, dave, carol.address), /Only the published curated/);
  f.hooks.newCreator = false; await assert.rejects(f.join(c, bob, alice.address), /Already a published/);
  f.hooks.newCreator = true; await f.join(c, bob, alice.address); // listed Alice can share before signing
  await assert.rejects(f.exec({ action: 'correct-attribution', campaignId: c.id, memberWallet: bob.address, referrer: dave.address }), /cannot be reassigned/);
  await assert.rejects(f.submit(c), /referrer must join/);
  await assert.rejects(f.exec({ action: 'join', campaignId: c.id }, alice), /Accept the current/);
  await f.join(c, alice); await f.join(c, dave);
  f.setTime(epoch + 3000);
  await assert.rejects(f.submit(c, carol), /Only the referred creator or their referrer/);
  const claim = (await f.submit(c)).claims.at(-1);
  f.hooks.verified = false; await assert.rejects(f.approve(claim), /unavailable/); f.hooks.verified = true;
  f.hooks.eth = 6n; await assert.rejects(f.approve(claim), /cannot cover/);
  f.hooks.eth = 9n; f.hooks.stock = 0n; f.hooks.lots.set(c.id, 0n); await assert.rejects(f.approve(claim), /promised Base/);
  f.hooks.stock = 2n; const state = await f.approve(claim);
  assert.deepEqual(state.claims[0], initial.claims[0]);
  assert.equal(state.claims.at(-1).status, 'approved');
  assert.equal(state.campaigns.at(-1).bonusAwards[0].wallet, bob.address.toLowerCase());
  f.hooks.eth = 20n;
  const other = await f.create(splitInput()); await f.publish(other); await f.join(other, alice);
  await assert.rejects(f.join(other, bob, alice.address), /Canopy referral is already recorded/);
  await f.join(other, dave, alice.address); f.setTime(epoch + 7000);
  await assert.rejects(f.submit(other, dave, dave), /already used this creator or mint/);
  assert.equal((await f.submit(other, dave, dave, id('a different mint'))).claims.at(-1).status, 'submitted');
});

test('a newcomer saved under a migrated inviter joins a split Canopy offer through only that profile’s current wallet', async () => {
  const { validatePromotionCheckpoint } = await import('../discord-bot/promotions.js');
  const m = migrationFixture(), old = Wallet.createRandom(), current = Wallet.createRandom(), newcomer = Wallet.createRandom();
  const b = await fixture({ profileIdentity: m.profileIdentity });
  await b.exec({ action: 'set-inviter', referrer: old.address, source: 'profile' }, newcomer);
  m.link(old, current);
  const f = await splitFixture(b.stored(), { profileIdentity: m.profileIdentity });
  const c = await f.create(splitInput({ curatedReferrers: [current, dave].map(w => w.address.toLowerCase()) }));
  await f.publish(c); await f.join(c, current);
  await assert.rejects(f.join(c, newcomer, dave.address), /recorded inviter/);
  await f.join(c, newcomer, current.address);
  const saved = f.stored(), me = newcomer.address.toLowerCase();
  const joined = saved.members.find(x => x.wallet === me);
  assert.deepEqual([joined.referrer, joined.newcomer.recordedInviter], [current, old].map(w => w.address.toLowerCase()));
  assert.equal(saved.inviters.find(i => i.wallet === me).referrer, old.address.toLowerCase());
  assert.doesNotThrow(() => validatePromotionCheckpoint(saved));
  const tampered = structuredClone(saved); delete tampered.members.find(x => x.wallet === me).newcomer.recordedInviter;
  assert.throws(() => validatePromotionCheckpoint(tampered));
  f.setTime(epoch + 3000);
  assert.equal((await f.submit(c, current, newcomer)).claims.at(-1).wallet, current.address.toLowerCase());
});

test('one person, one referral: invite names, shared-browser hints, linked aliases and same-person links stop a second paid join', async () => {
  const { validatePromotionCheckpoint } = await import('../discord-bot/promotions.js');
  const m = migrationFixture(), alias = Wallet.createRandom(), lower = w => w.address.toLowerCase();
  const f = await splitFixture(undefined, { profileIdentity: m.profileIdentity }), c = await f.create(splitInput());
  await f.publish(c); await f.join(c, alice);
  const joinAs = (who, extra = {}) => f.exec({ action: 'join', campaignId: c.id, referrer: alice.address, acceptTerms: true,
    termsVersion: c.version, ...extra }, who);
  const row = who => f.stored().members.find(x => x.wallet === lower(who));
  await assert.rejects(joinAs(bob, { invitedAs: 'x'.repeat(61) }), /Invited-as name/);
  await assert.rejects(joinAs(bob, { invitedAs: 'Ni<a' }), /Invited-as name/);
  await assert.rejects(joinAs(bob, { sharedBrowser: false }), /sharedBrowser/);
  await joinAs(bob, { invitedAs: '  Nia  ', sharedBrowser: true });
  assert.deepEqual([row(bob).invitedAs, row(bob).sharedBrowser], ['Nia', true]);
  m.link(bob, alias);
  await assert.rejects(joinAs(alias), /^Error: A Canopy referral is already recorded for your linked wallet$/);
  await joinAs(carol);
  const answer = (value, other = bob) => f.exec({ action: 'same-person', campaignId: c.id, other: other.address, answer: value }, carol);
  const ask = who => f.exec({ action: 'same-person-ask', campaignId: c.id, wallet: carol.address, other: bob.address }, who);
  await assert.rejects(ask(carol), /Only the configured admin/);
  await assert.rejects(answer('no'), /Answer no only to a steward question/);
  await ask(owner);
  assert.equal(row(carol).sameAsk.wallet, lower(bob));
  await assert.rejects(answer('no', alice), /Answer no only/);
  await answer('no');
  assert.deepEqual([row(carol).sameAsk, row(carol).sameAnswer.answer], [undefined, 'no']);
  await answer('yes');
  assert.deepEqual([row(carol).sameAs.wallet, row(carol).sameAnswer], [lower(bob), undefined]);
  await assert.rejects(answer('yes'), /already counted/);
  f.setTime(epoch + 3000);
  await assert.rejects(f.submit(c, alice, carol), /^Error: Counted with the first join: one person, one referral$/);
  const saved = f.stored();
  assert.doesNotThrow(() => validatePromotionCheckpoint(saved));
  const at = saved.members[0].joinedAt;
  for (const [who, patch] of [[bob, { invitedAs: 'x'.repeat(61) }], [bob, { invitedAs: '<b>' }], [bob, { invitedAs: ' Nia' }],
    [bob, { sharedBrowser: 'true' }], [alice, { invitedAs: 'Nia' }], [carol, { sameAs: { wallet: lower(carol), at } }],
    [carol, { sameAs: { wallet: lower(bob), at: 'later' } }], [carol, { sameAs: { wallet: lower(bob), at, note: 'x' } }],
    [carol, { sameAsk: { wallet: lower(bob), at } }], [carol, { sameAs: undefined, sameAnswer: { wallet: lower(bob), answer: 'yes', at } }]]) {
    const bad = structuredClone(saved);
    Object.assign(bad.members.find(x => x.wallet === lower(who)), patch);
    assert.throws(() => validatePromotionCheckpoint(bad), /Invalid promotions checkpoint/, JSON.stringify(patch));
  }
});

async function earnedSplit(patch, options) {
  const f = await splitFixture(undefined, options), c = await f.create(splitInput(patch));
  await f.publish(c); await f.join(c, alice); await f.join(c, bob, alice.address); f.setTime(epoch + 3000);
  const claim = (await f.submit(c)).claims[0];
  const campaign = (await f.approve(claim)).campaigns[0];
  const award = campaign.bonusAwards[0];
  const ref = f.shared.promotionWorkReference(claim);
  const primary = { claimId: claim.id }, gift = { campaignId: c.id, giftId: award.id, wallet: award.wallet };
  const creatorRef = f.shared.promotionWorkReference({ application, campaignId: c.id, wallet: award.wallet }, award.id);
  const nft = { campaignId: c.id, wallet: award.wallet, tokenKey: f.shared.supporterRewardKey(canopyGift) };
  const receipt = (hash, to, logs = [], status = 1, patch = {}) => {
    f.hooks.head += 3;
    f.setReceipt({ status, hash, from: owner.address, to, blockNumber: f.hooks.head - 1, logs, ...patch });
  };
  const payment = (hash, wallet, rate, reference, patch) => receipt(hash, routerAddress, [{ address: routerAddress,
    ...payroll.encodeEventLog('PayrollPaid', payrollArgs(c.fund, wallet, rate, reference)) }], 1, patch);
  return { f, c, claim, award, ref, creatorRef, primary, gift, nft, receipt, payment };
}

test('a referrer gift adds one #79 for the referrer, reserved before publication and deliverable after approval', async () => {
  const { f: g, c, claim } = await earnedSplit({ referrerGift: true });
  const saved = g.stored(), referrer = claim.wallet, creator = claim.subjectWallet;
  assert.match(saved.campaigns[0].terms, /each referrer receives one #79 per offer/);
  assert.deepEqual([...saved.campaigns[0].supporterToken.eligibleWallets].sort(), [creator, referrer].sort());
  const { validatePromotionCheckpoint } = await import('../discord-bot/promotions.js');
  validatePromotionCheckpoint(saved);
  const bad = structuredClone(saved); bad.campaigns[0].supporterToken.eligibleWallets = [creator];
  assert.throws(() => validatePromotionCheckpoint(bad));
  await g.exec({ action: 'prepare-supporter', campaignId: c.id, wallet: referrer, tokenKey: g.shared.supporterRewardKey(canopyGift) });
  assert.equal(g.stored().campaigns[0].supporterToken.deliveries.find(d => d.wallet === referrer).status, 'transfer-pending');
  // The first offer's surplus cannot fund the two recipients on a different offer.
  const next = await g.create(splitInput({ referrerGift: true }));
  g.hooks.lots.set(next.id, 1n); await assert.rejects(g.publish(next), /Escrow 2 copies/);
  g.hooks.lots.set(next.id, 2n); g.hooks.stock = 0n; await g.publish(next);
});

test('anyone on the Canopy refers a canopyReferrers offer without signing; opening a curated offer enrols its unsigned referrer', async () => {
  const { supporterReferralSplitTerms } = await import('../js/canopy-referral-split.mjs');
  const { validatePromotionCheckpoint } = await import('../discord-bot/promotions.js');
  const lot = await escrowInfo();
  const f = await splitFixture(undefined, { readEscrowInfo: async () => lot });
  const lower = w => w.address.toLowerCase(), erin = Wallet.createRandom(), fay = Wallet.createRandom();
  assert.equal((await f.view()).features.canopyReferrers, 'canopy-referrers-v1');
  await assert.rejects(f.create(splitInput({ canopyReferrers: 'yes' })), /true or false/);
  const curated = await f.create(splitInput({ curatedReferrers: [lower(dave)] }));
  assert.match(curated.terms, / Only the published curated referrers may refer\. Both parties must accept the published terms before claiming\. /);
  const c = await f.create(splitInput({ canopyReferrers: true }));
  assert.equal(c.terms, supporterReferralSplitTerms(c));
  assert.match(c.terms, / Any creator with a published Canopy profile may refer\. Referrers need no sign-up: /);
  assert.doesNotMatch(c.terms, /Both parties must accept/);
  await f.publish(c);
  await assert.rejects(f.join(c, bob, alice.address), /not on the Canopy yet/);
  f.hooks.creators.add(lower(alice));
  await f.join(c, bob, alice.address); await f.join(c, carol, alice.address);
  const rows = f.stored().members.filter(m => m.campaignId === c.id);
  assert.deepEqual(rows.map(m => [m.wallet, m.referrer, m.enrollment]),
    [[lower(alice), '', 'canopy-referrer'], [lower(bob), lower(alice), undefined], [lower(carol), lower(alice), undefined]]);
  assert.equal(rows[0].joinedAt, rows[1].joinedAt);
  assert.deepEqual(rows[0].canopyCreator, { sourceRevision: 'c'.repeat(40), profileCid: 'baf' + 'c'.repeat(40) });
  const gus = Wallet.createRandom(), hal = Wallet.createRandom();
  await assert.rejects(f.join(c, gus, bob.address), /not on the Canopy yet/, 'a referee refers once published');
  f.hooks.creators.add(lower(bob));
  await f.join(c, gus, bob.address);
  assert.equal(f.stored().members.filter(m => m.campaignId === c.id && m.wallet === lower(bob)).length, 1);
  await f.join(c, dave);
  await assert.rejects(f.join(c, hal, dave.address), /not on the Canopy yet/, 'a self-joined wallet is not a profile');
  f.setTime(epoch + 3000);
  const claim = (await f.submit(c, alice, bob)).claims.at(-1);
  assert.deepEqual([claim.wallet, claim.subjectWallet, claim.status], [lower(alice), lower(bob), 'submitted']);
  assert.doesNotThrow(() => validatePromotionCheckpoint(f.stored()));
  const forged = structuredClone(f.stored());
  delete forged.members.find(m => m.enrollment === 'canopy-referrer').canopyCreator;
  assert.throws(() => validatePromotionCheckpoint(forged), /Invalid promotions checkpoint/);

  await f.publish(curated); await f.join(curated, erin, dave.address);
  await assert.rejects(f.join(curated, fay, alice.address), /Only the published curated/);
  const open = (patch, who) => f.exec({ action: 'expand-canopy-referral', campaignId: curated.id, addSlots: 0, ...patch }, who);
  await assert.rejects(open({ canopyReferrers: false }), /cannot be undone/);
  await assert.rejects(open({ canopyReferrers: true }, bob), /Only the configured admin/);
  const endsAt = '2027-10-30T18:00:00.000Z', claimDeadline = '2027-11-13T18:00:00.000Z';
  await assert.rejects(open({ canopyReferrers: true, endsAt, claimDeadline }), /through the claim deadline/);
  lot.claimDeadline = Date.parse(claimDeadline) / 1000;
  const opened = (await open({ canopyReferrers: true, endsAt, claimDeadline })).campaigns.find(p => p.id === curated.id);
  assert.deepEqual([opened.canopyReferrers, opened.maxAwards, opened.version, opened.endsAt], [true, 1, 1, endsAt]);
  assert.equal(opened.referralExpansions[0].originalTerms, curated.terms);
  assert.equal(opened.terms, supporterReferralSplitTerms(opened));
  assert.match(opened.terms, /published Canopy profile, and each published curated referrer, may refer/);
  const backfilled = f.stored().members.find(m => m.campaignId === curated.id && m.wallet === lower(dave));
  assert.deepEqual([backfilled.enrollment, backfilled.referrer, backfilled.canopyCreator], ['canopy-referrer', '', undefined]);
  await assert.rejects(open({ canopyReferrers: true }), /Add capacity/);
  await f.join(curated, fay, alice.address);
  assert.doesNotThrow(() => validatePromotionCheckpoint(f.stored()));
  const narrowed = structuredClone(f.stored());
  delete narrowed.campaigns.find(p => p.id === curated.id).referralExpansions[0].after.canopyReferrers;
  assert.throws(() => validatePromotionCheckpoint(narrowed), /Invalid promotions checkpoint/);
});

test('split checkpoints cannot detach, erase or redirect a creator entitlement or invent a first mint', async () => {
  const { f, claim } = await earnedSplit();
  const { createPromotions, validatePromotionCheckpoint } = await import('../discord-bot/promotions.js');
  const saved = f.stored(), creator = bob.address.toLowerCase();
  assert.deepEqual(saved.campaigns[0].bonusAwards, [{ kind: 'campaign-bonus', id: `eth-${claim.id}`, asset: 'eth',
    claimId: claim.id, wallet: creator, amountUnits: '5', status: 'approved' }]);
  assert.deepEqual(saved.campaigns[0].supporterToken.eligibleWallets, [creator]);
  for (const breakIt of [
    (c) => { c.creatorBudgetUnits = '3'; }, (c) => { c.bonusAwards = []; },
    (c, q) => { c.bonusAwards[0].wallet = q.wallet; }, c => { c.bonusAwards[0].amountUnits = '3'; },
    c => { c.bonusAwards[0].recipient = alice.address.toLowerCase(); }, c => { c.bonusAwards[0].status = 'payment-pending'; },
    (c, q) => { c.supporterToken.eligibleWallets = [q.wallet]; }, c => { c.supporterToken.eligibleWallets = []; },
    (c, q) => { q.legs = []; }, (c, q) => { q.qualification.firstProfilePublishedAt = new Date(epoch - 1000).toISOString(); },
    (c, q) => { q.qualification.firstProjectCid = ''; }, (c, q) => { q.qualification.checkedBlock = 90; },
    (c, q, snapshot) => { snapshot.members[1].newcomer.creatorProjectCount = '1'; },
    (c, q, snapshot) => { snapshot.inviters[0].referrer = dave.address.toLowerCase(); },
    (c, q) => { q.status = 'submitted'; }, c => { c.status = 'archived'; },
  ]) {
    const bad = structuredClone(saved); breakIt(bad.campaigns[0], bad.claims[0], bad);
    assert.throws(() => validatePromotionCheckpoint(bad));
  }
  const reset = createPromotions({ ...f.cfg, restore: async () => saved });
  assert.deepEqual((await reset.publicState()).campaigns[0].bonusAwards, saved.campaigns[0].bonusAwards);
});

test('three split deliveries require independent preparations, exact receipts and proven reverts before retry; no premature archive', async () => {
  const { f, c, claim, award, primary, gift, nft, ref, creatorRef, receipt, payment } = await earnedSplit();
  const { hooks } = f, nftABI = new Interface(f.shared.SUPPORTER_REWARD_ABI), router = new Interface(f.shared.PROMOTIONS_ROUTER_ABI);
  assert.equal(ref, `decentcanopy:promotions:v1:8453:${c.id}:${claim.wallet}:${claim.subjectWallet}`);
  assert.equal(creatorRef, `decentcanopy:promotions:v1:8453:${c.id}:${claim.subjectWallet}:eth-${claim.id}`);
  const cmd = (action, target, patch = {}) => f.exec({ action, ...target, ...patch });
  const directions = [
    { prepare: 'prepare-payment', check: 'reconcile', release: 'release-payment-preparation', target: primary, recipient: claim.wallet, amount: '3', work: ref },
    { prepare: 'prepare-gift', check: 'reconcile-gift', release: 'release-gift-preparation', target: gift, recipient: award.wallet, amount: '5', work: creatorRef },
    { prepare: 'prepare-supporter', check: 'reconcile-supporter', release: 'release-supporter-preparation', target: nft },
  ];
  hooks.verified = false;
  for (const d of directions) await assert.rejects(cmd(d.prepare, d.target), /approval unavailable/);
  hooks.verified = true;
  const reject = { claimId: claim.id, decision: 'rejected', reason: 'Cannot reverse prepared entitlement' };
  await assert.rejects(cmd('prepare-gift', { ...gift, wallet: claim.wallet }), /not found/);
  await assert.rejects(cmd('prepare-supporter', { ...nft, wallet: claim.wallet }), /No Supporter token/);
  await assert.rejects(cmd('prepare-payment', primary, { expectedRecipient: award.wallet }), /destination changed/);
  for (const d of directions) {
    await cmd(d.prepare, d.target);
    await assert.rejects(cmd(d.prepare, d.target), /already|not ready|unresolved/);
    await cmd(d.release, d.target, { confirmNoBroadcast: true, reason: 'Test wallet history shows no broadcast' });
    await cmd(d.prepare, d.target);
  }
  await assert.rejects(cmd('review', reject), /not reviewable|reverse/);
  const recipient = award.wallet;
  for (const d of directions) {
    const hash = id(`revert ${d.prepare}`), isNFT = d.target === nft, to = isNFT ? canopyGift.contract : routerAddress;
    const args = w => isNFT ? [owner.address, w, 79, 1, '0x'] : payrollArgs(c.fund, w, d.amount, d.work);
    const data = w => (isNFT ? nftABI : router).encodeFunctionData(isNFT ? 'safeTransferFrom' : 'payout', args(w));
    f.setReceipt(null);
    await cmd(d.check, d.target, { txHash: hash });
    await assert.rejects(cmd(d.release, d.target, { confirmNoBroadcast: true, reason: 'No' }), /unbroadcast/);
    const replacement = id(`unconfirmed ${d.prepare}`);
    f.setReceipt({ status: 1, hash: replacement, from: owner.address, to, blockNumber: ++hooks.head, logs: [] });
    await assert.rejects(cmd(d.check, d.target, { txHash: replacement }), /remains unresolved/);
    receipt(hash, to, [], 0);
    f.setTransaction({ hash, from: owner.address, to, value: 0n, data: data(dave.address) });
    await assert.rejects(cmd(d.check, d.target, { txHash: hash }), /does not prove this exact/);
    f.setTransaction({ hash, from: owner.address, to, value: 0n, data: data(isNFT ? recipient : d.recipient) });
    await cmd(d.check, d.target, { txHash: hash });
    const state = f.stored(), target = isNFT ? state.campaigns[0].supporterToken.deliveries[0] :
      d.target === gift ? state.campaigns[0].bonusAwards[0] : state.claims[0];
    assert.equal(target.status, isNFT ? 'owed' : 'approved'); assert.deepEqual(target.revertedHashes, [hash]);
    await cmd(d.prepare, d.target);
    await assert.rejects(cmd(d.check, d.target, { txHash: hash }), /already been reconciled/);
  }
  f.setTime(epoch + 3600001); // next test wallet rate-limit window
  await cmd('status', { campaignId: c.id, status: 'closed' });
  const ph = id('primary payment'), gh = id('creator payment'), nh = id('edition transfer');
  payment(ph, recipient, '5', creatorRef);
  await assert.rejects(cmd('reconcile', primary, { txHash: ph }), /matching Promotionals/);
  payment(ph, claim.wallet, '3', ref, { hash: gh });
  await assert.rejects(cmd('reconcile', primary, { txHash: ph }), /receipt identity/);
  payment(ph, claim.wallet, '3', ref); await cmd('reconcile', primary, { txHash: ph });
  assert.equal(f.stored().campaigns[0].bonusAwards[0].status, 'payment-pending');
  await assert.rejects(cmd('status', { campaignId: c.id, status: 'archived' }), /creator ETH/);
  // The fund no longer holds the three paid wei, but still owes five to the creator.
  const other = await f.create(supporterReferralInput({ maxAwards: 1, rewardUnits: '2', budgetUnits: '2' }));
  hooks.eth = 6n; await assert.rejects(f.publish(other), /other campaign commitments/);
  hooks.eth = 7n; await f.publish(other);
  await assert.rejects(cmd('reconcile-gift', gift, { txHash: ph }), /already assigned/);
  payment(gh, recipient, '5', ref);
  await assert.rejects(cmd('reconcile-gift', gift, { txHash: gh }), /matching Promotionals/);
  payment(gh, recipient, '5', creatorRef); await cmd('reconcile-gift', gift, { txHash: gh });
  await assert.rejects(cmd('status', { campaignId: c.id, status: 'archived' }), /Deliver owed Supporter/);
  const log = (wallet, token, qty) => ({ address: canopyGift.contract,
    ...nftABI.encodeEventLog('TransferSingle', [owner.address, owner.address, wallet, token, qty]) });
  receipt(nh, canopyGift.contract, [log(recipient, 79, 1)]);
  f.setTransaction({ hash: nh, from: owner.address, to: canopyGift.contract, value: 0n,
    data: nftABI.encodeFunctionData('safeTransferFrom', [owner.address, claim.wallet, 79, 1, '0x']) });
  await assert.rejects(cmd('reconcile-supporter', nft, { txHash: nh }), /does not prove this exact/);
  f.setTransaction({ hash: nh, from: owner.address, to: canopyGift.contract, value: 0n,
    data: nftABI.encodeFunctionData('safeTransferFrom', [owner.address, recipient, 79, 1, '0x']) });
  for (const bad of [log(claim.wallet, 79, 1), log(recipient, 75, 1), log(recipient, 79, 2)]) {
    receipt(nh, canopyGift.contract, [bad]);
    await assert.rejects(cmd('reconcile-supporter', nft, { txHash: nh }), /exactly 1 Supporter #79/);
  }
  receipt(nh, canopyGift.contract, [log(recipient, 79, 1)], 1, { blockHash: id('orphan') });
  await assert.rejects(cmd('reconcile-supporter', nft, { txHash: nh }), /canonical/);
  receipt(nh, canopyGift.contract, [log(recipient, 79, 1)]); await cmd('reconcile-supporter', nft, { txHash: nh });
  await cmd('status', { campaignId: c.id, status: 'archived' });
  const saved = f.stored(); assert.deepEqual([saved.claims[0].txHash, saved.campaigns[0].bonusAwards[0].txHash,
    saved.campaigns[0].supporterToken.deliveries[0].txHash], [ph, gh, nh]);
  const { createPromotions } = await import('../discord-bot/promotions.js');
  assert.equal((await createPromotions(f.cfg).publicState()).campaigns[0].status, 'archived');
});

test('split referral escrow delivery proves the campaign, work reference and exact Released event', async () => {
  const { NFT_ESCROW, NFT_ESCROW_ABI, nftEscrowLabel, supporterWorkLabel } = await import('../js/nft-escrow.mjs');
  const { f, c, nft, receipt } = await earnedSplit();
  await f.exec({ action: 'prepare-supporter', ...nft });
  const iface = new Interface(NFT_ESCROW_ABI), from = NFT_ESCROW.address, hash = id('split release');
  const args = [id(nftEscrowLabel('campaign', c.id)), canopyGift.contract, 79, nft.wallet, 1, id(supporterWorkLabel(c.id, nft.wallet, nft.tokenKey))];
  f.setTransaction({ hash, from: owner.address, to: from, value: 0n, data: iface.encodeFunctionData('release', args) });
  const logs = [{ address: canopyGift.contract, ...new Interface(f.shared.SUPPORTER_REWARD_ABI)
    .encodeEventLog('TransferSingle', [from, from, nft.wallet, 79, 1]) }];
  const reconcile = () => f.exec({ action: 'reconcile-supporter', ...nft, txHash: hash });
  receipt(hash, from, logs);
  await assert.rejects(reconcile(), /exactly 1 Supporter/);
  receipt(hash, from, [...logs, { address: from, ...iface.encodeEventLog('Released', args) }]);
  await reconcile();
  assert.equal(f.stored().campaigns[0].supporterToken.deliveries[0].status, 'delivered');
  f.hooks.lots.set(c.id, 1n);
  await f.exec({ action: 'expand-canopy-referral', campaignId: c.id, addSlots: 1 });
});

test('creator-first split payment frees only its own ETH; expansion retains pending primary and earned gift', async () => {
  const { f, c, primary, gift, nft, award, creatorRef, payment } = await earnedSplit();
  await f.exec({ action: 'prepare-gift', ...gift });
  const gh = id('creator first'); payment(gh, award.wallet, '5', creatorRef);
  await f.exec({ action: 'reconcile-gift', ...gift, txHash: gh });
  assert.equal(f.stored().claims[0].status, 'approved');
  await assert.rejects(f.exec({ action: 'review', ...primary, decision: 'rejected', reason: 'Too late' }), /bonus payment/);
  await f.exec({ action: 'prepare-payment', ...primary }); await f.exec({ action: 'prepare-supporter', ...nft });
  const before = f.stored(), expand = () => f.exec({ action: 'expand-canopy-referral', campaignId: c.id, addSlots: 1 });
  f.hooks.eth = 10n; await assert.rejects(expand(), /cannot cover/); // primary 3 unpaid + new slot 8
  f.hooks.eth = 11n; f.hooks.lots.set(c.id, 1n); await assert.rejects(expand(), /Escrow 2 copies/);
  f.hooks.lots.set(c.id, 2n); await expand();
  const after = f.stored();
  for (const k of ['bonusAwards', 'supporterToken', 'curatedReferrers']) assert.deepEqual(after.campaigns[0][k], before.campaigns[0][k]);
  assert.deepEqual(after.claims, before.claims); assert.deepEqual(after.members, before.members);
});

const canopyEnsGift = { capAsset: 'eth', capUnits: '5000000000000000', minLength: 5 };
const canopyEnsVerifiers = (log = {}) => ({
  quoteEnsGiftName: async label => {
    log.quoted = label;
    return { available: true, baseWei: '4000000000000000', premiumWei: String(log.premium || 0n) };
  },
  verifyEnsGiftCommit: async ({ txHash: hash }) => ({ txHash: hash.toLowerCase(), blockNumber: 101,
    blockHash: '0x' + '34'.repeat(32), committedAt: new Date(epoch).toISOString() }),
  ensGiftCommitStatus: async () => 'active',
  verifyEnsGiftRegistration: async ({ txHash: hash, owner: recipient, admin, capWei }) => {
    log.registration = { owner: recipient, admin, capWei };
    return { txHash: hash.toLowerCase(), blockNumber: 102, blockHash: '0x' + '56'.repeat(32),
      deliveredAt: new Date(epoch + 4000).toISOString(),
      expiresAt: new Date(epoch + 4000 + 365 * 24 * 60 * 60 * 1000).toISOString(), owner: recipient };
  },
});

test('a Canopy split ENS gift is optional, needs mainnet verification to save or publish, and is stated in the terms', async () => {
  const { supporterReferralSplitTerms, supporterReferralSplitConfig, canopyEnsGiftConfig } = await import('../js/canopy-referral-split.mjs');
  const { validatePromotionCheckpoint } = await import('../discord-bot/promotions.js');
  assert.deepEqual(canopyEnsGiftConfig({ capAsset: 'eth', capUnits: canopyEnsGift.capUnits }), canopyEnsGift);
  for (const bad of [null, [], { ...canopyEnsGift, capAsset: 'usdc' }, { ...canopyEnsGift, capUnits: 5000 },
    { ...canopyEnsGift, capUnits: '0' }, { ...canopyEnsGift, capUnits: '1000000000000000001' },
    { ...canopyEnsGift, minLength: 4 }, { ...canopyEnsGift, minLength: 64 }, { ...canopyEnsGift, minLength: 5.5 }]) {
    assert.throws(() => canopyEnsGiftConfig(bad), /ENS name gift/);
  }
  assert.equal('ensNameGift' in supporterReferralSplitConfig(splitInput()), false);
  assert.doesNotMatch(supporterReferralSplitTerms(splitInput()), /ENS/);
  const base = supporterReferralSplitTerms(splitInput({ referrerGift: true }));
  assert.equal(supporterReferralSplitTerms(splitInput({ referrerGift: true, ensNameGift: canopyEnsGift })), base +
    " ENS name gift: each wallet that receives #79 from this offer may accept one year of its own .eth name (ENSIP-15 normalised, 5+ characters, up to 0.005 ETH per name) or decline it; at most 2 names, worst case 0.01 ETH plus mainnet gas from the steward's separate wallet. After steward approval the steward wallet registers it on Ethereum mainnet through the official ENS ETHRegistrarController with the recipient's wallet as owner and address record; DecentCanopy never holds it. Premium or over-cap names are not covered, a name taken before registration must be chosen again, and renewal after one year is the owner's responsibility. Mainnet is used only for this gift; payouts stay on Base.");
  assert.match(supporterReferralSplitTerms(splitInput({ ensNameGift: canopyEnsGift })), /at most 1 name, worst case 0\.005 ETH plus/);

  const plain = await splitFixture();
  assert.equal((await plain.view()).features.canopyEnsGift, null);
  await assert.rejects(plain.create(splitInput({ ensNameGift: canopyEnsGift })), /ENS gift verification is not configured/);
  const f = await splitFixture(undefined, canopyEnsVerifiers());
  assert.equal((await f.view()).features.canopyEnsGift, 'canopy-ens-gift-v1');
  await assert.rejects(f.create(splitInput({ ensNameGift: { ...canopyEnsGift, minLength: 4 } })), /ENS name gift/);
  const save = async (id, patch) => (await f.exec({ action: 'save', campaignId: id, campaign: splitInput(patch) }))
    .campaigns.find(c => c.id === id);
  let c = await f.create(splitInput({ ensNameGift: { capAsset: 'eth', capUnits: canopyEnsGift.capUnits } }));
  assert.deepEqual(c.ensNameGift, canopyEnsGift);
  assert.equal(c.terms, supporterReferralSplitTerms(c));
  c = await save(c.id, {});
  assert.equal(c.ensNameGift, undefined, 'a re-saved draft can drop the optional gift');
  assert.doesNotMatch(c.terms, /ENS/);
  c = await save(c.id, { ensNameGift: canopyEnsGift });
  const legacy = await f.create(supporterReferralInput({ maxAwards: 1, rewardUnits: '1', budgetUnits: '1' }));
  const unverified = await splitFixture(f.stored());
  await assert.rejects(unverified.publish(c), /ENS gift verification is not configured/);
  await f.publish(c);
  await assert.rejects(save(c.id, {}), /immutable/);
  const expand = patch => f.exec({ action: 'expand-canopy-referral', campaignId: c.id, addSlots: 1, ...patch });
  await assert.rejects(expand({ ensNameGift: { ...canopyEnsGift, capUnits: '1' } }), /cannot change rates, gifts/);
  const expanded = (await expand()).campaigns.find(p => p.id === c.id);
  assert.deepEqual([expanded.maxAwards, expanded.ensNameGift], [2, canopyEnsGift]);
  assert.match(expanded.terms, /at most 2 names, worst case 0\.01 ETH plus mainnet gas/);
  assert.equal(expanded.terms, supporterReferralSplitTerms(expanded));
  const saved = f.stored();
  assert.doesNotThrow(() => validatePromotionCheckpoint(saved));
  for (const breakIt of [
    s => { s.campaigns.find(p => p.id === legacy.id).ensNameGift = canopyEnsGift; },
    s => { s.campaigns.find(p => p.id === c.id).ensNameGift.capUnits = '6000000000000000'; },
    s => { delete s.campaigns.find(p => p.id === c.id).ensNameGift; },
    s => { s.campaigns.find(p => p.id === c.id).ensNameGift.extra = true; },
    s => { s.campaigns.find(p => p.id === legacy.id).ensGiftAwards = []; },
  ]) {
    const bad = structuredClone(saved); breakIt(bad);
    assert.throws(() => validatePromotionCheckpoint(bad));
  }
});

test('each #79 recipient of a Canopy split may choose or decline one ENS name; the steward approves and registers it to them', async () => {
  const log = {};
  const { f, c, claim } = await earnedSplit({ referrerGift: true, ensNameGift: canopyEnsGift }, canopyEnsVerifiers(log));
  const { validatePromotionCheckpoint } = await import('../discord-bot/promotions.js');
  const creator = bob.address.toLowerCase(), referrer = alice.address.toLowerCase(), at = new Date(epoch + 3000).toISOString();
  const recipient = (action, who, extra = {}) => f.exec({ action, campaignId: c.id, giftId: 'ens-name', ...extra }, who);
  const steward = (action, wallet, extra = {}, who = owner) =>
    f.exec({ action, campaignId: c.id, giftId: 'ens-name', wallet: wallet.address, ...extra }, who);
  const awards = state => state.campaigns.find(p => p.id === c.id).ensGiftAwards;
  await assert.rejects(recipient('choose-ens-name', carol, { label: 'carolname' }), /no selectable ENS name gift/);
  await assert.rejects(recipient('decline-ens-name', carol), /no selectable ENS name gift/);
  await assert.rejects(recipient('choose-ens-name', bob, { label: 'bobsname', giftId: 'gift-participation' }), /no selectable/);
  await assert.rejects(recipient('choose-ens-name', bob, { label: 'abcd' }), /5–63 characters/);
  await assert.rejects(recipient('choose-ens-name', bob, { label: 'bobs.name' }), /5–63 characters/);
  await recipient('choose-ens-name', bob, { label: 'firstname' });
  let award = awards(await recipient('choose-ens-name', bob, { label: 'BobsName.eth'.toLowerCase() }))[0];
  assert.deepEqual(award, { id: 'ens-name', wallet: creator, source: 'basket', createdAt: at,
    ensName: { ...canopyEnsGift, status: 'chosen', history: [], label: 'bobsname', name: 'bobsname.eth', chosenAt: at } });
  const declined = awards(await recipient('decline-ens-name', alice))[1];
  assert.deepEqual(declined, { id: 'ens-name', wallet: referrer, source: 'basket', createdAt: at,
    ensName: { ...canopyEnsGift, status: 'declined', history: [], declinedAt: at } });
  await assert.rejects(recipient('choose-ens-name', alice, { label: 'alicename' }), /declined/);
  await assert.rejects(recipient('decline-ens-name', alice), /declined/);
  await assert.rejects(steward('approve-ens-name', alice), /Choose a name before approving/);
  await assert.rejects(steward('approve-ens-name', bob, {}, bob), /Only the configured admin/);
  award = awards(await steward('approve-ens-name', bob))[0];
  assert.equal(log.quoted, 'bobsname');
  assert.deepEqual([award.ensName.status, award.ensName.approvedPriceWei, award.ensName.maxValueWei],
    ['approved', '4000000000000000', canopyEnsGift.capUnits]);
  await assert.rejects(recipient('decline-ens-name', bob), /Only an owed or chosen/);
  await assert.rejects(recipient('choose-ens-name', bob, { label: 'othername' }), /no selectable/);
  await assert.rejects(f.exec({ action: 'review', claimId: claim.id, decision: 'rejected', reason: 'Reverse after approval' }),
    /ENS name gift is approved or registered/);
  await steward('prepare-ens-commit', bob, { commitment: '0x' + 'cd'.repeat(32) });
  assert.equal(awards(await steward('record-ens-commit', bob, { txHash: '0x' + 'CE'.repeat(32) }))[0].ensName.status, 'committed');
  const delivered = awards(await steward('record-ens-registration', bob, { txHash: '0x' + 'de'.repeat(32) }))[0].ensName;
  assert.deepEqual([delivered.status, delivered.owner, delivered.commitTxHash, delivered.registerTxHash],
    ['delivered', creator, '0x' + 'ce'.repeat(32), '0x' + 'de'.repeat(32)]);
  assert.deepEqual(log.registration, { owner: creator, admin: owner.address.toLowerCase(), capWei: canopyEnsGift.capUnits });
  assert.equal(JSON.stringify(f.stored()).includes('secret'), false, 'the ENS commit secret is never checkpointed');
  assert.equal(awards(await f.service.publicState()).length, 2, 'ENS gift awards are public');
  const saved = f.stored();
  assert.doesNotThrow(() => validatePromotionCheckpoint(saved));
  for (const breakIt of [
    a => { a[0].ensName.secret = '0x' + '11'.repeat(32); },
    a => { a[1].wallet = carol.address.toLowerCase(); },
    a => { a.push(structuredClone(a[1])); },
    a => { a[0].source = 'grant'; },
    a => { a[1].grantedBy = owner.address.toLowerCase(); },
    a => { a[0].ensName.capUnits = '6000000000000000'; },
    a => { a[1].ensName.approvedAt = a[0].ensName.approvedAt; },
    a => { a[1].ensName.status = 'owed'; },
    a => { a[1].ensName.declinedAt = 'never'; },
    a => { a[1].ensName.chosenAt = a[1].ensName.declinedAt; },
    a => { a[0].ensName.owner = referrer; },
    a => { a[0].ensName.status = 'declined'; },
    a => { a[0].id = 'gift-participation'; },
    a => { a[0].note = 'extra'; },
    a => { a[1].ensName.registerTxHash = a[0].ensName.registerTxHash; },
  ]) {
    const bad = structuredClone(saved); breakIt(bad.campaigns[0].ensGiftAwards);
    assert.throws(() => validatePromotionCheckpoint(bad), /Invalid promotions checkpoint/);
  }
});

test('admins grant one ENS name to a Canopy participant, optionally pre-approved, and archive waits for registration', async () => {
  const log = {};
  const f = await splitFixture(undefined, canopyEnsVerifiers(log));
  const { validatePromotionCheckpoint } = await import('../discord-bot/promotions.js');
  const c = await f.create(supporterReferralInput({ maxAwards: 1, rewardUnits: '1', budgetUnits: '1' }));
  const grant = (patch = {}, who = owner) => f.exec({ action: 'grant-ens-name', campaignId: c.id, wallet: alice.address,
    capUnits: canopyEnsGift.capUnits, ...patch }, who);
  const awards = state => state.campaigns.find(p => p.id === c.id).ensGiftAwards;
  await assert.rejects(grant({ label: '8withinthevacuum8' }), /published, paused or closed/);
  await f.publish(c); await f.join(c, alice); await f.join(c, carol);
  await assert.rejects(grant({}, alice), /Only the configured admin/);
  await assert.rejects(grant({ wallet: dave.address }), /participant of this campaign/);
  for (const capUnits of ['1000000000000000001', '0', 5000]) await assert.rejects(grant({ capUnits }), /up to 1 ETH/);
  await assert.rejects(grant({ capUnits: '3000000000000000', label: '8withinthevacuum8' }), /above this grant's per-name cap/);
  log.premium = 1n; await assert.rejects(grant({ label: '8withinthevacuum8' }), /Premium/); log.premium = 0n;
  await assert.rejects(grant({ label: 'abc' }), /5–63 characters/);
  const at = new Date(epoch).toISOString(), admin = owner.address.toLowerCase();
  const [granted] = awards(await grant({ label: '8withinthevacuum8.eth' }));
  assert.equal(log.quoted, '8withinthevacuum8');
  assert.deepEqual(granted, { id: 'ens-name', wallet: alice.address.toLowerCase(), source: 'grant', createdAt: at, grantedBy: admin,
    ensName: { ...canopyEnsGift, status: 'approved', history: [], label: '8withinthevacuum8', name: '8withinthevacuum8.eth',
      chosenAt: at, approvedAt: at, approvedBy: admin, approvedPriceWei: '4000000000000000', maxValueWei: canopyEnsGift.capUnits } });
  await assert.rejects(grant({}), /already has an ENS name gift/);
  await assert.rejects(f.exec({ action: 'decline-ens-name', campaignId: c.id, giftId: 'ens-name' }, alice), /Only an owed or chosen/);
  const owed = awards(await grant({ wallet: carol.address, capUnits: '2000000000000000' }))[1];
  assert.deepEqual(owed.ensName, { capAsset: 'eth', capUnits: '2000000000000000', minLength: 5, status: 'owed', history: [] });
  await f.exec({ action: 'choose-ens-name', campaignId: c.id, giftId: 'ens-name', label: 'carolname' }, carol);
  const saved = f.stored();
  assert.doesNotThrow(() => validatePromotionCheckpoint(saved));
  for (const breakIt of [
    a => { delete a[0].grantedBy; }, a => { a[0].wallet = dave.address.toLowerCase(); }, a => { a[0].ensName.minLength = 6; },
    a => { a[0].ensName.capUnits = '2000000000000000000'; }, a => { a[1].ensName.approvedBy = admin; },
  ]) {
    const bad = structuredClone(saved); breakIt(bad.campaigns.find(p => p.id === c.id).ensGiftAwards);
    assert.throws(() => validatePromotionCheckpoint(bad), /Invalid promotions checkpoint/);
  }
  await f.exec({ action: 'status', campaignId: c.id, status: 'closed' });
  await assert.rejects(f.exec({ action: 'status', campaignId: c.id, status: 'archived' }), /Register or reject approved ENS name gifts/);
  await f.exec({ action: 'reject-ens-name', campaignId: c.id, giftId: 'ens-name', wallet: alice.address, reason: 'Let the recipient choose' });
  const archive = () => f.exec({ action: 'status', campaignId: c.id, status: 'archived' });
  await assert.rejects(archive(), /chooses or declines before archiving/);
  await f.exec({ action: 'decline-ens-name', campaignId: c.id, giftId: 'ens-name' }, alice);
  await assert.rejects(archive(), /chooses or declines before archiving/, 'a chosen gift is still open');
  await f.exec({ action: 'decline-ens-name', campaignId: c.id, giftId: 'ens-name' }, carol);
  await archive();
  await assert.rejects(f.exec({ action: 'choose-ens-name', campaignId: c.id, giftId: 'ens-name', label: 'alicename' }, alice), /declined/);
  await assert.rejects(grant({ wallet: carol.address }), /published, paused or closed/);
  const final = awards(f.stored());
  assert.deepEqual(final.map(a => a.ensName.status), ['declined', 'declined']);
  assert.equal(final[0].ensName.history[0].action, 'rejected');
  assert.doesNotThrow(() => validatePromotionCheckpoint(f.stored()));
  const unverified = await splitFixture();
  const other = await unverified.create(supporterReferralInput({ maxAwards: 1, rewardUnits: '1', budgetUnits: '1' }));
  await unverified.publish(other); await unverified.join(other, alice);
  await assert.rejects(unverified.exec({ action: 'grant-ens-name', campaignId: other.id, wallet: alice.address,
    capUnits: canopyEnsGift.capUnits }), /ENS gift verification is not configured/);
});

test('stewards gift a .eth name to any wallet outside a campaign; only that wallet answers it and an unstarted gift can be cancelled', async () => {
  const log = {};
  const f = await splitFixture(undefined, canopyEnsVerifiers(log));
  const { validatePromotionCheckpoint } = await import('../discord-bot/promotions.js');
  const admin = owner.address.toLowerCase(), recipientWallet = dave.address.toLowerCase(), at = new Date(epoch).toISOString();
  const grant = (patch = {}, who = owner) => f.exec({ action: 'grant-ens-name', wallet: dave.address, capUnits: canopyEnsGift.capUnits, ...patch }, who);
  assert.equal((await f.service.publicState()).features.canopyDirectEnsGift, 'canopy-direct-ens-gift-v1');
  await assert.rejects(grant({}, alice), /Only the configured admin/);
  await assert.rejects(grant({ note: 'x'.repeat(281) }), /note/);
  const [gift] = (await grant({ note: 'Welcome to the Canopy!' })).ensGifts;
  assert.match(gift.id, /^ens-[0-9a-f]{16}$/);
  assert.deepEqual(gift, { id: gift.id, wallet: recipientWallet, application: 'decentcanopy', source: 'direct', createdAt: at,
    grantedBy: admin, note: 'Welcome to the Canopy!', ensName: { ...canopyEnsGift, status: 'owed', history: [] } });
  await assert.rejects(grant(), /already has an open \.eth name gift/);
  const answer = (action, who, extra = {}) => f.exec({ action, giftId: gift.id, ...extra }, who);
  const steward = (action, extra = {}, id = gift.id) => f.exec({ action, giftId: id, wallet: dave.address, ...extra });
  await assert.rejects(answer('choose-ens-name', alice, { label: 'alicename' }), /no selectable/);
  await answer('choose-ens-name', dave, { label: 'davesname' });
  await steward('approve-ens-name');
  await steward('prepare-ens-commit', { commitment: '0x' + 'cd'.repeat(32) });
  await assert.rejects(steward('cancel-ens-gift'), /not started its mainnet commit/);
  await steward('record-ens-commit', { txHash: '0x' + 'ce'.repeat(32) });
  const delivered = (await steward('record-ens-registration', { txHash: '0x' + 'de'.repeat(32) })).ensGifts[0].ensName;
  assert.deepEqual([delivered.status, delivered.owner, delivered.name], ['delivered', recipientWallet, 'davesname.eth']);
  assert.equal(log.registration.owner, recipientWallet);
  const second = (await grant({ label: 'davesecond' })).ensGifts[1];
  assert.equal(second.ensName.status, 'approved', 'a delivered gift does not block another');
  assert.equal((await steward('cancel-ens-gift', {}, second.id)).ensGifts.length, 1);
  assert.equal((await f.service.publicState()).ensGifts.length, 1, 'direct gifts are public for the For You card');
  const saved = f.stored();
  assert.doesNotThrow(() => validatePromotionCheckpoint(saved));
  const owed = g => ({ ...structuredClone(g[0]), ensName: { ...canopyEnsGift, status: 'owed', history: [] } });
  for (const breakIt of [
    g => { g[0].id = 'ens-name'; }, g => { g[0].application = 'decentbusking'; }, g => { g[0].source = 'grant'; },
    g => { g[0].extra = true; }, g => { delete g[0].grantedBy; }, g => { g[0].note = ' '; },
    g => { g[0].ensName.owner = admin; }, g => { g.push(structuredClone(g[0])); },
    g => { g.push({ ...owed(g), id: 'ens-' + 'a'.repeat(16) }, { ...owed(g), id: 'ens-' + 'b'.repeat(16) }); },
  ]) {
    const bad = structuredClone(saved); breakIt(bad.ensGifts);
    assert.throws(() => validatePromotionCheckpoint(bad), /Invalid promotions checkpoint|note/);
  }
});

test('a .eth gift granted with its plan starts prepared and unsigned mainnet proofs finish it without wallet signatures', async () => {
  const log = {};
  const f = await splitFixture(undefined, canopyEnsVerifiers(log));
  const commitment = '0x' + 'AB'.repeat(32), giftId = 'ens-' + '1f'.repeat(8);
  const grant = patch => f.exec({ action: 'grant-ens-name', wallet: dave.address, capUnits: canopyEnsGift.capUnits, ...patch });
  assert.equal((await f.service.publicState()).features.ensGiftProofs, true);
  await assert.rejects(grant({ commitment }), /needs the granted name/);
  await assert.rejects(grant({ label: 'davesname', commitment: '0x12' }), /commitment is invalid/);
  await assert.rejects(grant({ label: 'davesname', commitment, giftId: 'ens-name' }), /id is invalid/);
  const [gift] = (await grant({ label: 'davesname', commitment, giftId })).ensGifts;
  assert.deepEqual([gift.id, gift.ensName.status, gift.ensName.commitment], [giftId, 'prepared', commitment.toLowerCase()]);
  const proof = (action, txHash, extra = {}) => f.service.recordEnsProof({ application: 'decentcanopy',
    command: { action, giftId, wallet: dave.address, txHash, ...extra } });
  await assert.rejects(f.service.recordEnsProof({ application: 'decentcanopy', command: { action: 'grant-ens-name' } }),
    /Invalid or expired promotions authorization/);
  await assert.rejects(proof('record-ens-registration', '0x' + 'de'.repeat(32)), /not committed/);
  await assert.rejects(proof('record-ens-commit', '0x' + 'ce'.repeat(32), { wallet: alice.address }), /No ENS gift matches/);
  const committed = (await proof('record-ens-commit', '0x' + 'ce'.repeat(32))).ensGifts[0].ensName;
  assert.deepEqual([committed.status, committed.commitTxHash], ['committed', '0x' + 'ce'.repeat(32)]);
  const revision = f.stored().revision;
  await proof('record-ens-commit', '0x' + 'CE'.repeat(32));
  assert.equal(f.stored().revision, revision, 'a repeated proof does not rewrite the checkpoint');
  const delivered = (await proof('record-ens-registration', '0x' + 'de'.repeat(32))).ensGifts[0].ensName;
  assert.deepEqual([delivered.status, delivered.owner, log.registration.admin], ['delivered', dave.address.toLowerCase(), owner.address.toLowerCase()]);
  const second = (await grant({})).ensGifts[1];
  await f.exec({ action: 'choose-ens-name', giftId: second.id, label: 'davesecond' }, dave);
  const approved = (await f.exec({ action: 'approve-ens-name', giftId: second.id, wallet: dave.address, commitment })).ensGifts[1].ensName;
  assert.deepEqual([approved.status, approved.commitment], ['prepared', commitment.toLowerCase()]);
});
