// Payroll → ⇍⇒ Wallet migrations: the admin half of a migration, plus a light-blue badge trail
// (left ankh → Payroll → this section) whenever a migrator has finished and is waiting on the admin.
import { isAdminWallet } from './admin-access.mjs';
import { configuredNftCollections } from './nft-loader.js';
import { buildMigrationAdminQueueMessage, buildWalletMigrationMessage } from './wallet-migration-data.mjs?v=profile-authority-1';

export const MIGRATION_QUEUE_POLL_MS = 5 * 60 * 1000;
const AUTH_REUSE_MS = 9 * 60 * 1000;
const REGISTRY_EDIT_URL = 'https://github.com/TheJollyLaMa/DecentBusking/edit/main/contributor-accounts.json';
const DJUKE_SONG_ABI = [
  'function getSong(bytes32) view returns ((string audioURI,bool enabled,address[] recipients,uint16[] sharesBps))',
  'function configureSong(bytes32 songId,string audioURI,address[] recipients,uint16[] sharesBps)',
];
const CHIP = { done: '✓ Done', kept: '⤺ Kept on old', 'needs-admin': '🛠 Needs you', unavailable: '⚠ Unavailable', pending: '⏳ Waiting' };
const short = wallet => wallet ? `${wallet.slice(0, 6)}…${wallet.slice(-4)}` : '—';
const service = () => String(globalThis.window?.DecentConfig?.ipfsUploadServiceUrl || '').replace(/\/$/, '');

const BADGE_STYLE = `
 .wallet-migration-anchor { position: relative; }
 .wallet-migration-badge { display: inline-flex; align-items: center; justify-content: center; min-width: 1rem; height: 1rem;
  padding: 0 .2rem; margin-left: .45rem; border-radius: 999px; background: #8fd3ff; color: #06263a; border: 1px solid #d4efff;
  font: 800 .68rem/1 system-ui; vertical-align: middle; pointer-events: none; box-shadow: 0 0 8px #8fd3ff99; }
 .wallet-migration-badge[hidden] { display: none; }
 .wallet-migration-anchor > .wallet-migration-badge { position: absolute; top: -5px; right: -5px; margin: 0; z-index: 3; }
`;

export function renderMigrationBadge(target, count, anchor = false) {
  if (!target) return;
  if (anchor) target.classList.add('wallet-migration-anchor');
  let badge = target.querySelector(':scope > .wallet-migration-badge');
  if (!badge && !count) return;
  if (!badge) {
    badge = target.ownerDocument.createElement('span');
    badge.className = 'wallet-migration-badge';
    badge.setAttribute('role', 'status');
    target.append(badge);
  }
  const text = count ? `⇍⇒ ${count}` : '';
  if (badge.textContent !== text) badge.textContent = text;
  badge.hidden = !count;
  const title = `${count} wallet migration${count === 1 ? '' : 's'} waiting for admin approval · Payroll → Wallet migrations`;
  if (badge.title !== title) { badge.title = title; badge.setAttribute('aria-label', title); }
}

/** Paints the trail wherever it is currently in the DOM, including open header shadow roots. */
export function renderMigrationTrail(doc, count, observe = () => {}) {
  const visit = root => {
    observe(root);
    const host = root === doc ? doc.head : root;
    if ((root === doc || root.querySelector('.ankh-left')) && ![...host.children].some(el => el.matches('[data-wallet-migration-style]'))) {
      const style = doc.createElement('style');
      style.dataset.walletMigrationStyle = '1';
      style.textContent = BADGE_STYLE;
      host.append(style);
    }
    renderMigrationBadge(root.querySelector('.ankh-left'), count, true);
    renderMigrationBadge(root.querySelector('[data-payroll-item]'), count);
    root.querySelectorAll('*').forEach(element => { if (element.shadowRoot) visit(element.shadowRoot); });
  };
  visit(doc);
  doc.querySelectorAll('[data-migration-admin-toggle]').forEach(button => renderMigrationBadge(button.querySelector('.wma-title'), count));
}

function el(doc, tag, props = {}, ...children) {
  const node = doc.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'class') node.className = value;
    else if (key === 'text') node.textContent = value;
    else if (key === 'onclick') node.addEventListener('click', value);
    else if (key in node && !key.includes('-')) node[key] = value;
    else node.setAttribute(key, value);
  }
  node.append(...children.flat().filter(child => child !== null && child !== undefined && child !== false));
  return node;
}

