import { isAdminWallet } from './admin-access.mjs';

const GATEWAY = 'https://gateway.pinata.cloud/ipfs/';
const SESSION_KEY = 'decent-ad-studio-session';
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const words = text => (String(text || '').match(/\S+/g) || []).length;
const service = () => (window.DecentConfig?.ipfsUploadServiceUrl || '').replace(/\/$/, '');
const STEPS = [
  ['brief', '✍️', 'Brief'], ['script', '📜', 'Script'], ['voice', '🎙️', 'Voice'],
  ['visuals', '🎨', 'Visuals'], ['assemble', '🎞️', 'Assemble'], ['mint', '🪙', 'Mint queue'],
];

export function adStudioMessage({ address, origin, issuedAt }) {
  return ['DecentBusking DVert ad studio', `Wallet: ${address.toLowerCase()}`,
    `Origin: ${origin}`, `Issued At: ${issuedAt}`].join('\n');
}

async function studioCommand(command) {
  const wallet = window._wallet;
  if (!wallet?.signer || !wallet.address) throw new Error('Connect the admin wallet first');
  if (!service()) throw new Error('The Render worker URL is not configured');
  const key = `${SESSION_KEY}:${wallet.address.toLowerCase()}`;
  const post = body => fetch(`${service()}/api/ad-studio`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ...command, ...body }), signal: AbortSignal.timeout(120_000) });
  let response = sessionStorage.getItem(key) ? await post({ session: sessionStorage.getItem(key) }) : null;
  if (!response || response.status === 401) {
    sessionStorage.removeItem(key);
    const issuedAt = new Date().toISOString();
    const signature = await wallet.signer.signMessage(adStudioMessage({ address: wallet.address, origin: location.origin, issuedAt }));
    response = await post({ address: wallet.address, issuedAt, signature });
  }
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || `Studio request failed (${response.status})`);
  if (result.session) sessionStorage.setItem(key, result.session);
  return result;
}

function studioDialog() {
  const dialog = document.createElement('dialog');
  dialog.id = 'ad-studio';
  dialog.className = 'ad-studio';
  dialog.setAttribute('aria-labelledby', 'ad-studio-title');
  dialog.innerHTML = `<div class="ads-head">
      <h2 id="ad-studio-title">🎬 DVert Ad Studio</h2>
      <select data-draft aria-label="Ad draft"></select>
      <button type="button" class="ads-btn ads-ghost" data-new>＋ New ad</button>
      <button type="button" class="ads-close" data-close aria-label="Close studio">✕</button>
    </div>
    <ol class="ads-road" aria-label="Steps">${STEPS.map(([id, icon, label], i) =>
      `<li data-road="${id}"><span>${icon}</span><small>${i + 1} · ${label}</small></li>`).join('')}</ol>
    <div class="ads-body" data-body hidden>
      <section class="ads-card" data-step="brief">
        <h3>✍️ Brief <span class="ads-i" title="What the ad is about, who made it and what plays underneath. DBusker writes the script from this.">ⓘ</span></h3>
        <label>Title<input data-field="title" maxlength="60"></label>
        <div class="ads-people" data-people></div>
        <div class="ads-music" data-music></div>
        <label><span>What are we advertising? <span class="ads-i" title="Plain facts and the invite. DBusker only uses what you write here.">ⓘ</span></span>
          <textarea data-field="brief" rows="5" maxlength="1500"></textarea></label>
        <fieldset class="ads-seeds"><legend>Seed ads <span class="ads-i" title="Pick which old ads lend their look (🖼) or sound (🔊) to the new one.">ⓘ</span></legend>
          <div data-seeds></div></fieldset>
        <button type="button" class="ads-btn ads-ghost" data-act="save">💾 Save brief</button>
      </section>
      <section class="ads-card" data-step="script">
        <h3>📜 Script <span class="ads-i" title="About 30 seconds when read calmly. Edit freely; saving a new script clears the old narration.">ⓘ</span></h3>
        <textarea data-field="script" rows="6" maxlength="900" placeholder="Edit this starting draft, or ask DBusker for a fresh version"></textarea>
        <p class="ads-meta" data-words></p>
        <label>Change for the next draft <input data-field="scriptNote" maxlength="300" placeholder="e.g. warmer, mention the Phone Booth"></label>
        <div class="ads-row"><button type="button" class="ads-btn" data-act="script">✨ Draft with DBusker</button>
          <button type="button" class="ads-btn ads-ghost" data-act="save">💾 Keep my edits</button></div>
      </section>
      <section class="ads-card" data-step="voice">
        <h3>🎙️ Voice <span class="ads-i" title="ElevenLabs reads the script in your own cloned voice. Uses your monthly ElevenLabs characters, no Runway credits.">ⓘ</span></h3>
        <div class="ads-row"><select data-voice aria-label="Cloned voice"><option value="">Load your voices…</option></select>
          <button type="button" class="ads-btn" data-act="voice">🎙️ Narrate</button></div>
        <audio data-narration controls hidden></audio>
        <p class="ads-meta" data-voice-meta></p>
      </section>
      <section class="ads-card ads-next" data-step="later">
        <h3>🎨 Visuals · 🎞️ Assemble · 🪙 Mint queue</h3>
        <p>Next, together: Runway scenes from the seeds, cut to the narration over the song, then into the mint queue like any DVert.</p>
      </section>
      <p class="ads-costs" data-costs></p>
    </div>
    <p class="ads-status" data-status role="status" aria-live="polite"></p>`;
  document.body.append(dialog);
  return dialog;
}

