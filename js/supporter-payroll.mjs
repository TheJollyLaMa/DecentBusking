// Earned referral Supporter tokens, listed in the dev payroll queue and sent directly from the admin wallet.
import { SUPPORTER_REWARD, SUPPORTER_REWARD_ABI, supporterRewardQueue, supporterRewardKey, promotionSupporterRewards, isBuskingCampaign, isMixedAssetReferral } from './promotions.mjs?v=20261123-supporter-queue';
import { NFT_ESCROW, NFT_ESCROW_ABI, nftEscrowId, nftEscrowReady, supporterWorkLabel, readEscrowLot, depositEscrowLot,
  reclaimEscrowLot } from './nft-escrow.mjs?v=20261201-nft-escrow';
import { getBaseReadProvider } from './base-chain.mjs?v=20261018-shared-provider';
import { fetchPromotionsState, signedPromotionCommand, promotionWallet } from './promotions-ui.mjs?v=20261126-eth-gifts';
import { isAdminWallet } from './admin-access.mjs';
import { setPayrollBadge } from './payroll-badges.mjs';

const rewardKey = item => item.tokenKey || supporterRewardKey(item.token);
const journalKey = item => `decentbusking:supporter-delivery:${item.campaignId}:${item.wallet}${rewardKey(item) === supporterRewardKey() ? '' : `:${rewardKey(item)}`}`;
const short = wallet => `${wallet.slice(0, 6)}…${wallet.slice(-4)}`;
const delivered = (state, item) => supporterRewardQueue((state.campaigns || []).filter(isBuskingCampaign))
  .find(entry => entry.campaignId === item.campaignId && entry.wallet === item.wallet && rewardKey(entry) === rewardKey(item))?.status === 'delivered';