/** Replace every old-wallet recipient with the new wallet, merging shares if the new wallet is already listed. */
export function migratedSongSplit(song, oldWallet, newWallet) {
  const merged = new Map();
  song.recipients.forEach((wallet, index) => {
    const target = wallet.toLowerCase() === oldWallet ? newWallet : wallet.toLowerCase();
    merged.set(target, (merged.get(target) || 0) + Number(song.sharesBps[index]));
  });
  return { recipients: [...merged.keys()], sharesBps: [...merged.values()] };
}

export function createMigrationAdmin({ root, doc = root.ownerDocument, fetchImpl = (...args) => fetch(...args),
  wallet = () => globalThis.window?._wallet, ethersLib = () => globalThis.ethers, onCount = () => {} }) {
  let open = false, busy = false, auth = null, migrations = null, error = '', note = '', count = 0;
  const toggle = el(doc, 'button', { type: 'button', class: 'wma-toggle', 'data-migration-admin-toggle': '', 'aria-expanded': 'false' });
  const body = el(doc, 'div', { class: 'wma-body', hidden: true });
  root.replaceChildren(toggle, body);

  const json = async (path, options = {}) => {
    if (!service()) throw new Error('Migration service URL is not configured');
    const response = await fetchImpl(`${service()}${path}`, { cache: 'no-store', ...options });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || `Migration service returned HTTP ${response.status}`);
    return result;
  };
  const post = (path, payload) => json(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) });
  const admin = () => {
    const current = wallet();
    if (!current?.signer || !isAdminWallet(current.address)) throw new Error('Connect the admin wallet');
    return current;
  };
  async function authorize() {
    if (auth && Date.now() - Date.parse(auth.issuedAt) < AUTH_REUSE_MS && auth.admin === wallet()?.address?.toLowerCase()) return auth;
    const current = admin();
    const issuedAt = new Date().toISOString();
    const address = current.address.toLowerCase();
    const signature = await current.signer.signMessage(buildMigrationAdminQueueMessage({ admin: address, origin: location.origin, issuedAt }));
    auth = { issuedAt, signature, admin: address };
    return auth;
  }
  async function loadQueue() {
    const { issuedAt, signature } = await authorize();
    ({ migrations } = await post('/api/wallet-migration/admin-queue', { issuedAt, signature }));
  }
  async function refreshCount() {
    try {
      const { awaitingAdmin } = await json('/api/wallet-migration/queue');
      count = Number(awaitingAdmin) || 0;
    } catch { count = 0; }
    onCount(count);
    render();
  }
  const run = async task => {
    if (busy) return;
    busy = true; error = ''; render();
    try { await task(); } catch (failure) {
      error = failure?.shortMessage || failure?.reason || failure?.message || String(failure);
    } finally { busy = false; render(); }
  };
  const recheck = async migration => {
    await post('/api/wallet-migration', { action: 'check-identity', migrationId: migration.id });
    await loadQueue();
    await refreshCount();
  };
  const keepOld = (migration, item) => run(async () => {
    const current = admin();
    const fields = { action: 'admin-keep', migrationId: migration.id, oldWallet: migration.oldWallet, newWallet: migration.newWallet,
      nonce: crypto.randomUUID(), issuedAt: new Date().toISOString() };
    const signature = await current.signer.signMessage(buildWalletMigrationMessage({ ...fields, origin: location.origin, detail: item.key }));
    await post('/api/wallet-migration', { ...fields, itemKey: item.key, signature });
    note = `⤺ ${item.label} stays on the old wallet`;
    await loadQueue();
    await refreshCount();
  });
  const updateSplit = (migration, item) => run(async () => {
    const current = admin();
    const ethers = ethersLib();
    const address = globalThis.window?.DecentConfig?.djukeContractAddress;
    if (!ethers || !address) throw new Error('DJuke contract is not configured');
    if (Number(current.chainId) !== 8453) throw new Error('Switch MetaMask to Base');
    const contract = new ethers.Contract(address, DJUKE_SONG_ABI, current.signer);
    const songId = item.key.split(':').pop();
    const song = await contract.getSong(songId);
    if (!song.enabled) throw new Error('This DJuke song is not enabled');
    const next = migratedSongSplit(song, migration.oldWallet, migration.newWallet);
    note = `Confirm the ${item.label.replace(/^DJuke split · /, '')} split in MetaMask…`;
    render();
    const transaction = await contract.configureSong(songId, song.audioURI, next.recipients, next.sharesBps);
    if (Number((await transaction.wait())?.status) !== 1) throw new Error('DJuke split update did not confirm');
    note = '✓ Split updated on Base · the migration re-checks once Base finalizes it';
    await recheck(migration);
  });

  const updateRoyalty = (migration, item) => run(async () => {
    const current = admin();
    if (Number(current.chainId) !== 8453) throw new Error('Switch MetaMask to Base');
    const cfg = globalThis.window.DecentConfig;
    const [, address, tokenId] = /^identity:royalty:nft:(0x[0-9a-f]{40}):(\d+)$/.exec(item.key) || [];
    if (!address || !configuredNftCollections(cfg).some(entry => entry.chainId === 8453 && entry.contractAddress === address)) {
      throw new Error('Unknown royalty collection');
    }
    const ethers = ethersLib();
    const contract = new ethers.Contract(address, [
      'function royaltyInfo(uint256,uint256) view returns(address,uint256)',
      'function setTokenRoyalty(uint256,address,uint96)',
    ], current.signer);
    const [receiver, bps] = await contract.royaltyInfo(tokenId, 10000);
    if (receiver.toLowerCase() !== migration.oldWallet || Number(bps) !== item.bps || !item.bps) {
      throw new Error('Royalty changed. Re-check the migration before updating it.');
    }
    note = `Confirm the ${item.bps / 100}% royalty for #${tokenId} in MetaMask…`;
    render();
    const transaction = await contract.setTokenRoyalty(tokenId, migration.newWallet, bps);
    if (Number((await transaction.wait())?.status) !== 1) throw new Error('Royalty update did not confirm');
    note = '✓ Royalty updated · waiting for Base finality';
    await recheck(migration);
  });

  function itemRow(migration, item) {
    const waiting = item.status === 'needs-admin';
    const actions = !waiting ? [] : [
      item.kind === 'royalty' && migration.handedOffAt ? el(doc, 'button', { type: 'button', class: 'wma-btn is-primary', text: 'Update royalty',
        disabled: busy, onclick: () => updateRoyalty(migration, item) }) : null,
      item.kind === 'split' && item.key.includes(':song:')
        ? el(doc, 'button', { type: 'button', class: 'wma-btn is-primary', text: 'Update split', disabled: busy, onclick: () => updateSplit(migration, item) })
        : item.key.startsWith('identity:registry:')
          ? el(doc, 'a', { class: 'wma-btn is-primary', text: 'Edit registry ↗', href: REGISTRY_EDIT_URL, target: '_blank', rel: 'noopener' })
          : null,
      item.key.startsWith('identity:registry:')
        ? el(doc, 'button', { type: 'button', class: 'wma-btn', text: 'Copy new wallet', disabled: busy,
          onclick: () => navigator.clipboard?.writeText(migration.newWallet).then(() => { note = `Copied ${short(migration.newWallet)}`; render(); }) })
        : null,
      item.kind === 'split' ? el(doc, 'button', { type: 'button', class: 'wma-btn is-quiet', text: 'Keep on old', disabled: busy, onclick: () => keepOld(migration, item) }) : null,
    ];
    return el(doc, 'li', { class: `wma-item is-${item.status}`, 'data-item': item.key },
      el(doc, 'span', { class: 'wma-item-label', text: item.label }),
      el(doc, 'span', { class: `wma-chip is-${item.status}`, text: CHIP[item.status] || item.status }),
      el(doc, 'span', { class: 'wma-actions' }, actions));
  }

  function card({ migration, status, displayName }) {
    const holds = status?.steps?.flatMap(step => step.items || []).filter(item => !item.admin && ['blocked', 'unavailable'].includes(item.status)) || [];
    const items = [...(status?.adminItems || []), ...holds];
    const waiting = items.filter(item => item.status === 'needs-admin').length;
    const state = migration.completedAt ? ['done', '✅ Migrated']
      : holds.length || items.some(item => item.status === 'blocked') ? ['waiting', 'Migration on hold']
      : migration.handedOffAt ? ['waiting', waiting ? `🛠 ${waiting} need${waiting === 1 ? 's' : ''} you` : '⏳ Finalizing on Base']
        : ['progress', '🧭 Migrator still working'];
    return el(doc, 'article', { class: `wma-card is-${state[0]}`, 'data-migration': migration.id },
      el(doc, 'header', { class: 'wma-card-head' },
        el(doc, 'strong', { text: displayName || short(migration.oldWallet) }),
        el(doc, 'span', { class: `wma-state is-${state[0]}`, text: state[1] })),
      el(doc, 'p', { class: 'wma-wallets' },
        el(doc, 'a', { href: `https://basescan.org/address/${migration.oldWallet}`, target: '_blank', rel: 'noopener', text: short(migration.oldWallet), title: migration.oldWallet }),
        el(doc, 'span', { class: 'wma-arrow', text: '⇍⇒', 'aria-label': 'to' }),
        el(doc, 'a', { href: `https://basescan.org/address/${migration.newWallet}`, target: '_blank', rel: 'noopener', text: short(migration.newWallet), title: migration.newWallet })),
      migration.handedOffAt && !migration.completedAt
        ? el(doc, 'p', { class: 'wma-note', text: `Migrator finished their part ${new Date(migration.handedOffAt).toLocaleString()}. Completes automatically when every item below is resolved.` })
        : null,
      items.length ? el(doc, 'ul', { class: 'wma-items' }, items.map(item => itemRow(migration, item)))
        : el(doc, 'p', { class: 'wma-note', text: 'No admin items for this migration.' }),
      migration.completedAt ? null : el(doc, 'footer', { class: 'wma-card-foot' },
        el(doc, 'button', { type: 'button', class: 'wma-btn is-quiet', text: '↻ Re-check', disabled: busy, onclick: () => run(() => recheck(migration)) })));
  }

  function render() {
    toggle.setAttribute('aria-expanded', String(open));
    toggle.replaceChildren(el(doc, 'span', { class: 'wma-title', text: 'Wallet migrations' }, el(doc, 'span', { class: 'wma-mark', text: '⇍⇒', 'aria-hidden': 'true' })),
      el(doc, 'span', { class: 'wma-chevron', text: open ? '▾' : '▸', 'aria-hidden': 'true' }));
    renderMigrationBadge(toggle.querySelector('.wma-title'), count);
    body.hidden = !open;
    if (!open) return;
    const parts = [];
    if (error) parts.push(el(doc, 'p', { class: 'wma-error', role: 'alert', text: `⚠ ${error}` }));
    if (note) parts.push(el(doc, 'p', { class: 'wma-note is-live', role: 'status', text: note }));
    if (!migrations) parts.push(el(doc, 'p', { class: 'wma-note', text: busy ? '🔏 Sign the read-only request in MetaMask…' : 'Queue not loaded.' }),
      busy ? null : el(doc, 'button', { type: 'button', class: 'wma-btn', text: 'Load queue', onclick: () => run(loadQueue) }));
    else if (!migrations.length) parts.push(el(doc, 'p', { class: 'wma-empty', text: '🌙 No wallet migrations right now' }));
    else parts.push(...migrations.map(card));
    body.replaceChildren(...parts.filter(Boolean));
  }

  toggle.addEventListener('click', () => {
    open = !open;
    render();
    if (open && !migrations) void run(loadQueue);
  });
  render();
  return { refreshCount, reload: () => run(async () => { if (open) await loadQueue(); await refreshCount(); }),
    get count() { return count; } };
}