export function mountAdStudio(button) {
  if (!button) return;
  let dialog = null;
  let inbox = null;
  let current = null;
  let voicesLoaded = false;
  const $ = selector => dialog.querySelector(selector);
  const say = text => { $('[data-status]').textContent = text; };
  const busy = on => dialog.querySelectorAll('button, select').forEach(el => { if (!el.matches('[data-close]')) el.disabled = on; });

  const fill = () => {
    $('[data-draft]').innerHTML = (inbox?.drafts || []).map(d => `<option value="${d.id}">${esc(d.title)}</option>`).join('');
    if (current) $('[data-draft]').value = current.id;
    $('[data-body]').hidden = !current;
    if (!current) return;
    for (const field of ['title', 'brief', 'script', 'scriptNote']) $(`[data-field="${field}"]`).value = current[field] || '';
    $('[data-people]').innerHTML = (current.collaborators || []).map(p =>
      `<span class="ads-chip">${p.role === 'music' ? '🎸' : '🎙️'} ${esc(p.name)}</span>`).join('');
    const m = current.music;
    $('[data-music]').innerHTML = m ? `<span>🎵 Music bed: <b>${esc(m.name)}</b> · ${esc(m.artist)}</span>
      <audio controls preload="none" src="${GATEWAY}${esc(m.cid)}"></audio>` : '';
    const names = Object.fromEntries((inbox.seeds || []).map(s => [s.cid, s.name]));
    $('[data-seeds]').innerHTML = (current.seeds || []).map(s => `<div class="ads-seed" data-cid="${s.cid}">
      <video src="${GATEWAY}${s.cid}#t=2" preload="metadata" muted playsinline controls></video>
      <span>${esc(names[s.cid] || s.cid.slice(0, 10))}</span>
      <label><input type="checkbox" data-use="images"${s.images ? ' checked' : ''}> 🖼 look</label>
      <label><input type="checkbox" data-use="audio"${s.audio ? ' checked' : ''}> 🔊 sound</label></div>`).join('');
    const count = words(current.script);
    $('[data-words]').textContent = current.script ? `${count} / ${inbox.scriptMaxWords} words · about ${Math.round(count / 2.5)} s` : '';
    const audio = $('[data-narration]');
    audio.hidden = !current.voice;
    if (current.voice) {
      const src = `${service()}${current.voice.url}`;
      if (audio.getAttribute('src') !== src) audio.src = src;
      $('[data-voice-meta]').textContent = `Read by ${current.voice.name} · ${current.voice.characters} characters · ${current.voice.quotaLeft} left this month`;
    } else $('[data-voice-meta]').textContent = current.script ? 'Ready to narrate.' : 'Write the script first.';
    const caps = inbox.capabilities || {};
    $('[data-act="script"]').disabled = !caps.script;
    $('[data-act="voice"]').disabled = !caps.voice || !current.script;
    if (!caps.voice) $('[data-voice-meta]').textContent = 'ElevenLabs is not connected on the worker yet.';
    const done = { brief: !!current.brief, script: !!current.script, voice: !!current.voice };
    dialog.querySelectorAll('[data-road]').forEach(li => li.classList.toggle('done', !!done[li.dataset.road]));
    const s = current.spend || {};
    $('[data-costs]').textContent = `🧾 This ad so far: words ${s.scriptTokens ? '< $0.01' : '$0'} · voice ${s.voiceCharacters || 0} ElevenLabs characters · Runway ${s.runwayCredits || 0} credits`;
  };

  const brief = () => ({ title: $('[data-field="title"]').value, brief: $('[data-field="brief"]').value,
    script: $('[data-field="script"]').value, scriptNote: $('[data-field="scriptNote"]').value,
    seeds: [...dialog.querySelectorAll('.ads-seed')].map(el => ({ cid: el.dataset.cid,
      images: el.querySelector('[data-use="images"]').checked, audio: el.querySelector('[data-use="audio"]').checked })) });

  const run = async (command, message) => {
    busy(true);
    say(message);
    try {
      const result = await studioCommand(command);
      inbox = result.inbox;
      if (result.draft) current = result.draft;
      else if (current) current = inbox.drafts.find(d => d.id === current.id) || null;
      if (!current) current = inbox.drafts[0] || null;
      say('');
      return result;
    } catch (error) {
      say(error.message);
    } finally {
      busy(false);
      fill();
    }
  };

  const loadVoices = async () => {
    if (voicesLoaded || !inbox?.capabilities?.voice) return;
    const result = await run({ action: 'voices' }, 'Finding your cloned voices…');
    if (!result?.voices) return;
    voicesLoaded = true;
    $('[data-voice]').innerHTML = result.voices.length ? result.voices.map(v =>
      `<option value="${esc(v.voiceId)}">${esc(v.name)}</option>`).join('') : '<option value="">No cloned voice found</option>';
    if (current?.voice) $('[data-voice]').value = current.voice.voiceId;
  };

  const open = async () => {
    dialog ||= wire(studioDialog());
    dialog.showModal();
    if (!inbox) {
      await run({ action: 'inbox' }, 'Opening the studio…');
      if (inbox && !inbox.drafts.length) await run({ action: 'new' }, 'Setting up your first ad…');
    }
  };

  function wire(el) {
    dialog = el;
    $('[data-close]').addEventListener('click', () => dialog.close());
    $('[data-new]').addEventListener('click', () => void run({ action: 'new' }, 'Starting a new ad…'));
    $('[data-draft]').addEventListener('change', event => {
      current = inbox.drafts.find(d => d.id === event.target.value) || current;
      fill();
    });
    $('[data-voice]').addEventListener('focus', () => void loadVoices());
    $('[data-voice]').addEventListener('pointerdown', () => void loadVoices());
    dialog.querySelectorAll('[data-act]').forEach(b => b.addEventListener('click', () => {
      const action = b.dataset.act;
      if (action === 'voice') {
        const voiceId = $('[data-voice]').value;
        if (!voiceId) { void loadVoices(); say('Choose your cloned voice first.'); return; }
        void run({ action: 'voice', id: current.id, voiceId }, 'Recording the narration…');
      } else void run({ action, id: current.id, draft: brief() }, action === 'script' ? 'DBusker is writing…' : 'Saving…');
    }));
    return dialog;
  }

  const sync = () => { button.hidden = !isAdminWallet(); if (button.hidden) { inbox = null; current = null; voicesLoaded = false; dialog?.close(); } };
  for (const name of ['wallet-connected', 'wallet-disconnected']) document.addEventListener(name, sync);
  button.addEventListener('click', () => void open());
  sync();
}

function initialize() {
  mountAdStudio(document.getElementById('devert-studio'));
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initialize, { once: true });
else initialize();
