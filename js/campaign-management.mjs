import { CAMPAIGN_ASSETS, PROMOTIONS_ROUTER_ABI, campaignAssetBudgets,
  promotionSupporterRewards, referralSupporterOutstanding, supporterRewardKey, promotionRecordWallet } from './promotions.mjs';
import { referralFundAvailability } from './referral-campaign-editor.mjs';
import { rosterPeople } from './roster-people.mjs';
import { NFT_ESCROW, NFT_ESCROW_ABI, nftEscrowId, readEscrowLot, nftEscrowReady, depositEscrowLot, extendEscrowDeadline } from './nft-escrow.mjs';
import { createContributionController, contributionAmount, contributionJournalKey, SETTLEMENT_ROUTER_ADDRESS } from './fund-contribution.mjs';
import { depositSettlementToken } from './settlement-funds.mjs';

const ROUTER_ABI = [...PROMOTIONS_ROUTER_ABI, 'function fundNative(bytes32) payable',
  'event FundFunded(bytes32 indexed fundId,address indexed asset,address indexed funder,uint256 amount)'];
const TOKEN_ABI = ['function symbol() view returns(string)', 'function decimals() view returns(uint8)',
  'function balanceOf(address) view returns(uint256)', 'function allowance(address,address) view returns(uint256)',
  'function approve(address,uint256) returns(bool)', 'event Transfer(address indexed from,address indexed to,uint256 value)'];
const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();