let mounted = null;
export function loadMigrationPayroll(doc = document) {
  const root = doc.getElementById('payroll-wallet-migrations');
  if (!root) return null;
  if (!mounted || mounted.root !== root) {
    mounted = { root, view: createMigrationAdmin({ root, onCount: count => publishMigrationCount(doc, count) }) };
  }
  void mounted.view.reload();
  return mounted.view;
}

let trailCount = 0;
const observed = new WeakSet();
function publishMigrationCount(doc, count) {
  trailCount = count;
  renderMigrationTrail(doc, count, root => {
    if (observed.has(root)) return;
    observed.add(root);
    new MutationObserver(records => {
      if (records.some(record => [...record.addedNodes].some(node => node.nodeType === 1 &&
          !node.matches('.wallet-migration-badge, [data-wallet-migration-style]')))) queueMicrotask(() => renderMigrationTrail(doc, trailCount));
    }).observe(root, { childList: true, subtree: true });
  });
}

function startTrail() {
  let timer;
  const refresh = async () => {
    const address = globalThis.window?._wallet?.address;
    if (!address || !isAdminWallet(address) || !service()) { publishMigrationCount(document, 0); return; }
    try {
      const response = await fetch(`${service()}/api/wallet-migration/queue`, { cache: 'no-store', signal: AbortSignal.timeout(15000) });
      const result = await response.json();
      if (response.ok && address === globalThis.window?._wallet?.address) publishMigrationCount(document, Number(result.awaitingAdmin) || 0);
    } catch (error) { console.warn('[wallet-migration-admin]', error.message); }
  };
  const reset = () => {
    clearInterval(timer);
    void refresh();
    if (isAdminWallet()) timer = setInterval(refresh, MIGRATION_QUEUE_POLL_MS);
  };
  document.addEventListener('wallet-connected', reset);
  document.addEventListener('wallet-disconnected', reset);
  document.addEventListener('open-payroll', () => queueMicrotask(() => loadMigrationPayroll(document)));
  reset();
}

if (typeof document !== 'undefined' && !globalThis.__walletMigrationAdminTest) {
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', startTrail, { once: true });
  else startTrail();
}
