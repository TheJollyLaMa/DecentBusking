import { isAdminWallet } from './admin-access.mjs';
import { setPayrollBadge } from './payroll-badges.mjs';

const SUBJECTS = { busking: 'This week in DecentBusking', agency: 'Agency focus (most worked-on project)', custom: 'Custom subject (use the prompt)' };
const STATUS = { draft: '🟡 Awaiting your approval', approved: '✅ Approved for Monday 9:00 ET', denied: '⛔ Denied — nothing posts this week',
  posted: '📨 Live in Discord', generating: '🎨 Painting a fresh poster…', failed: '⚠️ Generation failed' };
const LIVE_STATUS = { draft: '🟡 Revision ready — approve to update the Discord post', posted: '📨 Live in Discord' };
const dayLabel = date => new Date(`${date}T12:00:00Z`).toLocaleDateString([], { month: 'short', day: 'numeric', timeZone: 'UTC' });
const usd = credits => `$${(credits * 0.01).toFixed(2)}`;
const shortDay = date => new Date(`${date}T12:00:00Z`).toLocaleDateString([], { month: 'short', day: 'numeric' });

/** Runway's own ledger, which also counts repaints made outside this inbox; it closes whole UTC days. */
function ledgerRows(ledger) {
  if (!ledger) return '';
  const info = '<span class="poster-info" title="Read from Runway\'s usage records, so it includes repaints made anywhere with this poster\'s tag and other Runway work such as DLang scenes. Runway adds each day once it closes (UTC), so today\'s spend appears tomorrow.">ⓘ</span>';
  if (ledger.error) return `<p><span>📒 Runway ledger ${info}</span><b>unavailable (${esc(ledger.error)})</b></p>`;
  if (!ledger.through) return `<p><span>📒 Runway ledger ${info}</span><b>nothing recorded yet</b></p>`;
  const range = `${shortDay(ledger.from)}–${shortDay(ledger.through)}`;
  return `<p><span>📒 Runway ledger: this poster ${info}</span><b>${ledger.poster} credits · ${usd(ledger.poster)} <small>(through ${shortDay(ledger.through)})</small></b></p>
      <p><span>🌐 All Runway use ${range}</span><b>${ledger.all} credits · ${usd(ledger.all)}</b></p>`;
}
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const SESSION_KEY = 'decent-poster-session';

export function posterAdminMessage({ address, origin, issuedAt }) {
  return ['DecentBusking weekly poster inbox', `Wallet: ${address.toLowerCase()}`,
    `Origin: ${origin}`, `Issued At: ${issuedAt}`].join('\n');
}

const service = () => (window.DecentConfig?.ipfsUploadServiceUrl || '').replace(/\/$/, '');

async function posterCommand(command, { allowSign = true } = {}) {
  const wallet = window._wallet;
  if (!wallet?.signer || !wallet.address) throw new Error('Connect the admin wallet first');
  if (!service()) throw new Error('The Render worker URL is not configured');
  const key = `${SESSION_KEY}:${wallet.address.toLowerCase()}`;
  const post = body => fetch(`${service()}/api/community-poster`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ...command, ...body }), signal: AbortSignal.timeout(30_000) });
  let response = sessionStorage.getItem(key) ? await post({ session: sessionStorage.getItem(key) }) : null;
  if (!response || response.status === 401) {
    sessionStorage.removeItem(key);
    if (!allowSign) throw Object.assign(new Error('Unlock the poster inbox'), { locked: true });
    const issuedAt = new Date().toISOString();
    const signature = await wallet.signer.signMessage(posterAdminMessage({ address: wallet.address, origin: location.origin, issuedAt }));
    response = await post({ address: wallet.address, issuedAt, signature });
  }
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || `Poster inbox request failed (${response.status})`);
  if (result.session) sessionStorage.setItem(key, result.session);
  return result;
}