export function createSupporterPayroll({ root, fetchState = fetchPromotionsState, sign = signedPromotionCommand,
  getWallet = promotionWallet, storage = globalThis.localStorage, ask = globalThis.prompt, confirmAction = globalThis.confirm,
  isBusy = () => false, setBusy = () => {}, now = Date.now,
  readLot = ({ campaign, token }) => readEscrowLot({ ethers: globalThis.ethers, provider: getBaseReadProvider(), id: campaign.id, token }) } = {}) {
  let state = null;
  let lots = new Map();
  let lotRead = 0;
  let busy = false;
  let line = null;
  const status = (text, error = false) => {
    if (line) { line.textContent = text; line.classList.toggle('is-error', error); }
  };
  const command = async c => {
    state = await sign({ revision: state.revision, ...c });
    return state;
  };
  const journal = item => {
    try { return JSON.parse(storage.getItem(journalKey(item)) || 'null'); }
    catch { throw new Error('Supporter transfer journal is invalid; inspect wallet history before proceeding'); }
  };

  const lotKey = (campaignId, token) => `${campaignId}|${supporterRewardKey(token)}`;
  const escrowCampaigns = () => nftEscrowReady(state?.features) ? (state.campaigns || [])
    .filter(c => isBuskingCampaign(c) && ['published', 'paused', 'closed'].includes(c.status) && promotionSupporterRewards(c)?.length) : [];
  // Copies still promised: pinner caps at maxAwards; referral baskets follow earned wallets.
  const stillOwed = (campaign, token) => {
    const key = supporterRewardKey(token);
    const deliveries = campaign.supporterToken?.deliveries || [];
    const delivered = deliveries.filter(d => (d.tokenKey || supporterRewardKey()) === key && d.status === 'delivered').length;
    if (campaign.template === 'pinner') return Math.max(0, Number(campaign.maxAwards || 0) - delivered);
    return (campaign.supporterToken?.eligibleWallets || []).length - delivered;
  };
  async function readLots() {
    const read = ++lotRead;
    const next = new Map();
    await Promise.all(escrowCampaigns().flatMap(campaign => promotionSupporterRewards(campaign).map(async token => {
      try { next.set(lotKey(campaign.id, token), await readLot({ campaign, token })); }
      catch (error) { next.set(lotKey(campaign.id, token), { error: error.shortMessage || error.message }); }
    })));
    if (read === lotRead) lots = next;
  }

  async function sendFromEscrow(item, w, reward, tokenId, quantity) {
    const escrow = new w.ethers.Contract(NFT_ESCROW.address, NFT_ESCROW_ABI, w.signer);
    const escrowId = nftEscrowId(w.ethers, 'campaign', item.campaignId);
    const args = [escrowId, reward.contract, tokenId, item.recipient || item.wallet, quantity,
      w.ethers.id(supporterWorkLabel(item.campaignId, item.wallet, rewardKey(item)))];
    await escrow.release.staticCall(...args);
    return { contract: escrow, method: 'release', args };
  }

  async function send(item) {
    const w = await getWallet();
    if (!isAdminWallet(w.address)) throw new Error('Connect the admin wallet');
    if (storage.getItem(journalKey(item))) throw new Error('A transfer is unresolved. Check its receipt before retrying.');
    const reward = item.token || SUPPORTER_REWARD;
    const token = new w.ethers.Contract(reward.contract, SUPPORTER_REWARD_ABI, w.signer);
    const tokenId = BigInt(reward.tokenId), quantity = BigInt(reward.quantity);
    const lot = nftEscrowReady(state?.features) ? lots.get(lotKey(item.campaignId, reward)) : null;
    let route;
    if (lot?.held >= quantity) route = await sendFromEscrow(item, w, reward, tokenId, quantity);
    else {
      if (isMixedAssetReferral(state?.campaigns.find(c => c.id === item.campaignId))) {
        throw new Error(lot?.error || 'Required campaign NFT escrow balance is unavailable; refresh before retrying');
      }
      if (await token.balanceOf(w.address, tokenId) < quantity) throw new Error(`Admin wallet holds no Supporter #${tokenId}`);
      route = { contract: token, method: 'safeTransferFrom', args: [w.address, item.recipient || item.wallet, tokenId, quantity, '0x'] };
      await token.safeTransferFrom.staticCall(...route.args);
    }
    state = await fetchState();
    const prepared = await command({ action: 'prepare-supporter', campaignId: item.campaignId, wallet: item.wallet, tokenKey: rewardKey(item),
      expectedRecipient: item.recipient || item.wallet });
    if (item.recipient) {
      const delivery = prepared.campaigns?.find(c => c.id === item.campaignId)?.supporterToken?.deliveries?.find(d =>
        d.wallet === item.wallet && (d.tokenKey || supporterRewardKey()) === rewardKey(item));
      if (delivery?.status !== 'transfer-pending' || delivery.preparedWallet !== item.recipient) throw new Error('Worker did not confirm the Supporter recipient');
    }
    await w.check();
    storage.setItem(journalKey(item), JSON.stringify({ status: 'awaiting-wallet' }));
    let tx;
    try { tx = await route.contract[route.method](...route.args); } catch (error) {
      if (error.code === 'ACTION_REJECTED' || error.code === 4001) storage.removeItem(journalKey(item));
      throw error;
    }
    try { storage.setItem(journalKey(item), JSON.stringify({ hash: tx.hash })); }
    catch (error) { throw new Error(`Sent as ${tx.hash}, but the browser journal failed: ${error.message}. Check this hash; do not send again.`); }
    status(`🎖 ${route.method === 'release' ? 'Releasing from escrow' : 'Sending'}… ${tx.hash.slice(0, 10)}… Do not send again.`);
    const firstCheck = await command({ action: 'reconcile-supporter', campaignId: item.campaignId, wallet: item.wallet, tokenKey: rewardKey(item), txHash: tx.hash });
    if (delivered(firstCheck, item)) {
      storage.removeItem(journalKey(item));
      return;
    }
    await tx.wait(2, 120000);
    await w.check();
    if (delivered(await command({ action: 'reconcile-supporter', campaignId: item.campaignId,
      wallet: item.wallet, tokenKey: rewardKey(item), txHash: tx.hash }), item)) storage.removeItem(journalKey(item));
    else return 'transfer-pending';
  }

  async function check(item) {
    const savedHash = item.txHash || journal(item)?.hash || '';
    const hash = String(ask?.('Transaction hash for this Supporter transfer (update it if replaced)', savedHash) || '').trim();
    if (!hash) throw new Error('Enter the transaction hash, or release if wallet history shows nothing was sent');
    state = await fetchState();
    const next = await command({ action: 'reconcile-supporter', campaignId: item.campaignId, wallet: item.wallet, tokenKey: rewardKey(item), txHash: hash });
    const entry = supporterRewardQueue((next.campaigns || []).filter(isBuskingCampaign)).find(e => e.campaignId === item.campaignId && e.wallet === item.wallet && rewardKey(e) === rewardKey(item));
    if (!entry) throw new Error('Supporter transfer is missing from the queue; check wallet history and do not send again');
    if (entry.status !== 'transfer-pending') storage.removeItem(journalKey(item));
    else {
      if (!entry.txHash) throw new Error('Pending transfer has no recorded hash; check wallet history and do not send again');
      storage.setItem(journalKey(item), JSON.stringify({ hash: entry.txHash }));
      return 'transfer-pending';
    }
  }

  async function escrowMore(lot) {
    const w = await getWallet();
    if (!isAdminWallet(w.address)) throw new Error('Connect the admin wallet');
    const suggested = Math.max(1, lot.owed - Number(lot.held || 0n));
    const answer = String(ask?.(`How many ${lot.token.name || `Supporter #${lot.token.tokenId}`} copies to lock in escrow for “${lot.campaign.title}”? They return to you after claims close.`, String(suggested)) || '').trim();
    if (!answer) return;
    if (!/^[1-9]\d{0,4}$/.test(answer)) throw new Error('Enter a whole number of copies');
    await depositEscrowLot({ w, id: lot.campaign.id, token: lot.token, quantity: answer,
      claimDeadline: lot.campaign.claimDeadline, onStep: status });
  }
  async function reclaim(lot) {
    const w = await getWallet();
    if (!isAdminWallet(w.address)) throw new Error('Connect the admin wallet');
    if (!confirmAction?.(`Return ${lot.held} escrowed copies of ${lot.token.name || `Supporter #${lot.token.tokenId}`} from “${lot.campaign.title}” to the admin wallet?`)) return;
    await reclaimEscrowLot({ w, id: lot.campaign.id, token: lot.token, quantity: lot.held, onStep: status });
  }

  async function release(item) {
    if (!confirmAction?.('Only release if wallet history shows no Supporter transfer was broadcast. Continue?')) return;
    const reason = String(ask?.('What did wallet history show?') || '').trim();
    if (!reason) throw new Error('Record why wallet history confirms nothing was sent');
    state = await fetchState();
    await command({ action: 'release-supporter-preparation', campaignId: item.campaignId, wallet: item.wallet,
      tokenKey: rewardKey(item), confirmNoBroadcast: true, reason });
    storage.removeItem(journalKey(item));
  }

  function render() {
    const doc = root.ownerDocument;
    const items = supporterRewardQueue((state?.campaigns || []).filter(isBuskingCampaign));
    const open = items.filter(item => item.status !== 'delivered');
    const done = items.length - open.length;
    const admin = isAdminWallet();
    root.replaceChildren();
    const el = (tag, className, text = '') => {
      const node = doc.createElement(tag);
      node.className = className;
      node.textContent = text;
      return node;
    };
    const head = el('header', 'supporter-payroll-head');
    const info = el('span', 'supporter-payroll-info', 'ⓘ');
    info.title = 'Earned in referral and pinner campaigns. One of each selected Base Supporter DNFT per eligible wallet, released from the campaign escrow when copies are locked there, otherwise sent from the admin wallet. Delivered after 2 confirmations.';
    head.append(el('h4', '', '🎖 Supporter tokens owed'),
      el('span', 'supporter-payroll-count', `${open.length} owed${done ? ` · ${done} ✅` : ''}`), info);
    setPayrollBadge(head.querySelector('h4'), open.length, `${open.length} Supporter deliveries awaiting admin attention`);
    const list = el('ul', 'supporter-payroll-list');
    for (const item of open) {
      const row = el('li', `supporter-payroll-row is-${item.status}`);
      const who = el('span', 'supporter-payroll-who', `👽 ${item.name || short(item.wallet)}`);
      who.title = item.recipient || item.wallet;
      if (item.recipient) who.textContent += ` → ${short(item.recipient)}`;
      const what = el('span', 'supporter-payroll-what', `🎖 ${item.token?.name || `Supporter #${item.token?.tokenId || '75'}`} ×1 · ${item.title || 'Referral Campaign'}`);
      const actions = el('span', 'supporter-payroll-actions');
      setPayrollBadge(actions, 1, 'Supporter delivery or receipt check needed');
      const button = (label, title, fn) => {
        const b = el('button', 'payroll-btn payroll-btn-secondary supporter-payroll-btn', label);
        b.type = 'button';
        b.title = title;
        b.disabled = !admin || busy || isBusy();
        b.addEventListener('click', () => run(fn, item));
        actions.append(b);
      };
      if (item.status === 'owed') button('🎖 Send', 'Send 1 Supporter from the admin wallet', send);
      else {
        button('🔎 Check', 'Check the transfer receipt', check);
        let journaled = true;
        try { journaled = Boolean(journal(item)?.hash); } catch {}
        if (!item.txHash && !journaled) button('↩', 'Release an unsent transfer after checking wallet history', release);
      }
      row.append(who, what, actions);
      list.append(row);
    }
    const escrowRows = [];
    for (const campaign of escrowCampaigns()) {
      for (const token of promotionSupporterRewards(campaign)) {
        const lot = lots.get(lotKey(campaign.id, token));
        const owed = stillOwed(campaign, token);
        const row = el('li', 'supporter-payroll-row supporter-escrow-row');
        const label = token.name || `Supporter #${token.tokenId}`;
        const held = lot?.held ?? null;
        const closed = lot?.claimDeadline ? now() >= lot.claimDeadline : false;
        row.append(el('span', 'supporter-payroll-who', `🔒 ${campaign.title}`),
          el('span', 'supporter-payroll-what', lot?.error ? `🎖 ${label} · escrow unreadable (${lot.error})`
            : lot?.accepted === false && !held ? `🎖 ${label} · collection not allowlisted for escrow; sent from the admin wallet`
            : held === null ? `🎖 ${label} · reading escrow…`
            : `🎖 ${label} · ${held} locked · ${owed} still promised${closed ? ' · claims closed' : ''}`));
        const actions = el('span', 'supporter-payroll-actions');
        const button = (text, title, fn) => {
          const b = el('button', 'payroll-btn payroll-btn-secondary supporter-payroll-btn', text);
          b.type = 'button'; b.title = title;
          b.disabled = !admin || busy || isBusy() || held === null;
          b.addEventListener('click', () => run(fn, { campaign, token, owed, held }));
          actions.append(b);
        };
        if (!closed && lot?.accepted !== false && ['published', 'paused'].includes(campaign.status) && Date.parse(campaign.claimDeadline) > now()) {
          button('🔒 Escrow', 'Lock copies in the shared NFT escrow until claims close; winners are released from there', escrowMore);
        }
        if (held > 0n && closed) button(`↩ Reclaim ${held}`, 'Return unclaimed escrowed copies to the admin wallet', reclaim);
        row.append(actions);
        escrowRows.push(row);
      }
    }
    line = el('p', 'payroll-status supporter-payroll-status');
    const escrowList = el('ul', 'supporter-payroll-list supporter-escrow-list');
    escrowList.append(...escrowRows);
    root.append(head, ...(open.length ? [list] : []), ...(escrowRows.length ? [escrowList] : []), line);
    if (!open.length) status(items.length ? '✅ All earned Supporters delivered' : 'No Supporter tokens owed yet');
  }

  async function run(fn, item) {
    if (busy || isBusy()) { status('Another Payroll action is in progress; wait before sending a Supporter.', true); return; }
    busy = true;
    setBusy(true);
    render();
    status('⏳ Working…');
    let outcome;
    try {
      outcome = await fn(item);
      root.classList.add('is-celebrating');
      setTimeout(() => root.classList.remove('is-celebrating'), 1200);
    } catch (error) {
      busy = false;
      setBusy(false);
      try { state = await fetchState(); } catch {}
      render();
      status(`⚠️ ${error.shortMessage || error.message}`, true);
      return;
    }
    busy = false;
    setBusy(false);
    try { state = await fetchState(); await readLots(); } catch {}
    render();
    status(outcome === 'transfer-pending' ? '⏳ Transfer still confirming' : '✨ Updated');
  }

  return {
    async load() {
      if (busy) return;
      try { state = await fetchState(); render(); await readLots(); if (!busy) render(); }
      catch (error) { state = null; render(); status(`⚠️ Supporter queue unavailable: ${error.message}`, true); }
    },
  };
}

let mounted = null;
export async function loadSupporterPayroll(doc = globalThis.document, options = {}) {
  const root = doc?.getElementById('payroll-supporter-queue');
  if (!root) return;
  try {
    if (mounted?.root !== root) mounted = { root, view: createSupporterPayroll({ root, ...options }) };
    await mounted.view.load();
  } catch (error) {
    root.textContent = `⚠️ Supporter queue unavailable: ${error.message}`;
  }
}
