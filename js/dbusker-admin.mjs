// Owner-only DBusker steward panel: monthly stats, credit left, and questions DBusker could not answer.
import { isAdminWallet } from './admin-access.mjs';

// Must match agent-service/admin-auth.mjs exactly.
export function dbuskerAdminAuthorization({ address, origin, issuedAt, command }) {
  return ['DBusker steward dashboard v1', `Wallet: ${String(address).toLowerCase()}`, `Origin: ${origin}`,
    `Issued: ${issuedAt}`, `Command: ${JSON.stringify(command)}`].join('\n');
}

const escape = value => String(value ?? '').replace(/[&<>"']/g, char =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const number = value => Number(value || 0).toLocaleString('en-US');
const usd = value => `$${Number(value || 0).toFixed(2)}`;

export function creditView(billing, credits) {
  const calls = credits && credits.limit > 0
    ? { used: credits.used, limit: credits.limit, left: Math.max(0, credits.limit - credits.used),
      ratio: Math.min(1, credits.used / credits.limit) } : null;
  if (!billing?.available) return { available: false, reason: billing?.reason || 'Billing is unavailable.', calls };
  const left = Math.max(0, billing.monthlyBudget - billing.spent);
  return { available: true, spent: billing.spent, budget: billing.monthlyBudget, left,
    ratio: billing.monthlyBudget > 0 ? Math.min(1, billing.spent / billing.monthlyBudget) : 1, month: billing.month, calls };
}

export function markdownExport(month, items) {
  const open = items.filter(item => item.status === 'open');
  const lines = [`# DBusker questions to train on · ${month}`, '',
    `${open.length} open of ${items.length} grouped questions. Personal details were removed before saving.`, ''];
  for (const item of open) {
    lines.push(`- (${item.count}×, ${item.outcome.replace(/_/g, ' ')}, last ${item.lastDay}) ${item.question.replace(/\s+/g, ' ')}`);
  }
  if (!open.length) lines.push('- Nothing open this month.');
  return `${lines.join('\n')}\n`;
}

const STYLE = `
.dbusker-admin{width:min(760px,94vw);max-height:90vh;border:1px solid rgba(240,192,64,.45);border-radius:18px;
  background:radial-gradient(circle at 12% 0,rgba(240,192,64,.14),transparent 45%),#0f0c17;color:#f4ead2;padding:0}
.dbusker-admin::backdrop{background:rgba(5,3,10,.72)}
.dbusker-admin form{padding:1.2rem 1.4rem 1.4rem;display:grid;gap:1rem}
.dbusker-admin header{display:flex;gap:.9rem;align-items:center}
.dbusker-admin header img{width:58px;height:58px;border-radius:50%;object-fit:cover;border:2px solid #f0c040;
  box-shadow:0 0 18px rgba(240,192,64,.35)}
.dbusker-admin h3{margin:0;font-size:1.25rem}.dbusker-admin header p{margin:.15rem 0 0;opacity:.72;font-size:.85rem}
.dbusker-admin [data-close]{margin-left:auto;background:none;border:0;color:inherit;font-size:1.6rem;cursor:pointer}
.dbusker-admin .tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(96px,1fr));gap:.6rem}
.dbusker-admin .tile{background:rgba(255,255,255,.05);border-radius:12px;padding:.7rem;text-align:center}
.dbusker-admin .tile b{display:block;font-size:1.45rem;color:#f0c040}.dbusker-admin .tile span{font-size:.78rem;opacity:.75}
.dbusker-admin .gauge{display:grid;grid-template-columns:96px 1fr;gap:1rem;align-items:center;
  background:rgba(255,255,255,.04);border-radius:14px;padding:.8rem}
.dbusker-admin .gauge svg{width:96px;height:96px}.dbusker-admin .gauge p{margin:.2rem 0}
.dbusker-admin .unavailable{opacity:.8;font-style:italic}
.dbusker-admin .questions{display:grid;gap:.5rem;max-height:38vh;overflow:auto;padding-right:.3rem}
.dbusker-admin .question{display:grid;grid-template-columns:auto 1fr auto;gap:.7rem;align-items:start;
  background:rgba(255,255,255,.05);border-radius:12px;padding:.6rem .7rem}
.dbusker-admin .question[data-status=trained],.dbusker-admin .question[data-status=dismissed]{opacity:.5}
.dbusker-admin .count{min-width:2.2rem;text-align:center;font-weight:700;color:#0f0c17;background:#f0c040;border-radius:999px;padding:.1rem .45rem}
.dbusker-admin .question small{display:block;opacity:.65;margin-top:.2rem}
.dbusker-admin .question .actions{display:flex;gap:.3rem;flex-wrap:wrap;justify-content:flex-end}
.dbusker-admin button{font:inherit}.dbusker-admin .toolbar{display:flex;gap:.6rem;flex-wrap:wrap;align-items:center}
.dbusker-admin .toolbar label{display:flex;gap:.4rem;align-items:center}
.dbusker-admin .note{font-size:.78rem;opacity:.65;margin:0}
.dbusker-admin [role=status]:empty{display:none}
@media (max-width:520px){.dbusker-admin .question{grid-template-columns:auto 1fr}
  .dbusker-admin .question .actions{grid-column:1/-1;justify-content:flex-start}}
`;

function gauge(ratio) {
  const angle = Math.max(0, Math.min(1, ratio)) * 2 * Math.PI, r = 40;
  const x = 48 + r * Math.sin(angle), y = 48 - r * Math.cos(angle), large = ratio > 0.5 ? 1 : 0;
  const color = ratio >= 0.9 ? '#ff6b6b' : ratio >= 0.7 ? '#ffb347' : '#7ee0a1';
  const arc = ratio >= 1 ? `<circle cx="48" cy="48" r="${r}" fill="none" stroke="${color}" stroke-width="10"/>`
    : ratio > 0 ? `<path d="M48 8 A${r} ${r} 0 ${large} 1 ${x.toFixed(2)} ${y.toFixed(2)}" fill="none" stroke="${color}" stroke-width="10" stroke-linecap="round"/>` : '';
  return `<svg viewBox="0 0 96 96" role="img" aria-label="${Math.round(ratio * 100)}% used">
    <circle cx="48" cy="48" r="${r}" fill="none" stroke="rgba(255,255,255,.1)" stroke-width="10"/>${arc}
    <text x="48" y="54" text-anchor="middle" fill="#f4ead2" font-size="18">${Math.round(ratio * 100)}%</text></svg>`;
}

let dialog, authorization;
for (const name of ['wallet-connected', 'wallet-disconnected']) {
  document.addEventListener(name, () => { authorization = null; dialog?.close(); });
}

async function steward(command) {
  const signer = window._wallet?.signer, address = window._wallet?.address;
  if (!signer || !address || !isAdminWallet(address)) throw new Error('Connect the owner wallet first.');
  const service = window.DecentConfig?.dbusker?.serviceUrl;
  if (!service) throw new Error('DBusker service is not configured.');
  let body;
  // One read-only signature covers dashboard refreshes for about four minutes; marks always sign.
  if (command.action === 'dashboard' && authorization && authorization.address === address &&
      authorization.month === command.month && Date.now() - Date.parse(authorization.body.issuedAt) < 240000) {
    body = authorization.body;
  } else {
    body = { address, origin: location.origin, issuedAt: new Date().toISOString(), command };
    body.signature = await signer.signMessage(dbuskerAdminAuthorization(body));
    if (command.action === 'dashboard') authorization = { address, month: command.month, body };
  }
  const response = await fetch(`${service.replace(/\/$/, '')}/steward`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    signal: AbortSignal.timeout(30000),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || `DBusker HTTP ${response.status}`);
  return result;
}

function render(state) {
  const { stats, billing, credits, unanswered, service, month, months } = state;
  const credit = creditView(billing, credits);
  const calls = credit.calls ? `<p>Pilot call credits: <b>${number(credit.calls.left)}</b> left of ${number(credit.calls.limit)}
    (${number(credit.calls.used)} used since launch).</p>` : '';
  dialog.querySelector('[data-body]').innerHTML = `
    <section class="tiles" aria-label="This month">
      <div class="tile"><b>${number(stats.questions)}</b><span>questions</span></div>
      <div class="tile"><b>${number(stats.answered)}</b><span>answered</span></div>
      <div class="tile"><b>${number(stats.unanswered)}</b><span>couldn't answer</span></div>
      <div class="tile"><b>${number(stats.escalated)}</b><span>deeper review</span></div>
      <div class="tile"><b>${number(stats.errors + stats.cancelled)}</b><span>errors / cancelled</span></div>
      <div class="tile"><b>${number(stats.inputTokens + stats.outputTokens)}</b><span>tokens${stats.usageMissing ? ' (at least)' : ''}</span></div>
    </section>
    <section class="gauge" aria-label="Credit left this cycle">
      ${credit.available ? gauge(credit.ratio) : gauge(credit.calls?.ratio || 0)}
      <div>${credit.available
        ? `<p><b>${usd(credit.left)}</b> left of ${usd(credit.budget)} for ${escape(credit.month)}</p><p>${usd(credit.spent)} spent so far (provider billing, about a minute behind).</p>`
        : `<p class="unavailable">Dollar spend: ${escape(credit.reason)}</p>`}${calls}</div>
    </section>
    <section>
      <div class="toolbar">
        <h4 style="margin:0">Questions DBusker couldn't answer</h4>
        <label>Month <select data-month>${months.map(value =>
          `<option value="${escape(value)}"${value === month ? ' selected' : ''}>${escape(value)}</option>`).join('')}</select></label>
        <label><input type="checkbox" data-open-only checked> Open only</label>
        <button type="button" data-export>Copy month as Markdown</button>
      </div>
      <p class="note">Grouped by similar wording, most-asked first. Wallets, names, links and numbers were removed before saving; entries expire after 120 days.</p>
      <div class="questions" data-questions></div>
    </section>
    <p class="note">Handoff ${escape(service.digest.slice(0, 12))} · source commit ${escape(String(service.commit).slice(0, 7))} ·
      ${service.enabled ? 'chat enabled' : 'chat disabled'}${service.approved ? '' : ' · handoff not approved'}</p>`;
  renderQuestions(state);
  dialog.querySelector('[data-month]').addEventListener('change', event => load(event.target.value));
  dialog.querySelector('[data-open-only]').addEventListener('change', () => renderQuestions(state));
  dialog.querySelector('[data-export]').addEventListener('click', async () => {
    const text = markdownExport(month, unanswered);
    try { await navigator.clipboard.writeText(text); status('Copied. Paste it into your training notes.'); }
    catch { status('Clipboard unavailable; the Markdown is shown below.'); dialog.querySelector('[data-questions]').insertAdjacentHTML('afterbegin', `<pre style="white-space:pre-wrap">${escape(text)}</pre>`); }
  });
}

function renderQuestions(state) {
  const openOnly = dialog.querySelector('[data-open-only]').checked;
  const items = state.unanswered.filter(item => !openOnly || item.status === 'open');
  const list = dialog.querySelector('[data-questions]');
  list.innerHTML = items.length ? items.map(item => `<div class="question" data-status="${escape(item.status)}">
      <span class="count" title="Times asked">${number(item.count)}×</span>
      <div>${escape(item.question)}<small>${escape(item.outcome.replace(/_/g, ' '))} · ${escape(item.task)} · ${escape(item.firstDay)}${item.lastDay !== item.firstDay ? ` → ${escape(item.lastDay)}` : ''}${item.status !== 'open' ? ` · ${escape(item.status)}` : ''}</small></div>
      <div class="actions">${item.status === 'open'
        ? `<button type="button" data-mark="trained" data-id="${escape(item.id)}">Trained ✓</button><button type="button" data-mark="dismissed" data-id="${escape(item.id)}">Dismiss</button>`
        : `<button type="button" data-mark="open" data-id="${escape(item.id)}">Reopen</button>`}</div></div>`).join('')
    : `<p class="note">${state.unanswered.length ? 'Everything this month is trained or dismissed. 🎉' : 'No unanswered questions saved for this month.'}</p>`;
  list.querySelectorAll('[data-mark]').forEach(button => button.addEventListener('click', async () => {
    button.disabled = true;
    status('Confirm the steward signature in your wallet…');
    try {
      const current = dialog;
      await steward({ action: 'mark', ids: [button.dataset.id], status: button.dataset.mark });
      if (dialog !== current) return;
      const item = state.unanswered.find(entry => entry.id === button.dataset.id);
      if (item) item.status = button.dataset.mark;
      status('Saved.');
      renderQuestions(state);
    } catch (error) { if (dialog) { status(error.message); button.disabled = false; } }
  }));
}

function status(text) { dialog?.querySelector('[role="status"]')?.replaceChildren(text); }

async function load(month) {
  status('Confirm the read-only steward signature in your wallet…');
  const current = dialog;
  try {
    const state = await steward({ action: 'dashboard', ...(month ? { month } : {}) });
    if (dialog !== current) return;
    render(state);
    status('');
  } catch (error) { if (dialog === current) status(error.message); }
}

export function openDBuskerAdmin() {
  if (!isAdminWallet()) return;
  if (dialog?.open) { dialog.focus(); return; }
  if (!document.getElementById('dbusker-admin-style')) {
    const style = document.createElement('style');
    style.id = 'dbusker-admin-style';
    style.textContent = STYLE;
    document.head.append(style);
  }
  const returnFocus = document.activeElement;
  dialog = document.createElement('dialog');
  dialog.className = 'dbusker-admin';
  dialog.setAttribute('aria-labelledby', 'dbusker-admin-title');
  dialog.innerHTML = `<form method="dialog">
    <header><img src="img/D_Busker.jpeg" alt=""><div><h3 id="dbusker-admin-title">DBusker</h3>
      <p>This month's help, credit left and what to teach him next.</p></div>
      <button type="button" data-close aria-label="Close DBusker panel">×</button></header>
    <p role="status" aria-live="polite"></p>
    <div data-body><p class="note">Unlock with a read-only owner signature. No transaction or gas.</p></div>
  </form>`;
  document.body.append(dialog);
  dialog.showModal();
  dialog.querySelector('[data-close]').addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => {
    dialog.remove();
    dialog = null;
    if (returnFocus?.isConnected) returnFocus.focus();
  }, { once: true });
  load();
}

document.addEventListener('open-dbusker-admin', openDBuskerAdmin);
