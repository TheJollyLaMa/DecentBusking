import { MIGRATION_STEPS, buildWalletMigrationMessage, migrationWallet } from './wallet-migration-data.mjs?v=20261214-wallet-migration';
import { buildCreatorAuthorizationMessage, normalizeCreatorProfile } from './creator-profile-data.mjs?v=20261119-musician-care';
import { isAdminWallet } from './admin-access.mjs';
import { confetti, replayClass } from './celebrate.mjs?v=20261204-ipfs-canopy';

// Remembers which migration this browser is following; the worker record stays the source of truth.
export const MIGRATION_STORAGE_KEY = 'decentbusking:wallet-migration';
const REPO = 'https://github.com/TheJollyLaMa/DecentBusking';
const ERC1155_ABI = ['function safeBatchTransferFrom(address from,address to,uint256[] ids,uint256[] values,bytes data)'];
const STATUS_TEXT = { done: '✓ Done', active: 'In progress', locked: 'Locked', unavailable: '⚠ Unavailable', pending: 'To do',
  kept: '⤺ Kept on old', 'needs-admin': '🛠 Steward', 'left-elsewhere': '✓ Moved elsewhere' };
const short = wallet => wallet ? `${wallet.slice(0, 6)}…${wallet.slice(-4)}` : '—';

function element(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'class') node.className = value;
    else if (key === 'text') node.textContent = value;
    else if (key.startsWith('data-') || key.startsWith('aria-') || key === 'title' || key === 'href' || key === 'target' || key === 'rel' || key === 'role') node.setAttribute(key, value);
    else if (key === 'onclick') node.addEventListener('click', value);
    else node[key] = value;
  }
  node.append(...children.flat().filter(child => child !== null && child !== undefined && child !== false));
  return node;
}

function readHint() {
  try { return JSON.parse(window.localStorage.getItem(MIGRATION_STORAGE_KEY) || 'null'); } catch { return null; }
}
function writeHint(migration) {
  try {
    if (migration) window.localStorage.setItem(MIGRATION_STORAGE_KEY, JSON.stringify({ id: migration.id,
      oldWallet: migration.oldWallet, newWallet: migration.newWallet, completedAt: migration.completedAt || null }));
    else window.localStorage.removeItem(MIGRATION_STORAGE_KEY);
  } catch {}
}

