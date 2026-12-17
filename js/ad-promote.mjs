// Step 8 of the DVert Studio: after the mint, run the ad on DVert radio and take it to Decent OutReach (DReach).
export const DREACH_WIDGET_URL = 'https://thejollylama.github.io/DecentCanopy/dreach/web/index.html';
export const DREACH_BANNER_URL = 'https://thejollylama.github.io/DecentCanopy/dreach/web/assets/dreach-ens-banner.webp';
export const MARKET_URL = 'https://thejollylama.github.io/DecentMarket/';

export const adSaleUrl = (contract, tokenId) => `${MARKET_URL}?${new URLSearchParams({ chainId: '8453', contract, tokenId: String(tokenId) })}`;

/**
 * The opener for an outreach message: the ad to watch, who made it, and where to buy its commemorative token.
 * Plain text, so it can be pasted into a DReach campaign or read aloud in a voice-email.
 */
export function adKitText({ title, cid, gateway, contract, tokenId, collaborators = [], links = [], sale = null }) {
  const names = collaborators.map(person => person.name).filter(Boolean);
  const by = names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0] || '';
  return [
    `🎬 ${title}${by ? `, made by ${by}` : ''}`,
    `Watch: ${gateway}${cid}`,
    ...(tokenId ? [`🪙 Buy a commemorative edition of this collaboration${sale ? ` (${sale.priceUsdc} USDC on Base, ${sale.pool.toLocaleString('en-US')} available)` : ''}: ${adSaleUrl(contract, tokenId)}`] : []),
    ...links.filter(link => !/DecentMarket\/?\?/.test(link.url)).map(link => `🔗 ${link.label}: ${link.url}`),
  ].join('\n');
}

/**
 * The hosted DReach widget asks its same-origin host for the connected wallet through `CanopyDReach.identity` and
 * listens for `decentcanopy:wallet-change` (names kept from its first host, DecentCanopy). This gives it the Busking wallet.
 * `CanopyDReach.advert` offers the minted ad, so a new OutReach multi-project campaign email opens with it.
 */
export function mountDReachHost(win = window, doc = document) {
  if (!win.CanopyDReach) {
    win.CanopyDReach = { get identity() { return { address: (win._wallet?.address || '').toLowerCase(), ens: '' }; } };
    for (const name of ['wallet-connected', 'wallet-disconnected']) {
      doc.addEventListener(name, () => win.dispatchEvent(new Event('decentcanopy:wallet-change')));
    }
  }
  return win.CanopyDReach;
}

/**
 * Loads the newest deployed OutReach into its frame, so a studio left open across a deploy picks it up in place.
 * A plain reload can reuse modules from the browser's 10-minute cache, so the same-origin files the frame loaded are
 * fetched fresh first. OutReach keeps its sign-in in this tab's sessionStorage, so it survives the reload.
 */
export async function reloadDReach(frame) {
  const src = frame.dataset.src, root = new URL('..', src).href;
  try {
    const win = frame.contentWindow;
    const files = [win.location.href, ...win.performance.getEntriesByType('resource').map(entry => entry.name)]
      .filter(url => url.startsWith(root) && /\.(m?js|css|html|json)$/.test(new URL(url).pathname));
    await Promise.all([...new Set(files)].map(url => win.fetch(url, { cache: 'reload' }).catch(() => null)));
  } catch (error) { if (error.name !== 'SecurityError') throw error; }
  frame.src = src;
}

/** The minted ad in the shape OutReach reads from `CanopyDReach.advert`; null until the owner has minted it. */
export const dreachAdvert = (minted, title, contract = minted?.contract) => minted?.status === 'minted' && contract
  ? { v: 1, contract, tokenId: String(minted.tokenId), title: String(title || '').slice(0, 120) } : null;
