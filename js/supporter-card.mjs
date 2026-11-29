// In-app Supporter DNFT card: opened from the Supporter tokens hidden in the
// town square (and anywhere else via window.DecentSupporterCard.open({ project })).
// Listing checks and the purchase flow are the About modal's reviewed code.
import { buySupporterListing, loadVerifiedSupporterListing } from './components/about-override.js?v=20261129-town-square-buy';

const SITE = new URL('../', import.meta.url).href;
const BALANCE_ABI = ['function balanceOf(address account, uint256 id) view returns (uint256)'];

const CSS = `
.supporter-card-overlay{position:fixed;inset:0;z-index:300;display:grid;place-items:center;background:radial-gradient(circle at 50% 40%,#0d1a2acc,#04050bf2);backdrop-filter:blur(4px);animation:sc-in .35s ease-out}
.supporter-card{position:relative;width:min(360px,calc(100vw - 32px));padding:34px 28px 24px;border-radius:24px;background:linear-gradient(160deg,#121528,#0a0b16);border:1px solid #7ef0e633;box-shadow:0 30px 80px #000c,0 0 60px #7ef0e61a;color:#f3ecd8;text-align:center;font:14px/1.4 var(--font-body,system-ui)}
.supporter-card .sc-art{width:168px;height:168px;margin:0 auto 18px;border-radius:50%;overflow:hidden;box-shadow:0 0 0 3px #7ef0e6,0 0 36px #7ef0e688;animation:sc-float 6s ease-in-out infinite}
.supporter-card .sc-art img{width:100%;height:100%;object-fit:cover;display:block}
.supporter-card h2{margin:0;font:700 19px/1.2 Georgia,serif;letter-spacing:.3px}
.supporter-card .sc-meta{margin:8px 0 18px;display:flex;justify-content:center;gap:8px;flex-wrap:wrap}
.supporter-card .sc-meta span{padding:3px 10px;border-radius:999px;background:#ffffff0d;color:#b9b2a0;font-size:12px}
.supporter-card .sc-price{font:700 26px/1 Georgia,serif;color:#e8b74a;min-height:26px}
.supporter-card .sc-left{margin-top:4px;color:#9a937f;font-size:12px;min-height:16px}
.supporter-card .sc-buy{margin-top:18px;width:100%;padding:12px 16px;border:0;border-radius:14px;background:linear-gradient(90deg,#7ef0e6,#e8b74a);color:#10121f;font:800 15px/1 var(--font-body,system-ui);cursor:pointer}
.supporter-card .sc-buy:disabled{opacity:.45;cursor:default}
.supporter-card .sc-status{margin-top:10px;min-height:18px;font-size:12px;color:#aaa}
.supporter-card .sc-hold{margin-top:14px;padding:10px 12px;border-radius:12px;background:#7ef0e612;color:#bff7f1;font-size:12px}
.supporter-card .sc-hold[hidden]{display:none}
.supporter-card .sc-links{margin-top:16px;display:flex;justify-content:center;flex-wrap:wrap;gap:8px 18px;font-size:13px}
.supporter-card .sc-links a{color:#7ef0e6;text-decoration:none}
.supporter-card .sc-close{position:absolute;top:12px;right:14px;width:32px;height:32px;border:0;border-radius:50%;background:#ffffff0f;color:#f3ecd8;font-size:18px;cursor:pointer}
@keyframes sc-in{from{opacity:0}}
.supporter-card-overlay[hidden]{display:none}
@keyframes sc-float{50%{transform:translateY(-6px) rotate(2deg)}}
@media (prefers-reduced-motion:reduce){.supporter-card-overlay,.supporter-card .sc-art{animation:none}}
`;

let overlay = null;

let current = null;

// DecentBusking's own Supporter, or a sister project from config.supporterListings.
function supporterEntry(project) {
  const base = window.DecentConfig?.supporterDnft || {};
  const own = { project: 'DecentBusking', name: 'DecentBusking v1.0.0 Supporter DNFT', tokenId: base.tokenId || '75',
    listingId: base.listingId || null, image: 'img/supporters/decentbusking.jpg', edition: 'edition of 100',
    repo: 'https://github.com/TheJollyLaMa/DecentBusking', site: 'https://thejollylama.github.io/DecentBusking/' };
  if (!project || project === 'DecentBusking') return own;
  return (window.DecentConfig?.supporterListings || []).find(l => l.project === project) || own;
}

