const DISMISSED = 'decentbusking:dbusker:dismissed:v1';

const PROJECT_URLS = Object.freeze({
  dmtv: 'https://decentagency.space/DMTv/',
  dvert: 'https://decentagency.space/DVert/',
  djuke: 'https://decentagency.space/DecentJukebox/',
  'decent-calendar': 'https://thejollylama.github.io/DecentCalendar/',
  'dbusk-radio': 'https://decentagency.space/DBuskRadio/',
  'decent-canopy': 'https://thejollylama.github.io/DecentCanopy/',
  'planning-office': 'https://decentagency.space/',
});

const PATHS = [
  { title: 'Earn today or this week', label: 'Find an opportunity', note: 'Live funds, campaigns & shows.', icon: 'sun',
    question: 'Where can I earn a buck today or this week on DecentBusking? Check the live funds, running campaigns and scheduled events, and explain what I need to qualify.' },
  { title: 'Help build or test', label: 'Tinker', note: 'Small fixes. Real impact.', icon: 'tools',
    question: "I'm not a coder. Could testing help with repo dev, and how do I file an issue?" },
  { title: 'Keep a community copy', label: 'Keep the signal', note: 'A little help from IPFS.', icon: 'signal',
    question: 'Can I earn IPFS pinning rewards by keeping a copy of the community music?' },
  { title: 'Artists & weekly funds', label: 'Take the stage', note: 'Music, shows & shared pots.', icon: 'star',
    question: 'How do Top10, Playback and Live Performance funds work, and what makes someone eligible?' },
  { title: 'Promote with DVert', label: 'Make some waves', note: 'Your project. A wider horizon.', icon: 'waves',
    question: 'I want to run a DVert ad campaign. How do I trace its funds to artists and platform builders?' },
  { title: 'Listen & make a playlist', label: 'Find your groove', note: 'A mix for you. Or everyone.', icon: 'notes',
    question: 'Show me the bunny tutorial for DJuke playlists, Personal Play and radio takeover.' },
  { title: 'Collaborators & albums', label: 'Share the tune', note: 'Good company. Clear splits.', icon: 'link',
    question: 'How do album collaborators agree to split payments, and which version supports that?' },
  { title: 'Build my own beacon', label: 'Light a beacon', note: 'Your own corner of Earth.', icon: 'beacon',
    question: 'I want to fork this and host my own community beacon. What do I need?' },
];

const MARKS = {
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l2 2m10 10 2 2M5 19l2-2M17 7l2-2"/>',
  tools: '<path d="m8 6 4 4m-6 8 7-7m1-5a5 5 0 0 0 5 6l-7 7-4-4 7-7a5 5 0 0 0 6 5"/><path d="m4 4 3 1 1 3-2 2-3-1-1-3z"/>',
  signal: '<path d="m12 3 8 5v8l-8 5-8-5V8zM4 8l8 5 8-5m-8 5v8"/><path d="m8 6 8 5"/>',
  star: '<path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2-5.6-3-5.6 3 1.1-6.2L3 9.6l6.2-.9z"/>',
  waves: '<path d="M3 8c3-5 5 5 9 0s6 5 9 0M3 13c3-5 5 5 9 0s6 5 9 0M3 18c3-5 5 5 9 0s6 5 9 0"/>',
  notes: '<path d="M9 17V5l11-2v12M9 8l11-2"/><ellipse cx="6" cy="18" rx="3" ry="2"/><ellipse cx="17" cy="16" rx="3" ry="2"/>',
  link: '<path d="m10 14 4-4m-6 1-3 3a4 4 0 0 0 6 6l3-3m2-4 3-3a4 4 0 0 0-6-6l-3 3"/><path d="m5 5 1 1m12 12 1 1"/>',
  beacon: '<path d="m8 21 2-11h4l2 11M7 21h10M9 10V6h6v4M10 6l2-3 2 3M5 5 2 3m17 2 3-2M5 9H1m18 0h4"/><path d="M11 16h2"/>',
};