export function mountCommunityPoster(root) {
  if (!root) return;
  root.innerHTML = `<summary><span data-title>🪧 Weekly poster</span><small>Approve Monday's community poster</small></summary>
    <div class="poster-inbox">
      <button type="button" class="admin-btn" data-unlock>🔓 Open poster inbox</button>
      <div class="poster-targets" data-targets role="tablist" hidden></div>
      <div class="poster-workspace" data-workspace hidden>
        <a class="poster-preview" data-preview-link target="_blank" rel="noopener"><img data-preview alt="This week's poster draft"></a>
        <div class="poster-side">
          <p class="poster-state" data-state></p>
          <p class="poster-meta" data-meta></p>
          <div class="poster-costs" data-costs></div>
          <label>Subject<select data-subject>${Object.entries(SUBJECTS).map(([value, label]) =>
            `<option value="${value}">${label}</option>`).join('')}</select></label>
          <label>Last change or new subject <span class="poster-info" title="Leave empty for a fresh take. Example: 'more cosmic, feature the phone booth' or 'celebrate the Primordial Pins campaign'.">ⓘ</span>
            <textarea data-tweak rows="4" maxlength="600" placeholder="Optional direction for the next refresh"></textarea></label>
          <fieldset class="poster-campaigns" data-campaigns hidden><legend>Campaigns on the poster <span class="poster-info" title="Untick test or finished campaigns. Applies on the next Refresh.">ⓘ</span></legend></fieldset>
          <div class="poster-actions">
            <button type="button" class="admin-btn admin-btn-secondary" data-action="refresh">↻ Refresh</button>
            <button type="button" class="admin-btn" data-action="approve">✓ Approve</button>
            <button type="button" class="admin-btn admin-btn-secondary" data-action="deny">✕ Deny</button>
          </div>
          <details class="poster-words" data-words>
            <summary>✍️ Edit words <small>free · keeps the art</small></summary>
            <label>Headline<input data-word="headline" maxlength="40"></label>
            <label>Tagline<input data-word="tagline" maxlength="110"></label>
            <label>Highlights<input data-word="h0" maxlength="60"><input data-word="h1" maxlength="60"><input data-word="h2" maxlength="60"></label>
            <button type="button" class="admin-btn admin-btn-secondary" data-action="edit">💾 Save words</button>
          </details>
        </div>
      </div>
      <p class="admin-status" data-status role="status" aria-live="polite"></p>
    </div>`;
  const $ = selector => root.querySelector(selector);
  const status = $('[data-status]');
  let poll = 0;
  let inbox = null;
  let selected = null;
  let wordsFor = null;
  const busy = on => root.querySelectorAll('button').forEach(button => { button.disabled = on; });

  const render = () => {
    const poster = inbox?.poster;
    $('[data-workspace]').hidden = !inbox;
    $('[data-unlock]').hidden = !!inbox;
    $('[data-targets]').hidden = !inbox || (inbox.targets || []).length < 2;
    if (!inbox) return;
    const live = inbox.kind === 'live';
    $('[data-targets]').innerHTML = (inbox.targets || []).map(t => `<button type="button" role="tab" data-target="${t.date}"
      aria-selected="${t.date === inbox.week}" class="${t.date === inbox.week ? 'active' : ''}">${t.kind === 'live'
        ? `📨 In Discord now · ${dayLabel(t.date)}` : `📅 Next Monday · ${dayLabel(t.date)}`}</button>`).join('');
    const generating = inbox.generating || poster?.status === 'generating';
    $('[data-state]').textContent = generating ? STATUS.generating
      : poster ? `${(live && LIVE_STATUS[poster.status]) || STATUS[poster.status] || poster.status}${poster.error ? ` — ${poster.error}` : ''}`
        : live ? 'Press Refresh to paint a revision of the poster that is in Discord now.'
          : `No draft yet — one is painted automatically ${new Date(inbox.draftAt).toLocaleString()}, or press Refresh.`;
    $('[data-meta]').textContent = live ? `Approving a revision edits the Monday ${dayLabel(inbox.week)} post in place (no new @everyone ping).`
      : `For ${new Date(inbox.postAt).toLocaleString([], { weekday: 'long', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}` +
        (poster?.artSource === 'library' ? ' · fallback art' : '');
    const c = inbox.costs || {};
    const spend = poster?.spend || { credits: 0, images: 0, copyTokens: 0 };
    $('[data-costs]').innerHTML = !inbox.runwayConfigured ? '<p>🎨 Runway is not configured — refreshes use fallback art.</p>' : `
      <p><span>🎨 Runway balance</span><b>${c.balance == null ? `unknown${c.balanceError ? ` (${esc(c.balanceError)})` : ''}` : `${c.balance} credits · ${usd(c.balance)}`}</b></p>
      <p><span>↻ Each repaint</span><b>≈ ${c.creditsPerArt} credits · ${usd(c.creditsPerArt)}</b></p>
      <p><span>🔁 Repaints left</span><b>${c.repaintsLeft} <small>(${c.weekUsed}/${c.weekLimit} this week · keeps a ${c.reserve}-credit reserve)</small></b></p>
      <p><span>🧾 This poster so far</span><b>${spend.images} image${spend.images === 1 ? '' : 's'} · ${spend.credits} credits · ${usd(spend.credits)}${spend.copyTokens ? ' + words &lt; $0.01' : ''}</b></p>
      ${ledgerRows(c.ledger)}
      <p><span>✍️ Word edits</span><b>free</b></p>`;
    const options = poster?.digest?.campaignOptions || [];
    const hidden = new Set(poster?.hidden || []);
    $('[data-campaigns]').hidden = !options.length;
    if (!root.contains(document.activeElement) || !$('[data-campaigns]').contains(document.activeElement)) {
      $('[data-campaigns]').innerHTML = '<legend>Campaigns on the poster <span class="poster-info" title="Untick test or finished campaigns. Applies on the next Refresh.">ⓘ</span></legend>' +
        options.map(title => `<label class="poster-check"><input type="checkbox" data-campaign value="${esc(title)}"${hidden.has(title) ? '' : ' checked'}> ${esc(title)}</label>`).join('');
    }
    $('[data-words]').hidden = !poster?.copy;
    const wordsKey = `${inbox.week}:${poster?.imageId}`;
    if (poster?.copy && wordsFor !== wordsKey) {
      wordsFor = wordsKey;
      $('[data-word="headline"]').value = poster.copy.headline || '';
      $('[data-word="tagline"]').value = poster.copy.tagline || '';
      [0, 1, 2].forEach(i => { $(`[data-word="h${i}"]`).value = poster.copy.highlights?.[i] || ''; });
    }
    const img = $('[data-preview]');
    if (poster?.imageId) {
      const src = `${service()}/api/community-poster/image/${poster.imageId}.png`;
      if (img.getAttribute('src') !== src) img.src = src;
      $('[data-preview-link]').href = src;
      img.hidden = false;
    } else img.hidden = true;
    if (poster && document.activeElement !== $('[data-subject]')) $('[data-subject]').value = poster.subject;
    const approve = $('[data-action="approve"]');
    approve.textContent = live ? '✓ Approve & update Discord' : '✓ Approve';
    approve.disabled = generating || !poster?.imageId || poster.status === 'approved' || poster.status === 'posted';
    $('[data-action="deny"]').hidden = live;
    $('[data-action="deny"]').disabled = generating || poster?.status === 'denied' || poster?.status === 'posted';
    $('[data-action="refresh"]').disabled = generating || (!live && poster?.status === 'posted');
    $('[data-action="edit"]').disabled = generating || !poster?.copy;
    setPayrollBadge($('[data-title]'), poster?.status === 'draft' && poster.imageId ? 1 : 0, 'Weekly poster awaiting approval');
    clearTimeout(poll);
    if (generating) poll = setTimeout(() => void load(false), 6000);
  };

  async function load(allowSign = true) {
    try {
      inbox = (await posterCommand({ action: 'inbox', ...(selected ? { date: selected } : {}) }, { allowSign })).inbox;
      status.textContent = '';
    } catch (error) {
      if (!error.locked) status.textContent = error.message;
    }
    render();
  }

  $('[data-unlock]').addEventListener('click', async () => {
    busy(true);
    status.textContent = 'Opening inbox…';
    await load(true);
    busy(false);
    render();
  });
  $('[data-targets]').addEventListener('click', async event => {
    const date = event.target.closest('[data-target]')?.dataset.target;
    if (!date || date === inbox?.week) return;
    selected = date;
    wordsFor = null;
    $('[data-tweak]').value = '';
    busy(true);
    await load(false);
    busy(false);
    render();
  });
  root.querySelectorAll('[data-action]').forEach(button => button.addEventListener('click', async () => {
    const action = button.dataset.action;
    const live = inbox?.kind === 'live';
    if (action === 'deny' && !confirm('Deny this week\'s poster? Nothing will be posted on Monday unless you refresh and approve a new one.')) return;
    if (action === 'refresh' && inbox?.runwayConfigured && inbox.costs?.repaintsLeft === 0 &&
      !confirm('No Runway repaints are left this week. Refresh anyway with fallback art?')) return;
    if (action === 'approve' && live && !confirm('Replace the poster in the Discord post now?')) return;
    busy(true);
    status.textContent = action === 'refresh' ? 'Sending to the studio…' : action === 'approve' && live ? 'Updating Discord…' : 'Saving…';
    try {
      const extra = action === 'refresh' ? { tweak: $('[data-tweak]').value,
        hidden: [...root.querySelectorAll('[data-campaign]')].filter(box => !box.checked).map(box => box.value) }
        : action === 'edit' ? { text: { headline: $('[data-word="headline"]').value, tagline: $('[data-word="tagline"]').value,
          highlights: [0, 1, 2].map(i => $(`[data-word="h${i}"]`).value) } } : {};
      const result = await posterCommand({ action, date: inbox?.week, subject: $('[data-subject]').value, ...extra });
      inbox = result.inbox;
      if (action === 'refresh' && result.poster?.status === 'generating') inbox.generating = true;
      if (action === 'edit') wordsFor = null;
      status.textContent = action === 'approve' ? (live ? 'Updated — the Discord post now shows this version.' : 'Approved. DBusker posts it Monday at 9:00 ET.')
        : action === 'deny' ? 'Denied.' : action === 'edit' ? 'Words saved on a new version (no credits used).' : '';
      document.dispatchEvent(new CustomEvent('community-poster-count-updated',
        { detail: { count: inbox.poster?.status === 'draft' && inbox.poster.imageId ? 1 : 0 } }));
    } catch (error) {
      status.textContent = error.message;
    }
    busy(false);
    render();
  }));

  const refreshBadge = async () => {
    root.classList.toggle('hidden', !isAdminWallet());
    if (!isAdminWallet() || !service()) { setPayrollBadge($('[data-title]'), 0, ''); return; }
    try {
      const badge = await fetch(`${service()}/api/community-poster/badge`, { cache: 'no-store' }).then(r => r.json());
      setPayrollBadge($('[data-title]'), badge.awaiting, 'Weekly poster awaiting approval');
    } catch {}
  };
  const reset = () => { inbox = null; selected = null; wordsFor = null; clearTimeout(poll); status.textContent = ''; render(); void refreshBadge(); };
  for (const name of ['wallet-connected', 'wallet-disconnected']) document.addEventListener(name, reset);
  root.addEventListener('toggle', () => { if (root.open && !inbox && isAdminWallet()) void load(false); });
  reset();
}

function initialize() {
  mountCommunityPoster(document.getElementById('admin-community-poster'));
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initialize, { once: true });
else initialize();