function build() {
  const style = document.createElement('style');
  style.textContent = CSS;
  document.head.append(style);
  overlay = document.createElement('div');
  overlay.className = 'supporter-card-overlay';
  overlay.hidden = true;
  overlay.innerHTML = `
    <div class="supporter-card" role="dialog" aria-modal="true" aria-labelledby="sc-title">
      <button class="sc-close" type="button" aria-label="Close">×</button>
      <div class="sc-art"><img alt=""></div>
      <h2 id="sc-title"></h2>
      <div class="sc-meta"><span>◆ Base</span><span class="sc-token"></span><span class="sc-edition"></span></div>
      <div class="sc-price"></div>
      <div class="sc-left"></div>
      <button class="sc-buy" type="button" disabled>Buy</button>
      <div class="sc-status" aria-live="polite"></div>
      <div class="sc-hold" hidden></div>
      <div class="sc-links">
        <a class="sc-site" target="_blank" rel="noopener">Website ↗</a>
        <a class="sc-repo" target="_blank" rel="noopener">Source code ↗</a>
        <a class="sc-scan" target="_blank" rel="noopener">Basescan ↗</a>
      </div>
    </div>`;
  overlay.addEventListener('click', event => { if (event.target === overlay) close(); });
  overlay.querySelector('.sc-close').addEventListener('click', close);
  window.addEventListener('keydown', event => {
    if (event.key === 'Escape' && overlay && !overlay.hidden) {
      event.stopPropagation();
      close();
    }
  }, true);
  document.body.append(overlay);
}

function close() {
  if (overlay) overlay.hidden = true;
}

async function showListing() {
  const price = overlay.querySelector('.sc-price');
  const left = overlay.querySelector('.sc-left');
  const buy = overlay.querySelector('.sc-buy');
  const status = overlay.querySelector('.sc-status');
  price.textContent = '…';
  left.textContent = '';
  status.textContent = '';
  buy.disabled = true;
  buy.textContent = 'Buy';
  buy.onclick = null;
  const entry = current;
  if (!entry.listingId) {
    price.textContent = 'Not listed yet';
    status.textContent = 'This Supporter is not on sale right now.';
    return;
  }
  try {
    const result = await loadVerifiedSupporterListing(entry.listingId);
    if (current !== entry) return;
    if (!result.ok) {
      price.textContent = '—';
      status.textContent = result.message;
      return;
    }
    price.textContent = result.priceLabel;
    left.textContent = `${result.listing.available} left`;
    buy.disabled = false;
    buy.textContent = `Buy · ${result.priceLabel}`;
    buy.onclick = async () => {
      await buySupporterListing(result.id, result.listing.priceAmount, buy, status);
      showHolding();
    };
  } catch (err) {
    console.warn('[supporter-card] listing unavailable:', err);
    price.textContent = '—';
    status.textContent = 'Could not load the listing. Try again shortly.';
  }
}

async function showHolding() {
  const hold = overlay.querySelector('.sc-hold');
  hold.hidden = true;
  const snapshot = window.DecentHead?.getWallet?.()?.snapshot?.();
  const owner = snapshot?.connected ? snapshot.address : null;
  const ethers = window.ethers;
  const config = window.DecentConfig?.supporterDnft;
  const entry = current;
  if (!owner || !ethers || !config?.contract) return;
  const provider = new ethers.JsonRpcProvider(window.DecentConfig.rpcUrl || 'https://mainnet.base.org');
  try {
    const nft = new ethers.Contract(config.contract, BALANCE_ABI, provider);
    const held = await nft.balanceOf(owner, BigInt(entry.tokenId));
    if (held > 0n && current === entry) {
      hold.textContent = `✦ You hold ${held}. Listing yours for sale is coming soon.`;
      hold.hidden = false;
    }
  } catch (err) {
    console.warn('[supporter-card] balance unavailable:', err);
  } finally {
    provider.destroy();
  }
}

export function openSupporterCard({ project } = {}) {
  if (!overlay) build();
  current = supporterEntry(project);
  const contract = window.DecentConfig?.supporterDnft?.contract || '0xe63EC9f8228720bAAC2fD528C0A6d06B3Dc5439B';
  overlay.querySelector('.sc-art img').src = new URL(current.image, SITE).href;
  overlay.querySelector('#sc-title').textContent = current.name.replace(/ DNFT$/, '');
  overlay.querySelector('.sc-token').textContent = `#${current.tokenId}`;
  const edition = overlay.querySelector('.sc-edition');
  edition.textContent = current.edition || current.project;
  overlay.querySelector('.sc-scan').href = `https://basescan.org/token/${contract}?a=${current.tokenId}`;
  overlay.querySelector('.sc-repo').href = current.repo;
  overlay.querySelector('.sc-site').href = current.site || current.repo;
  overlay.hidden = false;
  overlay.querySelector('.sc-close').focus();
  showListing();
  showHolding();
}

window.DecentSupporterCard = { open: openSupporterCard };
