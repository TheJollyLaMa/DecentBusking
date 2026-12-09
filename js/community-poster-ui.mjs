import { isAdminWallet } from './admin-access.mjs';
import { setPayrollBadge } from './payroll-badges.mjs';

const SUBJECTS = { busking: 'This week in DecentBusking', agency: 'Agency focus (most worked-on project)', custom: 'Custom subject (use the prompt)' };
const STATUS = { draft: '🟡 Awaiting your approval', approved: '✅ Approved for Monday 9:00 ET', denied: '⛔ Denied — nothing posts this week',
  posted: '📨 Posted', generating: '🎨 Painting a fresh poster…', failed: '⚠️ Generation failed' };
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
      <div class="poster-workspace" data-workspace hidden>
        <a class="poster-preview" data-preview-link target="_blank" rel="noopener"><img data-preview alt="This week's poster draft"></a>
        <div class="poster-side">
          <p class="poster-state" data-state></p>
          <p class="poster-meta" data-meta></p>
          <label>Subject<select data-subject>${Object.entries(SUBJECTS).map(([value, label]) =>
            `<option value="${value}">${label}</option>`).join('')}</select></label>
          <label>Last change or new subject <span class="poster-info" title="Leave empty for a fresh take. Example: 'more cosmic, feature the phone booth' or 'celebrate the Primordial Pins campaign'.">ⓘ</span>
            <textarea data-tweak rows="3" maxlength="400" placeholder="Optional direction for the next refresh"></textarea></label>
          <div class="poster-actions">
            <button type="button" class="admin-btn admin-btn-secondary" data-action="refresh">↻ Refresh</button>
            <button type="button" class="admin-btn" data-action="approve">✓ Approve</button>
            <button type="button" class="admin-btn admin-btn-secondary" data-action="deny">✕ Deny</button>
          </div>
        </div>
      </div>
      <p class="admin-status" data-status role="status" aria-live="polite"></p>
    </div>`;
  const $ = selector => root.querySelector(selector);
  const status = $('[data-status]');
  let poll = 0;
  let inbox = null;
  const busy = on => root.querySelectorAll('button').forEach(button => { button.disabled = on; });

  const render = () => {
    const poster = inbox?.poster;
    $('[data-workspace]').hidden = !inbox;
    $('[data-unlock]').hidden = !!inbox;
    if (!inbox) return;
    const generating = inbox.generating || poster?.status === 'generating';
    $('[data-state]').textContent = generating ? STATUS.generating
      : poster ? `${STATUS[poster.status] || poster.status}${poster.error ? ` — ${poster.error}` : ''}`
        : `No draft yet — one is painted automatically ${new Date(inbox.draftAt).toLocaleString()}, or press Refresh.`;
    $('[data-meta]').textContent = `For ${new Date(inbox.postAt).toLocaleString([], { weekday: 'long', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}` +
      ` · Runway art ${inbox.artBudget.used}/${inbox.artBudget.limit} this week${inbox.runwayConfigured ? '' : ' (not configured)'}` +
      (poster?.artSource === 'library' ? ' · fallback art' : '');
    const img = $('[data-preview]');
    if (poster?.imageId) {
      const src = `${service()}/api/community-poster/image/${poster.imageId}.png`;
      if (img.getAttribute('src') !== src) img.src = src;
      $('[data-preview-link]').href = src;
      img.hidden = false;
    } else img.hidden = true;
    if (poster && document.activeElement !== $('[data-subject]')) $('[data-subject]').value = poster.subject;
    $('[data-action="approve"]').disabled = generating || !poster?.imageId || poster.status === 'approved' || poster.status === 'posted';
    $('[data-action="deny"]').disabled = generating || poster?.status === 'denied' || poster?.status === 'posted';
    $('[data-action="refresh"]').disabled = generating || poster?.status === 'posted';
    setPayrollBadge($('[data-title]'), poster?.status === 'draft' && poster.imageId ? 1 : 0, 'Weekly poster awaiting approval');
    clearTimeout(poll);
    if (generating) poll = setTimeout(() => void load(false), 6000);
  };

  async function load(allowSign = true) {
    try {
      inbox = (await posterCommand({ action: 'inbox' }, { allowSign })).inbox;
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
  root.querySelectorAll('[data-action]').forEach(button => button.addEventListener('click', async () => {
    const action = button.dataset.action;
    if (action === 'deny' && !confirm('Deny this week\'s poster? Nothing will be posted on Monday unless you refresh and approve a new one.')) return;
    busy(true);
    status.textContent = action === 'refresh' ? 'Sending to the studio…' : 'Saving…';
    try {
      const result = await posterCommand({ action, date: inbox?.week, subject: $('[data-subject]').value,
        ...(action === 'refresh' ? { tweak: $('[data-tweak]').value } : {}) });
      inbox = result.inbox;
      if (action === 'refresh' && result.poster?.status === 'generating') inbox.generating = true;
      status.textContent = action === 'approve' ? 'Approved. DBusker posts it Monday at 9:00 ET.' : action === 'deny' ? 'Denied.' : '';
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
  const reset = () => { inbox = null; clearTimeout(poll); status.textContent = ''; render(); void refreshBadge(); };
  for (const name of ['wallet-connected', 'wallet-disconnected']) document.addEventListener(name, reset);
  root.addEventListener('toggle', () => { if (root.open && !inbox && isAdminWallet()) void load(false); });
  reset();
}

function initialize() {
  mountCommunityPoster(document.getElementById('admin-community-poster'));
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initialize, { once: true });
else initialize();