function mark(name) {
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${MARKS[name]}</svg>`;
}

export function validServiceUrl(value) {
  const url = new URL(value);
  if ((url.protocol !== 'https:' && !(url.protocol === 'http:' &&
      ['localhost', '127.0.0.1'].includes(url.hostname))) || url.username || url.password ||
      url.search || url.hash) throw new Error('DBusker requires an HTTPS service URL (HTTP only on localhost).');
  return url.href.replace(/\/$/, '');
}

// A service still running an older approved pack names the pre-domain Pages host; map it to the reviewed page.
const legacyAgencyUrl = href => href.replace(/^https:\/\/decentagency\.space\//, 'https://a-decent-agency.github.io/');

export function projectRecommendationUrl(project) {
  const url = new URL(project?.url);
  const reviewed = PROJECT_URLS[project.id];
  if (!reviewed || ![reviewed, legacyAgencyUrl(reviewed)].includes(url.href) || url.protocol !== 'https:' ||
      url.username || url.password) {
    throw new Error('DBusker returned an unexpected project URL.');
  }
  return reviewed;
}

export function companionBlocked(document) {
  const visibleModal = [...document.querySelectorAll('dialog[open], [aria-modal="true"]')].some(element => {
    for (let node = element; node; node = node.parentElement) {
      const style = document.defaultView.getComputedStyle(node);
      if (node.hidden || node.classList.contains('hidden') || node.getAttribute('aria-hidden') === 'true' ||
          style.display === 'none' || style.visibility === 'hidden') return false;
    }
    return true;
  });
  return Boolean(visibleModal ||
    document.getElementById('decentbusking-tutorial-overlay')?.hidden === false ||
    document.getElementById('mint-submit-btn')?.disabled ||
    document.getElementById('devert-audio-mode')?.getAttribute('aria-pressed') === 'true');
}

export function initDBusker({ document = globalThis.document, window = globalThis.window } = {}) {
  const config = window.DecentConfig?.dbusker;
  if (!config?.enabled || document.getElementById('dbusker-companion')) return;
  let base;
  try { base = validServiceUrl(config.serviceUrl); }
  catch (error) {
    console.error('[dbusker] invalid configuration:', error.message);
    return;
  }
  const host = document.createElement('aside');
  host.id = 'dbusker-companion';
  const root = host.attachShadow({ mode: 'open' });
  root.innerHTML = `
    <link rel="stylesheet" href="${new URL('../css/dbusker.css?v=20261217-landing', import.meta.url).href}">
    <div class="entry" hidden><span role="status"></span><button type="button" hidden></button></div>
    <div class="greeting" hidden><span>How can I help you, Earthling?</span><button type="button" class="dismiss" aria-label="Dismiss DBusker greeting">Not now</button></div>
    <button type="button" class="launcher" aria-label="Ask DBusker, AI community guide" aria-expanded="false" aria-controls="dbusker-chat">
      <span class="launcher-portrait"><img src="${new URL('../img/D_Busker.jpeg', import.meta.url).href}" alt="" width="58" height="58"></span><span>Ask DBusker</span><span class="signal-dot" aria-hidden="true"></span>
    </button>
    <section id="dbusker-chat" role="dialog" aria-labelledby="dbusker-title" hidden>
      <header class="cabin-header"><span class="station-mark" aria-hidden="true">${mark('beacon')}</span><h2 id="dbusker-title">DBusker <small>a hobo in know know</small></h2><div class="cabin-controls"><button type="button" class="close" aria-label="Close DBusker chat" title="Close chat">Close</button></div></header>
      <div class="cabin-body">
      <div class="welcome">
        <div class="avatar-pathways">
          <button type="button" class="portrait-port" aria-label="DBusker quick pathways" aria-expanded="false" aria-controls="dbusker-pathways"><span class="orbit orbit-one" aria-hidden="true"></span><span class="orbit orbit-two" aria-hidden="true"></span><img src="${new URL('../img/D_Busker.jpeg', import.meta.url).href}" alt="DBusker, your street-corner companion" width="92" height="92"></button>
          <div class="starters" id="dbusker-pathways" role="group" aria-label="Quick pathways" hidden>
            <p class="path-hint">Pick a quick pathway</p>
            ${PATHS.map((route, index) => `<div class="path-slot" style="--angle:${index * 36}deg"><button type="button" class="path path-${route.icon}" aria-label="${route.label}: ${route.title.replaceAll('&', '&amp;')}" data-label="${route.label}" data-starter="${route.question.replaceAll('&', '&amp;').replaceAll('"', '&quot;')}"><span class="path-medallion">${mark(route.icon)}</span></button></div>`).join('')}
            <div class="path-slot" style="--angle:288deg"><button type="button" class="path rabbit-toggle" aria-label="Follow the white rabbit: explore tutorials" data-label="Follow the white rabbit" data-starter="Show me the white rabbit tutorials and help me choose where to start." aria-expanded="false" aria-controls="dbusker-tutorials"><span class="path-medallion rabbit-icon" aria-hidden="true">🐇</span></button></div>
            <div class="path-slot issue-path" style="--angle:324deg"><button type="button" class="path report-issue" aria-label="Report a bug on GitHub" data-label="Report a bug on GitHub" data-starter="I found a bug. Help me write my first issue and understand bug catcher credit."><span class="path-medallion bugs" aria-hidden="true"><span>🐞</span><span>🐜</span></span></button><button type="button" class="issue-info-toggle" aria-label="About reporting bugs and contributor onboarding" aria-expanded="false" aria-controls="dbusker-issue-info">i</button></div>
          </div>
        </div>
        <div class="welcome-copy"><p class="hello">How can I help you, <br><em>Earthling?</em></p></div>
      </div>
      <div class="chat-space">
        <div class="rabbit-trails" id="dbusker-tutorials" hidden>
          <p class="tutorial-heading">Tutorials <small>Open a trail in a new tab</small></p>
          <ol class="tutorial-links" aria-label="Rabbit tutorials">
            <li><a href="https://github.com/TheJollyLaMa/DecentBusking/blob/main/docs/NEWCOMERS.md" target="_blank" rel="noopener noreferrer">First steps: listen &amp; bring a song</a></li>
            <li><a href="?tutorial=payroll" target="_blank" rel="noopener noreferrer">Follow the funds &amp; payment proofs</a></li>
            <li><a href="?tutorial=playlists" target="_blank" rel="noopener noreferrer">DJuke: make a playlist</a></li>
            <li><a href="?tutorial=splits" target="_blank" rel="noopener noreferrer">Collaborators &amp; song splits</a></li>
          </ol>
        </div>
        <div class="issue-info" id="dbusker-issue-info" hidden>
          <p>Ask me for wording, then review it in the local report helper. You submit on GitHub; a maintainer approves reward labels.</p>
          <p>Try: “I found a bug. Help me write my first issue and become a contributor.” Tell me what happened, what you expected, and how to repeat it. Check existing issues and remove private information before submitting.</p>
          <p>Anyone can <a href="https://github.com/TheJollyLaMa/DecentBusking/issues/new?template=bug-report.yml" target="_blank" rel="noopener noreferrer">file a first bug report</a>. For contributor rewards, submit a <a href="https://github.com/TheJollyLaMa/DecentBusking/issues/new?template=whitelist-request.yml" target="_blank" rel="noopener noreferrer">Contributor Request</a>; it publicly includes your GitHub handle and payout address. Maintainer approval and other reward conditions apply. This is separate from the DBusker chat invitation.</p>
          <button type="button" class="open-issue-helper">Open the local report helper</button>
        </div>
      <label class="consent"><input type="checkbox"> I agree to send my questions, recent chat context and requested public-chain evidence to OpenAI.
        For payment questions, this may include my connected wallet address or a public wallet/transaction I ask about, amounts and payment history. Read-only lookups use public Base RPC and the public earnings index.
        Don't share secrets. Chat is kept in server memory for up to 15 minutes; the provider's own retention policy also applies.
        The steward keeps private per-wallet credit/token totals, not full conversation logs. If DBusker can't answer, that question and its reply are saved with your wallet for up to 30 days of steward review (you can delete them below). A copy of the question alone, with wallets, names, links and numbers removed, is kept without your wallet for up to about 120 days so the steward can add missing FAQ answers. A separate share preview lets you submit any other exchange. Human review, not automatic training.
        <a href="https://developers.openai.com/api/docs/guides/your-data" target="_blank" rel="noopener noreferrer">Provider data policy</a></label>
      <div class="actions"><button type="button" class="signin">Sign in with wallet</button><button type="button" class="signout" hidden>Sign out</button></div>
      <p class="status" role="status" aria-live="polite">Invite-only. Connect through the site header, then sign in here on Base. No gas or payment.</p>
      <p class="route-result" role="status" aria-live="polite"></p>
      <p class="usage-note" role="status" aria-live="polite"></p>
      <div class="transcript" role="log" aria-label="DBusker conversation" aria-live="polite" tabindex="0"></div>
      <form>
        <details class="privacy-info" hidden><summary aria-label="About DBusker privacy and access">i</summary>
          <p>Questions, recent chat and requested public Base evidence go to OpenAI, including wallet addresses and payment details when relevant. Don't share secrets. Chat stays in server memory for up to 15 minutes; OpenAI's retention policy also applies. Usage is counted against the claimed wallet, which is not verified. Private review records are unavailable in this mode, and unanswered questions are not saved for review. <a href="https://developers.openai.com/api/docs/guides/your-data" target="_blank" rel="noopener noreferrer">Provider data policy</a></p>
        </details>
        <textarea id="dbusker-question" aria-label="Your question" placeholder="Your question" enterkeyhint="send" title="Enter to send, Shift+Enter for a new line" maxlength="2000" rows="3" required disabled></textarea>
        <div class="composer-actions"><label class="mode-label" title="Automatic chooses a model and may use a deeper pass. Efficient uses one light pass; Deep dive uses one stronger pass."><span aria-hidden="true">🤖</span><select id="dbusker-mode" aria-label="Answer style" aria-describedby="dbusker-mode-note">
          <option value="efficient">Efficient</option>
          <option value="balanced" selected>Automatic</option>
          <option value="deep">Deep dive</option>
        </select></label><button type="submit" class="send" disabled>Ask DBusker</button></div>
        <p class="mode-note" id="dbusker-mode-note" role="status" aria-live="polite">For your next question: Balanced chooses a model locally and may make one deeper pass. Changing mode does not resend a question.</p>
      </form>
      <details class="review-share" hidden>
        <summary>Help DBusker improve: preview an exchange for the steward</summary>
        <p>Optional. Only this question, answer, linked sources and model/handoff receipt are shared, together with your signed-in wallet and sharing time. No earlier turns or raw chain lookup are included. Keep for up to 30 days; delete from the active inbox below. Provider/operator backups have their own retention policies. Clearing chat does not delete a shared exchange. This is human review, not automatic model training. Don't share secrets.</p>
        <pre class="review-preview"></pre>
        <button type="button" class="share-exchange">Share this preview with the steward</button>
      </details>
      <p class="review-status" role="status" aria-live="polite"></p>
      <div class="shared-reviews" aria-label="Your shared exchanges"></div>
      </div>
      </div>
      <div class="cabin-foot"><div class="budget-meter"><span class="budget-label" role="status">DBusker budget unavailable</span><progress class="budget-progress" max="100" aria-label="DBusker monthly budget remaining"></progress></div>
        <details class="budget-info"><summary aria-label="About the shared DBusker budget">i</summary><p>OpenAI's DBusker project spending is shared by invited wallets. Reporting may lag. Remaining means the configured monthly target minus reported spending, not the prepaid balance or a guaranteed spending cap. The target must be updated if the project limit changes.</p></details>
      </div>
    </section>`;
  host.hidden = true;
  document.body.append(host);
  const find = selector => root.querySelector(selector);
  const avatar = find('.avatar-pathways'), portrait = find('.portrait-port'), pathways = find('.starters');
  let pathsPinned = false;
  function setPathsOpen(open) {
    pathways.hidden = !open;
    portrait.setAttribute('aria-expanded', String(open));
    if (!open) pathsPinned = false;
  }
  portrait.addEventListener('pointerenter', event => { if (event.pointerType !== 'touch') setPathsOpen(true); });
  portrait.addEventListener('focus', () => setPathsOpen(true));
  portrait.addEventListener('click', () => { pathsPinned = !pathsPinned; setPathsOpen(pathsPinned); });
  avatar.addEventListener('pointerleave', () => { if (!pathsPinned && !avatar.contains(root.activeElement)) setPathsOpen(false); });
  avatar.addEventListener('focusout', () => window.setTimeout(() => {
    if (!avatar.contains(root.activeElement)) setPathsOpen(false);
  }, 0));
  root.addEventListener('pointerdown', event => { if (!avatar.contains(event.target)) setPathsOpen(false); });
  root.querySelectorAll('.path').forEach(button => {
    const describe = () => { find('.path-hint').textContent = button.dataset.label; };
    button.addEventListener('pointerenter', describe);
    button.addEventListener('focus', describe);
  });
  find('.open-issue-helper').addEventListener('click', () => {
    setPathsOpen(false);
    document.dispatchEvent(new window.CustomEvent('open-issue-helper'));
  });
  for (const [button, content] of [['.rabbit-toggle', '.rabbit-trails'], ['.issue-info-toggle', '.issue-info']]) {
    find(button).addEventListener('click', () => {
      const target = find(content);
      target.hidden = !target.hidden;
      find(button).setAttribute('aria-expanded', String(!target.hidden));
      setPathsOpen(false);
      if (!target.hidden) {
        target.tabIndex = -1;
        target.focus();
        target.scrollIntoView({ block: 'nearest' });
      }
    });
  }
  const launcher = find('.launcher'), panel = find('section'), status = find('.status');
  const consent = find('input'), signin = find('.signin'), signout = find('.signout');
  const question = find('textarea'), send = find('.send'), transcript = find('.transcript');
  const dockInStudio = () => {
    const dock = document.getElementById('recording-edit-companion');
    const docked = Boolean(dock && document.body.classList.contains('recording-edit-open'));
    host.toggleAttribute('studio-docked', docked);
    (docked ? dock : document.body).append(host);
  };
  document.addEventListener('recording-editor-toggled', dockInStudio);
  dockInStudio();
  const mode = find('#dbusker-mode');
  const modeNotes = {
    efficient: 'Efficient selected for your next question. One light-model pass; no deeper pass or automatic retry. Changing mode does not resend a question.',
    balanced: 'Balanced selected for your next question. Automatic triage with at most one deeper pass. Changing mode does not resend a question.',
    deep: 'Deep dive selected for your next question. One stronger-model pass; missing evidence stays missing. Changing mode does not resend a question.',
  };
  mode.addEventListener('change', () => { find('.mode-note').textContent = modeNotes[mode.value]; });
  let credential = null, wallet = null, expiresAt = 0, pending = false, generation = 0;
  let controller = null, expiryTimer = null, budgetTimer = null, dismissed = false, returnFocus = null;
  let invited = false, invitationAddress = null, invitationGeneration = 0, invitationController = null, accessMode = 'signed';
  let direct = new URLSearchParams(window.location.search).get('dbusker') === '1';
  let exchangeId = null, reviewPending = false;
  const entry = find('.entry'), entryAction = find('.entry button');
  function entryNotice(message, label = '', action) {
    if (!direct) return;
    find('.entry span').textContent = message;
    entryAction.hidden = !label;
    entryAction.textContent = label;
    entryAction.onclick = action || null;
  }
  function walletNotice() {
    const current = window._wallet;
    if (!current?.address) entryNotice('DBusker · Connect your invited Base wallet.', 'Connect', () => current.connect());
    else entryNotice('DBusker · Switch your wallet to Base to continue.');
  }
  try { dismissed = window.localStorage.getItem(DISMISSED) === '1'; }
  catch (error) { console.warn('[dbusker] greeting preference could not be read:', error.message); }

  function dismiss() {
    dismissed = true;
    find('.greeting').hidden = true;
    try { window.localStorage.setItem(DISMISSED, '1'); }
    catch (error) { console.warn('[dbusker] greeting preference could not be saved:', error.message); }
  }
  function controls() {
    const addressOnly = accessMode === 'address-only';
    find('.consent').hidden = addressOnly;
    find('.privacy-info').hidden = !addressOnly;
    find('.cabin-foot').hidden = addressOnly && !credential;
    signin.hidden = Boolean(credential) || addressOnly;
    signin.disabled = pending || (!addressOnly && !consent.checked);
    signout.hidden = !credential || addressOnly;
    question.disabled = pending || reviewPending || (addressOnly ? !invited : !credential || !consent.checked);
    send.disabled = question.disabled;
    mode.disabled = pending;
    find('.share-exchange').disabled = pending || reviewPending || !credential || !exchangeId;
    find('.shared-reviews').querySelectorAll('button').forEach(button => { button.disabled = pending || reviewPending; });
    root.querySelectorAll('[data-starter]').forEach(button => { button.disabled = pending; });
    transcript.setAttribute('aria-busy', String(pending));
    panel.classList.toggle('is-thinking', pending);
    panel.classList.toggle('is-connected', Boolean(credential));
    panel.classList.toggle('has-messages', transcript.children.length > 0);
  }
  function clear(message = accessMode === 'address-only' ? 'Chat cleared.' : 'Chat cleared. Sign in again when ready.') {
    generation++;
    controller?.abort();
    controller = null;
    window.clearTimeout(expiryTimer);
    credential = wallet = null;
    expiresAt = 0;
    pending = false;
    transcript.replaceChildren();
    question.value = '';
    find('.route-result').textContent = '';
    exchangeId = null; reviewPending = false;
    find('.review-share').hidden = true;
    find('.review-share').open = false;
    find('.review-preview').textContent = '';
    find('.review-status').textContent = '';
    find('.usage-note').textContent = '';
    find('.budget-label').textContent = 'DBusker budget unavailable';
    find('.budget-progress').removeAttribute('value');
    find('.shared-reviews').replaceChildren();
    status.textContent = message;
    controls();
  }
  async function request(route, payload, { method = 'POST', auth = credential, signal } = {}) {
    const response = await window.fetch(`${base}${route}`, {
      method, signal, credentials: 'omit', cache: 'no-store',
      headers: { 'Content-Type': 'application/json', ...(auth ? { Authorization: `Bearer ${auth}` } : {}) },
      ...(payload ? { body: JSON.stringify(payload) } : {}),
    });
    const data = await response.json();
    if (!response.ok) {
      if ((response.status === 401 || response.status === 403) && auth && auth === credential) clear(data.error || 'Please sign in again.');
      throw new Error(data.error || `DBusker request failed (${response.status}).`);
    }
    return data;
  }
  function showUsage(usage) {
    if (!usage || !['calls', 'inputTokens', 'outputTokens', 'usageMissing'].every(key =>
      Number.isSafeInteger(usage[key]) && usage[key] >= 0)) throw new Error('Usage totals were not returned correctly.');
    find('.usage-note').textContent = `Your credits: ${usage.calls} provider passes since ${usage.startedAt}. Tokens: ${usage.inputTokens} in / ${usage.outputTokens} out. ${usage.usageMissing} passes with missing usage. Failed/cancelled passes count; tokens are not a dollar bill.`;
  }
  async function refreshUsage(attempt) {
    if (!credential) return;
    try {
      const usage = await request('/usage', null, { method: 'GET' });
      if (attempt === generation) showUsage(usage);
    } catch (error) {
      if (attempt === generation) find('.usage-note').textContent = `Usage totals unavailable: ${error.message}`;
    }
  }
  async function refreshBudget(attempt) {
    try {
      const value = await request('/budget', null, { method: 'GET' });
      if (attempt !== generation) return;
      if (value.currency !== 'usd' || !Number.isFinite(value.spent) ||
          !Number.isFinite(value.monthlyBudget) || value.monthlyBudget <= 0 ||
          value.month !== new Date().toISOString().slice(0, 7) || !Number.isFinite(Date.parse(value.updatedAt))) {
        throw new Error('Invalid budget response.');
      }
      const remaining = Math.max(0, value.monthlyBudget - value.spent);
      const money = amount => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(amount);
      find('.budget-label').textContent = `${money(remaining)} left of ${money(value.monthlyBudget)} monthly target`;
      find('.budget-progress').value = Math.max(0, Math.min(100, 100 * remaining / value.monthlyBudget));
    } catch (error) {
      if (attempt === generation) {
        find('.budget-label').textContent = 'DBusker budget unavailable';
        find('.budget-progress').removeAttribute('value');
        console.warn('[dbusker] budget unavailable:', error.message);
      }
    }
  }
  async function refreshReviews(attempt) {
    const data = await request('/reviews', null, { method: 'GET' });
    if (attempt !== generation) return;
    if (!Array.isArray(data.reviews)) throw new Error('Shared-exchange list was not returned correctly.');
    const list = find('.shared-reviews');
    list.replaceChildren();
    for (const review of data.reviews) {
      const row = document.createElement('p'), button = document.createElement('button');
      row.textContent = `${review.kind === 'unknown' ? 'Unanswered question' : 'Shared exchange'} ${review.id.slice(0, 8)}; expires ${new Date(review.expiresAt).toLocaleDateString()}. `;
      button.type = 'button'; button.textContent = 'Delete shared exchange';
      button.addEventListener('click', async () => {
        if (pending || reviewPending || !credential) return;
        const current = generation;
        reviewPending = true; controls();
        try {
          await request(`/review/${review.id}`, null, { method: 'DELETE' });
          if (current !== generation) return;
          find('.review-status').textContent = 'Shared exchange deleted from the active review inbox.';
          await refreshReviews(current);
        } catch (error) {
          if (current === generation) find('.review-status').textContent = `Could not delete shared exchange: ${error.message}`;
        } finally {
          if (current === generation) { reviewPending = false; controls(); }
        }
      });
      row.append(button); list.append(row);
    }
    controls();
  }
  find('.share-exchange').addEventListener('click', async () => {
    if (pending || reviewPending || !credential || !exchangeId) return;
    const attempt = generation;
    reviewPending = true; controls();
    try {
      await request('/review', { exchangeId, consent: true });
      if (attempt !== generation) return;
      exchangeId = null;
      find('.review-status').textContent = 'Shared with the steward for review, not automatic training. You can delete it below.';
      find('.review-share').hidden = true;
      find('.review-preview').textContent = '';
      await refreshReviews(attempt);
    } catch (error) {
      if (attempt === generation) find('.review-status').textContent = `Sharing could not be completed: ${error.message}`;
    } finally {
      if (attempt === generation) { reviewPending = false; controls(); }
    }
  });
  function show({ startChat = true } = {}) {
    if (!invited || companionBlocked(document)) return;
    returnFocus = document.activeElement === host ? root.activeElement : document.activeElement;
    dismiss();
    panel.hidden = false;
    launcher.hidden = true;
    launcher.setAttribute('aria-expanded', 'true');
    find('.close').focus();
    if (startChat && accessMode === 'address-only' && !credential && !pending) void startSession();
    window.clearInterval(budgetTimer);
    budgetTimer = window.setInterval(() => { if (credential) void refreshBudget(generation); }, 60_000);
  }
  function hide() {
    panel.hidden = true;
    launcher.hidden = false;
    launcher.setAttribute('aria-expanded', 'false');
    window.clearInterval(budgetTimer);
    budgetTimer = null;
    setPathsOpen(false);
    if (returnFocus?.isConnected && returnFocus !== document.body) returnFocus.focus();
    else launcher.focus();
  }
  function append(role, text, sources = [], projectRecommendation = null) {
    const article = document.createElement('article');
    const label = document.createElement('strong');
    label.textContent = role;
    const content = document.createElement('p');
    content.textContent = text;
    article.append(label, content);
    for (const source of sources) {
      const live = ['live-music', 'live-opportunities'].includes(source.kind);
      const links = [{ url: source.url, label: source.kind === 'chain' || live ? source.file : `${source.file}:${source.line}` },
        ...(source.kind === 'chain' || live ? source.references || [] : [])];
      for (const item of links) {
        const url = new URL(item.url);
        const code = source.kind !== 'chain' && url.origin === 'https://github.com' &&
          url.pathname.startsWith('/TheJollyLaMa/DecentBusking/blob/');
        const chain = source.kind === 'chain' && url.origin === 'https://basescan.org' &&
          /^\/(?:tx\/0x[0-9a-f]{64}|address\/0x[0-9a-f]{40}|block\/\d+)$/i.test(url.pathname);
        const publicData = live && url.origin === 'https://decentbusking.onrender.com' &&
          ['/api/promotions', '/api/funds', '/api/pinners', '/api/radio/schedule', '/api/radio', '/api/nfts'].includes(url.pathname) &&
          (!url.search || url.pathname === '/api/nfts' && url.search === '?offset=0&limit=25');
        const liveBlock = source.kind === 'live-opportunities' && url.origin === 'https://basescan.org' && /^\/block\/\d+$/.test(url.pathname);
        if ((!code && !chain && !publicData && !liveBlock) || url.username || url.password || (url.search && !publicData) ||
            (url.hash && (!code || !/^#L\d+(?:-L\d+)?$/.test(url.hash)))) {
          throw new Error('DBusker returned an unexpected source URL.');
        }
        const link = document.createElement('a');
        link.href = url.href; link.target = '_blank'; link.rel = 'noopener noreferrer';
        link.textContent = item.label;
        article.append(link);
      }
    }
    if (projectRecommendation) {
      const { label, reason } = projectRecommendation;
      const card = document.createElement('aside');
      card.className = 'project-recommendation';
      const link = document.createElement('a');
      link.href = projectRecommendationUrl(projectRecommendation);
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.textContent = label;
      const why = document.createElement('p');
      why.textContent = reason;
      card.append(link, why);
      article.append(card);
    }
    transcript.append(article);
    article.className = role === 'DBusker' ? 'from-dbusker' : 'from-visitor';
    article.scrollIntoView({ block: 'nearest' });
  }
  launcher.addEventListener('click', () => show());
  document.addEventListener('dbusk:ask-dbusker', () => {
    syncVisibility();
    show();
  });
  find('.dismiss').addEventListener('click', dismiss);
  find('.close').addEventListener('click', hide);
  window.addEventListener('pagehide', () => {
    window.clearInterval(budgetTimer);
    budgetTimer = null;
  });
  root.querySelectorAll('[data-starter]').forEach(button => button.addEventListener('click', () => {
    if (pending || reviewPending) return;
    question.value = button.dataset.starter;
    setPathsOpen(false);
    void submitQuestion();
  }));
  root.addEventListener('keydown', event => {
    // Outside the shadow root the camera sees the host, not the focused chat control.
    event.stopPropagation();
    if (event.key !== 'Escape') return;
    if (!pathways.hidden) { portrait.focus(); setPathsOpen(false); }
    else if (!panel.hidden) hide();
  });
  consent.addEventListener('change', () => {
    if (!consent.checked) signout.click();
    controls();
  });
  async function startSession() {
    const addressOnly = accessMode === 'address-only';
    if ((!addressOnly && !consent.checked) || pending) return;
    const current = window._wallet;
    if (!current?.address || (!addressOnly && !current.signer)) {
      status.textContent = 'Connect your wallet using the site header first; chat will not open a wallet prompt automatically.';
      return;
    }
    if (current.chainId !== 8453) { status.textContent = 'Switch your wallet to Base, then sign in again.'; return; }
    const attempt = generation;
    const address = current.address;
    pending = true; controls();
    controller = new AbortController();
    status.textContent = addressOnly ? 'Checking your invitation.' : 'Checking your invitation. Signing proves wallet ownership; it does not authorize payment.';
    try {
      const { message } = await request('/challenge', { address, chainId: current.chainId }, { signal: controller.signal });
      if (attempt !== generation) return;
      const signature = addressOnly ? undefined : await current.signer.signMessage(message);
      if (attempt !== generation) return;
      const session = await request('/session', { message, signature }, { signal: controller.signal });
      if (attempt !== generation) {
        await request('/session', null, { method: 'DELETE', auth: session.token });
        return;
      }
      credential = session.token; wallet = session.wallet; expiresAt = session.expiresAt;
      void refreshBudget(attempt);
      if (session.usage) showUsage(session.usage);
      if (session.capabilities?.reviews) {
        try { await refreshReviews(attempt); }
        catch (error) {
          if (attempt === generation) find('.review-status').textContent = `Shared-exchange list unavailable: ${error.message}`;
        }
        if (attempt !== generation) return;
      }
      expiryTimer = window.setTimeout(() => signout.click(), Math.max(0, expiresAt - Date.now()));
      status.textContent = addressOnly ? 'Ready to chat.' : 'Signed in. Ask about getting started, the public code, or hosting your own community.';
    } catch (error) {
      if (attempt === generation) status.textContent = error.message;
    } finally {
      if (attempt === generation) { pending = false; controller = null; controls(); }
    }
  }
  signin.addEventListener('click', startSession);
  signout.addEventListener('click', () => {
    const old = credential;
    clear();
    const attempt = generation;
    if (old) request('/session', null, { method: 'DELETE', auth: old }).catch(error => {
      if (attempt === generation) status.textContent = `Local chat cleared; server sign-out could not be confirmed: ${error.message}`;
      console.warn('[dbusker] server sign-out failed:', error.message);
    });
  });
  async function submitQuestion() {
    if (pending || reviewPending || !question.value.trim()) return;
    if (!credential && accessMode === 'address-only') {
      await startSession();
      if (!credential) return;
    }
    if (!credential || (accessMode !== 'address-only' && !consent.checked)) {
      status.textContent = 'Question not sent. Review the data notice and sign in with an invited wallet, then ask when ready.';
      if (accessMode !== 'address-only') consent.focus();
      return;
    }
    if (Date.now() >= expiresAt) { signout.click(); return; }
    const message = question.value.trim(), attempt = generation;
    pending = true; controls();
    controller = new AbortController();
    status.textContent = 'Thinking...';
    find('.route-result').textContent = '';
    exchangeId = null;
    find('.review-share').hidden = true;
    find('.review-share').open = false;
    find('.review-preview').textContent = '';
    append('You', message);
    try {
      const answer = await request('/chat', { message, ...(accessMode === 'signed' ? { consent: true } : {}), mode: mode.value }, { signal: controller.signal });
      if (attempt !== generation) return;
      append('DBusker', answer.answer, answer.sources, answer.projectRecommendation);
      if (answer.captured) {
        exchangeId = null;
        find('.review-status').textContent = "DBusker didn't know this one, so the question was saved for steward review. You can delete it below.";
        try { await refreshReviews(attempt); }
        catch (error) { if (attempt === generation) find('.review-status').textContent = `Question saved; the list could not refresh: ${error.message}`; }
        if (attempt !== generation) return;
      } else if (answer.exchangeId) {
        exchangeId = answer.exchangeId;
        find('.review-preview').textContent = JSON.stringify({ question: message, answer: answer.answer,
          sources: answer.sources, routing: answer.routing, handoffDigest: answer.handoffDigest }, null, 2);
        find('.review-share').hidden = false;
      }
      if (answer.routing) {
        find('.route-result').textContent = answer.routing.attempts
          ? `Last answer: ${answer.routing.mode} / ${answer.routing.models.join(' → ')} / ${answer.routing.attempts} provider pass${answer.routing.attempts === 1 ? '' : 'es'}. ${answer.routing.attempts > 1 ? 'One deeper review used. ' : ''}Self-check: ${answer.routing.review.replaceAll('_', ' ')}; not independent fact verification.`
          : answer.abstained ? 'No provider call: approved evidence was not found.' : 'No provider call.';
      }
      question.value = '';
      status.textContent = answer.abstained ? "DBusker doesn't know all of this yet."
        : answer.sources?.length ? 'Answer ready. Follow the links to check for yourself.' : '';
    } catch (error) {
      if (attempt === generation) status.textContent = `${mode.options[mode.selectedIndex].text} did not return an answer: ${error.message}`;
    } finally {
      if (attempt === generation) { pending = false; controller = null; controls(); question.focus(); }
      if (attempt === generation && accessMode === 'signed') await refreshUsage(attempt);
      if (attempt === generation && credential) void refreshBudget(attempt);
    }
  }
  question.addEventListener('keydown', event => {
    if (event.key !== 'Enter' || event.defaultPrevented || event.isComposing || event.keyCode === 229 ||
        event.shiftKey || event.ctrlKey || event.altKey || event.metaKey) return;
    event.preventDefault();
    if (!event.repeat && !send.disabled && question.value.trim()) question.form.requestSubmit(send);
  });
  find('form').addEventListener('submit', event => { event.preventDefault(); void submitQuestion(); });
  const walletChanged = () => {
    if ((wallet && window._wallet?.address?.toLowerCase() !== wallet) || pending ||
        (credential && window._wallet?.chainId !== 8453)) signout.click();
    void checkInvitation();
  };
  document.addEventListener('wallet-connected', walletChanged);
  document.addEventListener('wallet-disconnected', () => {
    signout.click();
    invitationGeneration++;
    invitationController?.abort();
    invited = false;
    invitationAddress = null;
    walletNotice();
    syncVisibility();
  });
  function syncVisibility() {
    const hidden = (!invited && !direct) || companionBlocked(document);
    const blocked = hidden || !invited;
    if (host.hidden !== hidden) host.hidden = hidden;
    const ask = document.getElementById('tutorial-ask-dbusker');
    if (ask) ask.toggleAttribute('hidden', !invited);
    entry.hidden = !direct || invited;
    if (blocked && !panel.hidden) {
      setPathsOpen(false);
      window.clearInterval(budgetTimer);
      budgetTimer = null;
      panel.hidden = true;
      launcher.setAttribute('aria-expanded', 'false');
    }
    launcher.hidden = !invited || !panel.hidden;
    find('.greeting').hidden = blocked || dismissed || !panel.hidden || document.getElementById('radio-ad-links')?.hidden === false;
    if (direct && !blocked) {
      direct = false;
      show({ startChat: false });
    }
  }
  async function checkInvitation() {
    const attempt = ++invitationGeneration;
    invitationController?.abort();
    const current = window._wallet;
    if (!current?.address || current.chainId !== 8453) {
      invited = false;
      invitationAddress = null;
      walletNotice();
      syncVisibility();
      return;
    }
    const address = current.address;
    if (invitationAddress !== address) invited = false;
    entryNotice('DBusker · Checking your invitation…');
    syncVisibility();
    const check = new AbortController();
    invitationController = check;
    const timeout = window.setTimeout(() => check.abort(), 10000);
    try {
      const result = await request('/invitation', { address, chainId: current.chainId },
        { auth: null, signal: check.signal });
      if (attempt !== invitationGeneration || window._wallet?.address !== address ||
          window._wallet?.chainId !== 8453) return;
      if (typeof result.invited !== 'boolean') throw new Error('Invalid DBusker invitation response.');
      if (result.accessMode && !['signed', 'address-only'].includes(result.accessMode)) throw new Error('Invalid DBusker access mode.');
      accessMode = result.accessMode || 'signed';
      invited = result.invited;
      invitationAddress = address;
      if (!invited) entryNotice('DBusker · This wallet is not invited.', 'Choose wallet', () => current.choose());
      if (invited && !credential && accessMode === 'address-only') status.textContent = 'Ready to chat.';
      if (!invited && credential) signout.click();
    } catch (error) {
      if (attempt !== invitationGeneration) return;
      invited = false;
      entryNotice('DBusker · Could not check your invitation.', 'Retry', checkInvitation);
      console.warn('[dbusker] invitation check failed:', error.message);
      if (credential) signout.click();
    } finally {
      window.clearTimeout(timeout);
      if (attempt === invitationGeneration) { invitationController = null; syncVisibility(); controls(); }
    }
  }
  // Hide the companion when existing dialogs or the tour need the screen.
  const observer = new window.MutationObserver(records => {
    if (records.every(record => record.attributeName === 'style' &&
        !record.target.matches('dialog, [aria-modal="true"]') &&
        !record.target.querySelector('dialog, [aria-modal="true"]'))) return;
    syncVisibility();
  });
  observer.observe(document.body, { attributes: true, childList: true, subtree: true,
    attributeFilter: ['hidden', 'class', 'style', 'open', 'disabled', 'aria-pressed', 'aria-modal', 'aria-hidden'] });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) void checkInvitation();
  });
  window.addEventListener('pageshow', event => { if (event.persisted) void checkInvitation(); });
  void checkInvitation();
  controls();
}