export async function loadCampaignPeople(fetchImpl = globalThis.fetch) {
  const response = await fetchImpl(new URL('../contributor-accounts.json', import.meta.url), {
    cache: 'no-store', signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw new Error('Name suggestions are unavailable; enter a wallet or ENS instead');
  return rosterPeople(await response.json()).filter(person => person.wallet && person.name);
}

export function campaignPerson(value, people, state) {
  const name = String(value).trim().toLocaleLowerCase();
  const matches = people.filter(person => person.name.toLocaleLowerCase() === name);
  const wallets = new Set(matches.map(person => promotionRecordWallet(state, person.wallet)));
  if (wallets.size > 1) throw new Error('More than one person uses that name; enter their wallet or ENS');
  if (!matches.length) throw new Error('Name not found. Enter a wallet or ENS and add their display name below');
  return { wallet: [...wallets][0], name: matches[0].name };
}

export async function readCampaignExpansion({ state, campaign, proposed, w }) {
  if (state.features?.campaignManagement !== 'campaign-management-v1') throw new Error('Campaign management backend update is required');
  const router = new w.ethers.Contract(SETTLEMENT_ROUTER_ADDRESS, ROUTER_ABI, w.provider);
  const fundId = w.ethers.id(campaign.fund);
  const [fund, paused] = await Promise.all([router.funds(fundId), router.paused()]);
  if (!(fund.exists ?? fund[2]) || !(fund.active ?? fund[1]) || paused) throw new Error('Campaign fund is missing, inactive or paused');
  const assets = await Promise.all(Object.entries(campaignAssetBudgets(proposed)).filter(([, units]) => BigInt(units) > 0n)
    .map(async ([id, units]) => {
      const asset = CAMPAIGN_ASSETS[id];
      if (!await router.approvedAssets(asset.address)) throw new Error(`${asset.symbol} is not approved on the campaign fund`);
      const balance = await router.fundBalances(fundId, asset.address);
      const outstanding = BigInt(units) - BigInt(campaign.assetTotals?.[id]?.paidUnits || 0);
      const funding = referralFundAvailability({ balanceUnits: balance, asset: id, budgetUnits: outstanding,
        campaigns: state.campaigns.filter(item => item.id !== campaign.id) });
      return { asset, ...funding };
    }));
  const rewards = promotionSupporterRewards(proposed);
  if (!rewards) throw new Error('Campaign gift rules are unavailable');
  if (rewards.length && !nftEscrowReady(state.features)) throw new Error('Campaign NFT escrow is unavailable');
  const lots = await Promise.all(rewards.map(async token => {
    const lot = await readEscrowLot({ ethers: w.ethers, provider: w.provider, id: campaign.id, token });
    const empty = /^0x0{40}$/i.test(lot.depositor) && lot.held === 0n;
    if (!lot.accepted || !empty && !same(lot.depositor, w.address)) throw new Error('Supporter escrow collection or depositor does not match');
    const needed = BigInt(referralSupporterOutstanding(proposed, token));
    return { ...lot, token, missing: needed > lot.held ? needed - lot.held : 0n };
  }));
  return { assets, lots, extendDeadline: lots.some(lot => lot.claimDeadline < Date.parse(proposed.claimDeadline)) };
}

export function campaignExpansionSummary(campaign, proposed, plan) {
  const deposits = Object.fromEntries(plan.assets.map(item => [item.asset.id, item.shortfall.toString()]));
  const exact = totals => Object.entries(totals).map(([asset, units]) =>
    `${contributionAmount(units, asset)} ${CAMPAIGN_ASSETS[asset].symbol}`).join(' + ');
  return `Expand "${campaign.title}"?\nConversion slots: ${campaign.maxAwards} → ${proposed.maxAwards}.\n` +
    `Total budget: ${exact(campaignAssetBudgets(proposed))}.\n` +
    `Deposit needed: ${exact(deposits)} into ${campaign.fund} (shared, admin-recoverable allocation).\n` +
    plan.lots.map(lot => `${lot.missing} additional copies of Supporter #${lot.token.tokenId} (${lot.token.contract}).\n`).join('') +
    `Ends: ${proposed.endsAt}\nClaims close: ${proposed.claimDeadline}\n` +
    `${plan.extendDeadline ? 'The NFT escrow deadline will also be extended.\n' : ''}` +
    'Per-person rates and gift rules stay unchanged. Previously earned gifts and payments remain owed.\n' +
    'Confirm wallet transactions first, then sign the public amendment. Confirmed deposits and deadline extensions remain if the amendment is cancelled. Retry rechecks coverage.';
}

async function resumeNft({ w, id, storage }) {
  const key = `decentbusking:campaign-nft:${w.address.toLowerCase()}:${id}`;
  const pending = JSON.parse(storage.getItem(key) || 'null');
  if (!pending) return { key };
  if (!pending.txHash) throw new Error('NFT broadcast status is unknown. Review wallet history before another transfer');
  const receipt = await w.provider.getTransactionReceipt(pending.txHash);
  if (!receipt) throw new Error(`NFT transaction ${pending.txHash} is pending; do not send again`);
  if (![0, 1].includes(receipt.status)) throw new Error('NFT receipt status is unavailable');
  if (receipt.status === 0) { storage.removeItem(key); throw new Error('Previous NFT transaction reverted; review and retry'); }
  const iface = new w.ethers.Interface(NFT_ESCROW_ABI);
  const proven = (receipt.logs || []).some(log => {
    if (!same(log.address, NFT_ESCROW.address)) return false;
    let event;
    try { event = iface.parseLog(log); } catch { return false; }
    return event?.args.escrowId === nftEscrowId(w.ethers, 'campaign', id) &&
      (pending.token ? event.name === 'Deposited' && same(event.args.token, pending.token.contract) &&
        String(event.args.tokenId) === pending.token.tokenId && same(event.args.depositor, w.address) &&
        event.args.amount === BigInt(pending.quantity) : event.name === 'ClaimDeadlineExtended') &&
      Number(event.args.claimDeadline) * 1000 >= Date.parse(pending.claimDeadline);
  });
  if (!proven) throw new Error('Receipt does not prove the saved NFT operation; it remains locked for review');
  storage.removeItem(key);
  return { key, txHash: pending.txHash };
}

async function nftTransaction({ w, id, token, quantity, claimDeadline, storage, send }) {
  const { key, txHash } = await resumeNft({ w, id, storage });
  if (txHash) return txHash;
  try {
    const operation = { ...(token ? { token, quantity: String(quantity) } : {}), claimDeadline };
    const hash = await send({
      onStage: () => storage.setItem(key, JSON.stringify({ ...operation, txHash: null })),
      onBroadcast: txHash => storage.setItem(key, JSON.stringify({ ...operation, txHash })),
    });
    storage.removeItem(key);
    return hash;
  } catch (error) {
    if (['ACTION_REJECTED', 4001].includes(error.code) && !JSON.parse(storage.getItem(key) || 'null')?.txHash) storage.removeItem(key);
    throw error;
  }
}

export async function depositCampaignMoney({ w, campaign, asset, amount, storage = localStorage, onStep = () => {} }) {
  const controller = createContributionController({ storage, ethers: w.ethers });
  const pending = contributionJournalKey(w.address, campaign.fund, asset);
  if (storage.getItem(pending)) {
    const result = await controller.check({ signer: w.signer, slug: campaign.fund, asset });
    if (result.stage === 'deposit') return result;
    throw new Error(`Previous ${result.stage} transaction checked. Review the amount and retry to deposit`);
  }
  return controller.contribute({ signer: w.signer,
    router: new w.ethers.Contract(SETTLEMENT_ROUTER_ADDRESS, ROUTER_ABI, w.signer),
    token: new w.ethers.Contract(CAMPAIGN_ASSETS.usdc.address, TOKEN_ABI, w.signer),
    slug: campaign.fund, asset, amount, onStep, checkWallet: w.check });
}

export async function fundCampaignExpansion({ w, state, campaign, proposed, approvedPlan, storage = localStorage, onStep = () => {} }) {
  await resumeNft({ w, id: campaign.id, storage });
  // Reconcile earlier broadcasts before computing a new shortage.
  for (const asset of Object.keys(campaignAssetBudgets(proposed))) {
    if (storage.getItem(contributionJournalKey(w.address, campaign.fund, asset))) {
      await createContributionController({ storage, ethers: w.ethers }).check({ signer: w.signer, slug: campaign.fund, asset });
    }
  }
  const plan = await readCampaignExpansion({ state, campaign, proposed, w });
  if (!approvedPlan || plan.assets.some(item => item.shortfall > (approvedPlan.assets.find(a => a.asset.id === item.asset.id)?.shortfall ?? -1n)) ||
      plan.lots.some(item => item.missing > (approvedPlan.lots.find(a => supporterRewardKey(a.token) === supporterRewardKey(item.token))?.missing ?? -1n))) {
    throw new Error('Funding requirements increased after confirmation. Review the updated amounts before proceeding');
  }
  for (const { asset, shortfall } of plan.assets) {
    if (shortfall > 0n) await depositCampaignMoney({ w, campaign, asset: asset.id,
      amount: contributionAmount(shortfall, asset.id), storage, onStep });
  }
  for (const lot of plan.lots.filter(item => item.missing > 0n)) {
    await nftTransaction({ w, id: campaign.id, token: lot.token, quantity: lot.missing, claimDeadline: proposed.claimDeadline, storage, send: journal =>
      depositEscrowLot({ w, id: campaign.id, token: lot.token, quantity: lot.missing, claimDeadline: proposed.claimDeadline, onStep, ...journal }) });
  }
  if (plan.extendDeadline && !plan.lots.some(lot => lot.missing > 0n)) {
    await nftTransaction({ w, id: campaign.id, claimDeadline: proposed.claimDeadline, storage, send: journal =>
      extendEscrowDeadline({ w, id: campaign.id, claimDeadline: proposed.claimDeadline, onStep, ...journal }) });
  }
  await w.check();
  const checked = await readCampaignExpansion({ state, campaign, proposed, w });
  if (checked.extendDeadline || checked.assets.some(item => item.shortfall > 0n) || checked.lots.some(item => item.missing > 0n)) {
    throw new Error('Confirmed transactions are not yet reflected in campaign coverage. Retry to recheck; do not deposit manually');
  }
}

export async function addCampaignSupporters({ w, campaign, token, quantity, storage = localStorage, onStep = () => {} }) {
  if (!(promotionSupporterRewards(campaign) || []).some(item => supporterRewardKey(item) === supporterRewardKey(token))) {
    throw new Error('Only gifts already promised by this campaign can be added');
  }
  return nftTransaction({ w, id: campaign.id, token, quantity, claimDeadline: campaign.claimDeadline, storage, send: journal =>
    depositEscrowLot({ w, id: campaign.id, token, quantity, claimDeadline: campaign.claimDeadline, onStep, ...journal }) });
}

export async function readCampaignToken(w, address) {
  if (!/^0x[0-9a-f]{40}$/i.test(address) || /^0x0{40}$/i.test(address)) throw new Error('Enter a Base ERC-20 contract address');
  if (same(address, CAMPAIGN_ASSETS.usdc.address)) throw new Error('Choose USDC from the asset list to use its existing receipt recovery');
  const token = new w.ethers.Contract(address, TOKEN_ABI, w.provider);
  const router = new w.ethers.Contract(SETTLEMENT_ROUTER_ADDRESS, ROUTER_ABI, w.provider);
  if (!await router.approvedAssets(address)) throw new Error('This ERC-20 is not approved by the settlement router; no tokens were requested');
  const [decimals, symbol] = await Promise.all([token.decimals(), token.symbol()]);
  if (!Number.isSafeInteger(Number(decimals)) || Number(decimals) < 0 || Number(decimals) > 36 ||
      typeof symbol !== 'string' || !symbol.trim() || symbol.length > 32) throw new Error('Token metadata is invalid');
  return { address, decimals: Number(decimals), symbol };
}

export async function depositCampaignToken({ w, campaign, asset, amount, storage = localStorage, onStep = () => {} }) {
  if (!new RegExp(`^(?:0|[1-9]\\d{0,9})(?:\\.\\d{1,${Math.max(1, asset.decimals)}})?$`).test(amount)) throw new Error('Enter a positive token amount with no extra decimal places');
  const amountUnits = w.ethers.parseUnits(amount, asset.decimals);
  if (amountUnits <= 0n) throw new Error('Enter a positive token amount');
  const key = `decentbusking:campaign-token:${w.address.toLowerCase()}:${campaign.fund}:${asset.address.toLowerCase()}`;
  let operation = JSON.parse(storage.getItem(key) || 'null');
  const verify = async () => {
    if (!operation.txHash) throw new Error('Token broadcast status is unknown; review wallet history before retrying');
    const receipt = await w.provider.getTransactionReceipt(operation.txHash);
    if (!receipt) throw new Error(`Token transaction ${operation.txHash} is pending; do not send again`);
    if (receipt.status === 0) { storage.removeItem(key); throw new Error('Token transaction reverted; review and retry'); }
    if (receipt.status !== 1) throw new Error('Token transaction did not confirm successfully');
    if (operation.stage === 'deposit') {
      const iface = new w.ethers.Interface([...ROUTER_ABI, ...TOKEN_ABI]);
      const events = receipt.logs.flatMap(log => {
        try { const event = iface.parseLog(log); return event ? [{ address: log.address, event }] : []; } catch { return []; }
      });
      const funded = events.some(({ address, event }) => same(address, SETTLEMENT_ROUTER_ADDRESS) && event.name === 'FundFunded' &&
        event.args.fundId === w.ethers.id(campaign.fund) && same(event.args.asset, asset.address) &&
        same(event.args.funder, w.address) && event.args.amount === BigInt(operation.amountUnits));
      const transferred = events.some(({ address, event }) => same(address, asset.address) && event.name === 'Transfer' &&
        same(event.args.from, w.address) && same(event.args.to, SETTLEMENT_ROUTER_ADDRESS) && event.args.value === BigInt(operation.amountUnits));
      if (!funded || !transferred) throw new Error('Receipt does not prove the exact token deposit; it remains locked for review');
    }
    storage.removeItem(key);
    return { txHash: operation.txHash, stage: operation.stage };
  };
  if (operation) return verify();
  try {
    await depositSettlementToken({ signer: w.signer, owner: w.address,
      router: new w.ethers.Contract(SETTLEMENT_ROUTER_ADDRESS, ROUTER_ABI, w.signer),
      token: new w.ethers.Contract(asset.address, TOKEN_ABI, w.signer),
      symbol: asset.symbol, fundId: w.ethers.id(campaign.fund), amountUnits, onStep, checkWallet: w.check,
      onStage: stage => { operation = { stage, amountUnits: String(amountUnits), txHash: null }; storage.setItem(key, JSON.stringify(operation)); },
      onBroadcast: ({ txHash }) => { operation.txHash = txHash; storage.setItem(key, JSON.stringify(operation)); },
    });
    return await verify();
  } catch (error) {
    if (['ACTION_REJECTED', 4001].includes(error.code) && !operation?.txHash) storage.removeItem(key);
    throw error;
  }
}