export function initWalletMigration() {
  const dialog = document.getElementById('wallet-migration');
  if (!dialog || dialog.dataset.ready) return;
  dialog.dataset.ready = '1';
  const wallets = dialog.querySelector('[data-migration-wallets]');
  const roadmap = dialog.querySelector('[data-migration-roadmap]');
  const stage = dialog.querySelector('[data-migration-stage]');
  const statusLine = dialog.querySelector('[data-migration-status]');
  let state = { migration: null, status: null };
  let selected = '';
  let busy = false;
  let error = '';
  let loadError = '';
  let discordCode = null;
  let pollTimer = null;
  let celebratedId = '';
  let revision = 0;
  let picks = {};

  const service = () => String(window.DecentConfig?.ipfsUploadServiceUrl || '').replace(/\/$/, '');
  const connected = () => String(window._wallet?.address || '').toLowerCase();
  const say = text => { statusLine.textContent = text || ''; };
  const fetchJson = async (path, options = {}) => {
    if (!service()) throw new Error('Migration service URL is not configured');
    const response = await fetch(`${service()}${path}`, { cache: 'no-store', signal: AbortSignal.timeout(45_000), ...options });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.error || `Migration service returned HTTP ${response.status}`);
    return body;
  };
  const signer = expected => {
    if (!window._wallet?.signer || !connected()) throw new Error('Connect MetaMask in the page header');
    if (expected && connected() !== expected) throw new Error(`Switch MetaMask to ${short(expected)} first`);
    return window._wallet.signer;
  };
  const signed = async (action, expected, extra = {}) => {
    const migration = state.migration;
    const oldWallet = migration?.oldWallet || extra.oldWallet, newWallet = migration?.newWallet || extra.newWallet;
    const body = { action, migrationId: migration?.id || '', oldWallet, newWallet, nonce: crypto.randomUUID(),
      issuedAt: new Date().toISOString(), ...extra };
    const activeSigner = signer(expected);
    const signature = await activeSigner.signMessage(buildWalletMigrationMessage({ action, oldWallet, newWallet,
      migrationId: migration?.id || '', origin: window.location.origin, nonce: body.nonce, issuedAt: body.issuedAt, detail: extra.detail || '' }));
    if (activeSigner !== window._wallet?.signer) throw new Error('Wallet changed while signing; sign again');
    delete body.detail;
    return post({ ...body, signature });
  };
  const post = body => fetchJson('/api/wallet-migration', { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body) });
  const creatorRequest = async (action, expected) => {
    const activeSigner = signer(expected);
    const body = { address: expected, origin: window.location.origin, action, profile: normalizeCreatorProfile({}),
      nonce: crypto.randomUUID(), issuedAt: new Date().toISOString() };
    const signature = await activeSigner.signMessage(buildCreatorAuthorizationMessage(body));
    return fetchJson(`/api/creator/${action}`, { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...body, signature }) });
  };
  const switchAccount = async () => {
    if (!window.ethereum?.request) throw new Error('MetaMask is not available in this browser');
    await window.ethereum.request({ method: 'wallet_requestPermissions', params: [{ eth_accounts: {} }] });
    if (window._wallet?.connect) await window._wallet.connect();
  };

  const accept = result => {
    const previous = state.migration?.id;
    state = { migration: result.migration || null, status: result.status || null };
    writeHint(state.migration);
    const previousStep = state.status?.steps.find(step => step.id === selected);
    if (previous !== state.migration?.id || !state.migration) {
      picks = {};
      discordCode = null;
      selected = '';
    }
    if (state.migration && (!selected || ['locked', 'done'].includes(previousStep?.status))) selected = state.status?.current || 'discord';
  };
  async function load({ refresh = false } = {}) {
    const check = ++revision;
    const hint = readHint();
    const remembered = state.migration || hint;
    const me = connected();
    const query = !me ? null : remembered?.id && [remembered.oldWallet, remembered.newWallet].includes(me)
      ? { id: remembered.id } : { address: me };
    if (!query) { loadError = ''; accept({ migration: null }); render(); return; }
    try {
      const result = await fetchJson(`/api/wallet-migration?${new URLSearchParams({ ...query, ...(refresh ? { refresh: '1' } : {}) })}`);
      if (check !== revision) return;
      loadError = '';
      if (!result.migration && query.id && connected()) {
        // The remembered migration was cancelled or replaced; fall back to whatever the connected wallet is part of.
        writeHint(null);
        state.migration = null;
        return load({ refresh });
      }
      accept(result);
    } catch (failure) {
      if (check !== revision) return;
      loadError = failure.message;
    }
    render();
    await maybeComplete();
  }
  async function maybeComplete() {
    const { migration, status } = state;
    if (!migration || !status?.complete || migration.completedAt || ![migration.oldWallet, migration.newWallet].includes(connected())) return celebrate();
    try { accept(await post({ action: 'complete', migrationId: migration.id })); }
    catch (failure) { error = failure.message; }
    render();
    celebrate();
  }
  function celebrate() {
    const migration = state.migration;
    if (!migration?.completedAt || !state.status?.complete || celebratedId === migration.id || !dialog.open) return;
    celebratedId = migration.id;
    replayClass(dialog, 'is-celebrating', 1800);
    void confetti(dialog, { items: ['🎉', '🔁', '✨', '🎵', '💜', '🪪', '🎴'], count: 30 });
  }
  const run = async (task, { refresh = true } = {}) => {
    if (busy) return;
    busy = true; error = ''; render();
    try {
      const result = await task();
      if (result?.migration !== undefined) accept(result);
    } catch (failure) {
      error = failure?.shortMessage || failure?.reason || failure?.message || String(failure);
    } finally {
      if (refresh) await load({ refresh: true });
      busy = false; render();
    }
  };

  function chip(status, note) {
    const key = note === 'left-elsewhere' ? 'left-elsewhere' : status;
    return element('span', { class: `wm-chip is-${status}`, text: STATUS_TEXT[key] || status });
  }
  function button(label, onclick, { disabled = false, title = '', kind = '' } = {}) {
    return element('button', { type: 'button', class: `rc-pill wm-action ${kind}`, text: label, title, disabled: busy || disabled, onclick });
  }
  function needWallet(expected) {
    return connected() === expected ? null : element('p', { class: 'wm-need' }, element('span', { text: '🦊' }),
      ` Connect ${short(expected)} to do this `, button('Switch account', () => run(switchAccount, { refresh: false })));
  }
  function itemCard(item, actions = []) {
    return element('li', { class: `wm-item is-${item.status}`, 'data-item': item.key },
      item.image ? element('img', { class: 'wm-thumb', src: item.image, alt: '' }) : null,
      element('div', { class: 'wm-item-body' }, element('strong', { text: item.label }),
        item.evidence ? element('small', { class: 'wm-evidence', text: item.evidence }) : null,
        item.recipients?.length ? element('small', { class: 'wm-evidence', text: `Recipients: ${item.recipients.map(r => `${short(r.wallet)} ${(r.shareBps / 100).toFixed(2)}%`).join(' · ')}` }) : null),
      element('div', { class: 'wm-item-side' }, chip(item.status, item.note), ...actions));
  }

  function renderWallets() {
    const migration = state.migration;
    const oldWallet = migration?.oldWallet || connected(), newWallet = migration?.newWallet || '';
    const card = (label, wallet, role) => element('div', { class: `wm-wallet ${connected() && connected() === wallet ? 'is-connected' : ''}`, 'data-wallet': role },
      element('span', { class: 'wm-wallet-icon', text: '⇍⇒', 'aria-hidden': 'true' }), element('small', { text: label }), element('code', { text: short(wallet), title: wallet || '' }),
      connected() && connected() === wallet ? element('em', { text: 'connected' }) : null);
    wallets.replaceChildren(card('Old', oldWallet, 'old'), element('span', { class: 'wm-arrow', text: migration?.identity?.forwardedAt ? '⇢' : '→' }), card('New', newWallet, 'new'));
  }
  function renderRoadmap() {
    const steps = state.status?.steps || MIGRATION_STEPS.map((step, index) => ({ ...step, status: index ? 'locked' : 'active' }));
    roadmap.replaceChildren(...steps.map((step, index) => element('li', { class: `wm-step is-${step.status} ${selected === step.id ? 'is-selected' : ''}`, 'data-step': step.id },
      element('button', { type: 'button', 'aria-label': `${index + 1}. ${step.title}: ${STATUS_TEXT[step.status] || step.status}`,
        disabled: step.status === 'locked' || !state.migration, onclick: () => { selected = step.id; render(); } },
      element('span', { class: 'wm-step-icon', text: step.status === 'done' ? '✓' : step.icon }),
      element('span', { class: 'wm-step-label', text: step.short })))));
  }

  function startStage() {
    const me = connected();
    const form = element('form', { class: 'wm-start' });
    const input = element('input', { name: 'newWallet', placeholder: '0x… new wallet', autocomplete: 'off', spellcheck: false, required: true });
    form.append(element('p', { class: 'wm-lead', text: '🔏 Your old wallet signs first, naming the new wallet. Free, no gas.' }),
      element('p', { class: 'wm-hint', text: 'The service publicly records which two wallets are linked.' }),
      element('label', {}, element('span', { text: 'New wallet' }), input),
      button(me ? `Sign with ${short(me)}` : 'Connect old wallet', () => {}, { disabled: !me }));
    form.querySelector('button').type = 'submit';
    form.addEventListener('submit', event => {
      event.preventDefault();
      void run(async () => {
        const newWallet = migrationWallet(input.value);
        const oldWallet = connected();
        if (!oldWallet) throw new Error('Connect your old wallet in the page header');
        return signed('intent', oldWallet, { oldWallet, newWallet });
      });
    });
    return [element('p', { class: 'wm-hero', text: '⇍⇒' }), form];
  }

  const stages = {
    ownership(step) {
      const migration = state.migration;
      const intent = step.items.find(item => item.key === 'ownership:old');
      const acceptItem = step.items.find(item => item.key === 'ownership:new');
      return [element('ul', { class: 'wm-items' },
        itemCard(intent, intent.status === 'done' || acceptItem.status === 'done' ? [] : [button('Sign intent', () => run(() => signed('intent', migration.oldWallet, { oldWallet: migration.oldWallet, newWallet: migration.newWallet })))]),
        itemCard(acceptItem, acceptItem.status === 'done' ? [] : [button('Sign acceptance', () => run(() => signed('accept', migration.newWallet)), { disabled: connected() !== migration.newWallet })])),
      acceptItem.status === 'done' ? null : needWallet(migration.newWallet),
      acceptItem.status === 'done' ? null : element('p', { class: 'wm-hint', text: 'Typed the wrong new wallet? Connect the old wallet and start again — an unaccepted intent is replaced.' }),
      acceptItem.status === 'done' ? null : button('Start over', () => { writeHint(null); state = { migration: null, status: null }; render(); }, { kind: 'is-quiet' })];
    },
    nfts(step) {
      const migration = state.migration;
      const pending = step.items.filter(item => item.status === 'pending');
      // Everything starts checked; the selection survives re-renders while the panel stays open.
      for (const item of pending) if (!(item.key in picks)) picks[item.key] = true;
      const chosen = () => pending.filter(item => picks[item.key]);
      const collections = items => [...new Set(items.map(item => item.contract))];
      const send = () => run(async () => {
        const activeSigner = signer(migration.oldWallet);
        if (Number(window._wallet.chainId) !== 8453) throw new Error('Switch MetaMask to Base');
        const groups = collections(chosen());
        for (const [index, address] of groups.entries()) {
          if (signer(migration.oldWallet) !== activeSigner || Number((await activeSigner.provider.getNetwork()).chainId) !== 8453) {
            throw new Error('Switch back to the old wallet on Base to continue');
          }
          const batch = chosen().filter(item => item.contract === address);
          say(`Confirm ${index + 1} of ${groups.length} in MetaMask · ${batch.length} NFT${batch.length === 1 ? '' : 's'} in one transfer…`);
          const contract = new ethers.Contract(address, ERC1155_ABI, activeSigner);
          const transaction = await contract.safeBatchTransferFrom(migration.oldWallet, migration.newWallet,
            batch.map(item => BigInt(item.tokenId)), batch.map(item => BigInt(item.balance)), '0x');
          say(`Waiting for Base to confirm ${index + 1} of ${groups.length}…`);
          if ((await transaction.wait())?.status !== 1) throw new Error('Transfer did not confirm');
        }
        say('Transfers confirmed; re-reading on-chain ownership');
      });
      const keepRest = () => run(() => {
        const kept = pending.filter(item => !picks[item.key]);
        return signed('keep-nft', connected(), { tokens: kept.map(({ contract, tokenId }) => ({ contract, tokenId })),
          signer: connected(), detail: kept.map(item => item.key).sort().join(',') });
      });
      const row = item => element('li', { class: `wm-nft is-${item.status}`, 'data-item': item.key },
        item.status === 'pending'
          ? element('input', { type: 'checkbox', checked: !!picks[item.key], disabled: busy, 'aria-label': `Send ${item.label}`,
            onchange: event => { picks[item.key] = event.target.checked; render(); } })
          : chip(item.status, item.note),
        item.image ? element('img', { class: 'wm-thumb', src: item.image, alt: '', loading: 'lazy' }) : element('span', { class: 'wm-thumb', text: '🎴' }),
        element('span', { class: 'wm-nft-name' }, element('strong', { text: item.label }),
          element('small', { text: `#${item.tokenId} · ${short(item.contract)}` })),
        element('span', { class: 'wm-qty', text: `×${item.balance !== '0' ? item.balance : item.newBalance}` }));
      const picked = chosen(), unpicked = pending.length - picked.length;
      const total = picked.reduce((sum, item) => sum + Number(item.balance), 0);
      const txs = collections(picked).length;
      const canOld = connected() === migration.oldWallet;
      return [element('p', { class: 'wm-lead', text: pending.length
          ? `🎴 ${pending.length} NFT${pending.length === 1 ? '' : 's'} still on the old wallet · sent together, one MetaMask confirmation per collection`
          : '🎴 Nothing left on the old wallet' }),
        pending.length ? needWallet(migration.oldWallet) : null,
        step.items.length ? element('details', { class: 'wm-nft-picker', open: true },
          element('summary', {}, element('span', { text: `${picked.length} of ${pending.length} selected` }),
            step.items.length > pending.length ? element('small', { text: ` · ${step.items.length - pending.length} already resolved` }) : null),
          pending.length > 1 ? element('label', { class: 'wm-all' }, element('input', { type: 'checkbox', checked: !unpicked, disabled: busy,
            onchange: event => { for (const item of pending) picks[item.key] = event.target.checked; render(); } }), ' Select all') : null,
          element('ul', { class: 'wm-nft-list' }, step.items.map(row))) : null,
        pending.length ? element('div', { class: 'wm-nft-actions' },
          button(picked.length ? `Send ${picked.length} NFT${picked.length === 1 ? '' : 's'}${total > picked.length ? ` (${total} copies)` : ''} · ${txs} transaction${txs === 1 ? '' : 's'}` : 'Nothing selected', send,
            { disabled: !canOld || !picked.length }),
          unpicked ? button(`Keep ${unpicked} on old wallet`, keepRest, { kind: 'is-quiet',
            disabled: ![migration.oldWallet, migration.newWallet].includes(connected()), title: 'One signature: the unchecked NFTs intentionally stay on the old wallet' }) : null) : null,
        pending.length ? element('p', { class: 'wm-hint', text: '🦊 Compare the collection, token IDs and quantities in MetaMask on Base. The old wallet pays gas; no other assets move.' }) : null,
        step.items.length ? null : element('p', { class: 'wm-empty', text: 'No DecentBusking NFTs were found on the old wallet.' })];
    },
    identity(step) {
      const migration = state.migration;
      return [element('ul', { class: 'wm-items' }, step.items.map(item => itemCard(item, item.key === 'identity:forwarding'
        ? (item.status === 'done' ? [] : [button('Link my profile', () => run(() => signed('move-identity', migration.newWallet)), {
          disabled: connected() !== migration.newWallet || state.status?.steps.find(entry => entry.id === 'nfts')?.status !== 'done' })])
        : adminActions(item, item.key.startsWith('identity:registry:') ? 'contributor-accounts.json' : '')))),
      step.items.some(item => item.kind === 'split' && item.status === 'needs-admin')
        ? element('p', { class: 'wm-callout', text: '🎵 Song payouts follow the on-chain split, not the NFT. A split update naming the new wallet moves future payouts.' }) : null,
      step.items.some(item => item.action === 'move-identity') ? needWallet(migration.newWallet) : null,
      element('p', { class: 'wm-hint', text: 'This step does not redirect previous payout arrangements or change contract permissions. Past receipts still show where you were paid.' })];
    },
    discord(step) {
      const migration = state.migration;
      const oldItem = step.items.find(item => item.key === 'discord:old');
      const newItem = step.items.find(item => item.key === 'discord:new');
      const actions = item => {
        if (item.status === 'done') return [];
        if (item.key === 'discord:old') return [button('Unlink old', () => run(() => creatorRequest('unlink-discord', migration.oldWallet)), { disabled: connected() !== migration.oldWallet })];
        if (item.action === 'unlink-new') return [button('Unlink different account', () => run(() => creatorRequest('unlink-discord', migration.newWallet)), { disabled: connected() !== migration.newWallet })];
        return [button(discordCode ? 'New code' : 'Get link code', () => run(async () => {
          const result = await creatorRequest('link-discord', migration.newWallet);
          discordCode = { code: result.code, expiresAt: Date.parse(result.expiresAt) };
          watchDiscord();
        }, { refresh: false }), { disabled: connected() !== migration.newWallet || oldItem?.status !== 'done' })];
      };
      const waiting = oldItem?.status === 'done' ? needWallet(migration.newWallet) : needWallet(migration.oldWallet);
      const code = discordCode && discordCode.expiresAt > Date.now() && newItem?.status !== 'done';
      return [element('ul', { class: 'wm-items' }, step.items.map(item => itemCard(item, actions(item)))),
        newItem?.status === 'done' ? null : waiting,
        code ? element('div', { class: 'wm-code' }, element('code', { text: `/creator-link code:${discordCode.code}` }),
          button('Copy', () => navigator.clipboard?.writeText(`/creator-link code:${discordCode.code}`).then(() => say('Command copied — send it in any Decent Agency Discord channel'))),
          element('small', { text: 'Send this in Discord. This panel checks every 10 seconds.' })) : null];
    },
  };

  function adminActions(item, file) {
    if (!item.admin || ['done', 'kept', 'unavailable'].includes(item.status)) return [];
    const actions = [];
    if (file) actions.push(element('a', { class: 'rc-pill wm-action is-quiet', href: `${REPO}/edit/main/${file}`, target: '_blank', rel: 'noopener', text: `✎ ${file}` }));
    if (item.kind === 'split') actions.push(button('Open splits', () => document.dispatchEvent(new CustomEvent('open-creator-profile', { detail: { address: state.migration.newWallet } })), { kind: 'is-quiet' }));
    if (isAdminWallet()) actions.push(button('Keep on old', () => run(() => signed('admin-keep', connected(), { itemKey: item.key, detail: item.key })), { title: 'Steward signature: this item intentionally stays with the old wallet' }));
    return actions;
  }

  function summaryStage() {
    const summary = state.migration.summary || state.status.summary || {};
    const fact = (icon, text) => element('li', {}, element('span', { text: icon }), element('span', { text }));
    return element('section', { class: 'wm-complete', 'data-migration-complete': '' },
      element('div', { class: 'wm-complete-mark', text: '🎉' }),
      element('h4', { text: 'Wallet checklist complete' }),
      element('ul', { class: 'wm-facts' },
        fact('🎴', `${summary.nftsMoved || 0} NFT${summary.nftsMoved === 1 ? '' : 's'} moved${summary.nftsKept ? ` · ${summary.nftsKept} kept` : ''}`),
        fact('🪪', summary.identityForwarded ? 'Profile and library history linked to the new wallet' : 'History not linked'),
        summary.splitsUpdated ? fact('🎵', `${summary.splitsUpdated} payout split${summary.splitsUpdated === 1 ? '' : 's'} now name the new wallet`) : null,
        fact('💬', summary.discordLinked ? 'Discord linked on the new wallet' : 'No Discord link to move')),
      element('small', { class: 'wm-evidence', text: `Verified by the worker ${state.migration.completedAt}` }));
  }

  function render() {
    renderWallets();
    renderRoadmap();
    dialog.classList.toggle('is-complete', !!(state.migration?.completedAt && state.status?.complete));
    dialog.classList.toggle('is-busy', busy);
    const parts = [];
    if (loadError) parts.push(element('p', { class: 'wm-error', role: 'alert', text: `⚠ Migration service unavailable: ${loadError}` }));
    if (error) parts.push(element('p', { class: 'wm-error', role: 'alert', text: `⚠ ${error}` }));
    if (!state.migration) parts.push(...(loadError ? [] : startStage()));
    else {
      if (state.migration.completedAt && state.status?.complete) parts.push(summaryStage());
      else if (state.migration.completedAt) parts.push(element('p', { class: 'wm-error', text: '⚠ Completed earlier, but current evidence no longer shows every step done. See the highlighted step.' }));
      const step = state.status?.steps.find(entry => entry.id === selected);
      if (step) {
        parts.push(element('h4', { class: 'wm-stage-title' }, element('span', { text: step.icon }), ` ${step.title} `, chip(step.status)));
        if (step.status === 'unavailable') parts.push(element('p', { class: 'wm-error', text: `⚠ ${step.error || 'Some evidence could not be read; this step stays incomplete until it can.'}` }));
        if (step.status === 'locked') parts.push(element('p', { class: 'wm-empty', text: '🔒 Prove both wallets first.' }));
        else parts.push(...stages[step.id](step).flat().filter(Boolean));
      }
    }
    stage.replaceChildren(...parts);
    if (!busy && !error && !loadError) say(state.status?.complete ? '' : state.migration ? 'Progress is saved by the worker — you can close this and come back any time.' : '');
  }

  function watchDiscord() {
    clearInterval(pollTimer);
    pollTimer = setInterval(async () => {
      if (!dialog.open || !discordCode || discordCode.expiresAt < Date.now()) { clearInterval(pollTimer); render(); return; }
      await load({ refresh: true });
      if (state.status?.steps.find(step => step.id === 'discord')?.status === 'done') { discordCode = null; clearInterval(pollTimer); render(); }
    }, 10_000);
  }

  async function open() {
    if (!dialog.open) dialog.showModal();
    render();
    await load({ refresh: true });
  }

  dialog.querySelector('[data-migration-close]').addEventListener('click', () => { clearInterval(pollTimer); dialog.close(); });
  dialog.querySelector('[data-migration-refresh]').addEventListener('click', () => run(async () => {}));
  document.addEventListener('open-wallet-migration', () => { void open(); });
  for (const name of ['wallet-connected', 'wallet-disconnected']) {
    document.addEventListener(name, () => { if (dialog.open) void load(); });
  }
  dialog.addEventListener('close', () => clearInterval(pollTimer));
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initWalletMigration, { once: true });
else initWalletMigration();
