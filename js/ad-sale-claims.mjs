// A collaborator's share of a DVert's pooled sale and royalties: what is ready to withdraw, shown as a For You card.
// Everything is read from Base: each sale's proceeds wallet says who its collaborators are and what each can claim.
import { POOLED_SALE } from './ad-sale.mjs';
import { POOLED_SALE_ABI } from './ad-sale-mint.mjs';

export const COLLAB_SPLIT_ABI = [
  'function shareBps(address account) view returns (uint16)',
  'function releasable(address token, address account) view returns (uint256)',
  'function released(address token, address account) view returns (uint256)',
  'function release(address token, address account) returns (uint256 amount)',
];
const NFT_ABI = ['function uri(uint256) view returns (string)'];
const READ_ABI = [...POOLED_SALE_ABI, 'function saleCount() view returns (uint256)'];

/** USDC base units as a plain amount: 15000000n → "15", 2500000n → "2.50". */
export function usdcText(units) {
  const whole = units / 1_000_000n, cents = (units % 1_000_000n) / 10_000n;
  return cents ? `${whole}.${String(cents).padStart(2, '0')}` : String(whole);
}

/** Every collaboration sale in which `wallet` holds a share, newest first. A sale that cannot be read is skipped. */
export async function readCollabClaims({ ethers, provider, wallet, fetchName = async () => '' }) {
  const sale = new ethers.Contract(POOLED_SALE.sale, READ_ABI, provider);
  const count = Number(await sale.saleCount());
  const seen = new Set(), claims = [];
  for (let id = count - 1; id >= 0; id--) {
    try {
      const info = await sale.getSale(id);
      const key = info.proceeds.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      const split = new ethers.Contract(info.proceeds, COLLAB_SPLIT_ABI, provider);
      const bps = Number(await split.shareBps(wallet));
      if (!bps) continue;
      const [ready, withdrawn] = await Promise.all([split.releasable(info.payToken, wallet), split.released(info.payToken, wallet)]);
      let name = '';
      try { name = await fetchName(await new ethers.Contract(info.collection, NFT_ABI, provider).uri(info.tokenId)); } catch { name = ''; }
      claims.push({ saleId: String(id), split: info.proceeds, collection: info.collection, tokenId: String(info.tokenId), payToken: info.payToken,
        bps, ready, withdrawn, remaining: info.remaining, open: info.open, unitPrice: info.unitPrice, name: name || `DVert #${info.tokenId}` });
    } catch { /* not a collaboration wallet, or unreadable right now */ }
  }
  return claims;
}

/** Withdraws the wallet's whole ready share. Returns the amount and transaction hash. */
export async function withdrawCollabShare({ ethers, signer, claim, wallet }) {
  const split = new ethers.Contract(claim.split, COLLAB_SPLIT_ABI, signer);
  const amount = await split.releasable(claim.payToken, wallet);
  if (amount === 0n) throw new Error('Nothing to withdraw right now');
  const receipt = await (await split.release(claim.payToken, wallet)).wait();
  if (receipt?.status !== 1) throw new Error('The withdrawal did not confirm');
  return { amount, hash: receipt.hash };
}

export function renderCollabClaimCard(claim, { doc = document, onWithdraw, marketUrl = 'https://thejollylama.github.io/DecentMarket/' } = {}) {
  const el = (tag, className, text) => { const node = doc.createElement(tag); if (className) node.className = className; if (text !== undefined) node.textContent = text; return node; };
  const card = el('article', 'inbox-referral inbox-collab');
  card.dataset.collabSale = claim.saleId;
  const head = el('header', 'inbox-referral-head');
  head.append(el('span', 'inbox-badge', '🪙'), el('strong', 'inbox-referral-title', claim.name), el('span', 'inbox-chip', `${claim.bps / 100}% yours`));
  const amount = el('p', 'inbox-collab-amount', `${usdcText(claim.ready)} USDC`);
  const detail = el('p', 'inbox-collab-detail', claim.ready > 0n ? 'ready to withdraw from sales and royalties' : 'Nothing to withdraw yet');
  const meta = el('p', 'inbox-collab-meta', `${usdcText(claim.withdrawn)} USDC withdrawn so far · ${claim.open ? `${claim.remaining.toLocaleString('en-US')} editions still for sale at ${usdcText(claim.unitPrice)} USDC` : 'sale closed'}`);
  const status = el('output', 'inbox-collab-status');
  status.setAttribute('role', 'status');
  const row = el('div', 'inbox-collab-actions');
  const button = el('button', 'inbox-collab-withdraw', `⬇ Withdraw ${usdcText(claim.ready)} USDC`);
  button.type = 'button';
  button.hidden = claim.ready === 0n;
  const link = el('a', 'inbox-collab-link', '🛒 Sale page');
  link.href = `${marketUrl}?${new URLSearchParams({ chainId: '8453', contract: claim.collection, tokenId: claim.tokenId })}`;
  link.target = '_blank'; link.rel = 'noopener';
  row.append(button, link);
  button.addEventListener('click', async () => {
    button.disabled = true;
    status.textContent = 'Confirm the withdrawal in your wallet…';
    try {
      const done = await onWithdraw(claim);
      amount.textContent = '0 USDC';
      detail.textContent = `✅ ${usdcText(done.amount)} USDC sent to your wallet`;
      button.hidden = true;
      status.textContent = '';
      card.dispatchEvent(new CustomEvent('collab-withdrawn', { bubbles: true, detail: done }));
    } catch (error) {
      status.textContent = error.code === 4001 || error.code === 'ACTION_REJECTED' ? 'Withdrawal cancelled. Nothing was sent.' : error.shortMessage || error.message;
      button.disabled = false;
    }
  });
  card.append(head, amount, detail, meta, row, status);
  return card;
}
