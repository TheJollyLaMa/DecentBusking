import { isAdminWallet } from './admin-access.mjs';
import { normalizeAdCredits, rollingAdCreditText, MAX_AD_COLLABORATORS } from './ad-credits.mjs';
import { createBrowserIpfsUploader } from './ipfs-upload.js?v=20261015-mime-sniff';
import { submitMediaForApproval } from './mint-submission.js?v=20261017-mercury-release';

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
    body: JSON.stringify({ ...command, ...body }),
    signal: AbortSignal.timeout(['render', 'scene'].includes(command.action) ? 15 * 60_000 : 120_000) });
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
        <div class="ads-row"><h4>🤝 Collaborators</h4>
          <button type="button" class="ads-btn ads-ghost" data-add-person>＋ Person</button>
          <span class="ads-i" title="Name, wallet or ENS, contribution and source file are kept in the minted ad's metadata. Credits are attribution, not a payment split; ENS names are recorded, not verified.">ⓘ</span></div>
        <div class="ads-people" data-people></div>
        <label class="ads-check"><input type="checkbox" data-rolling> Scrolling credits along the bottom</label>
        <div class="ads-credit-preview" data-credit-preview aria-label="Credit strip preview" hidden><span></span></div>
        <p class="ads-meta">Credit-strip preview only; burning it into the final video is part of the upcoming renderer.</p>
        <div class="ads-music" data-music></div>
        <div class="ads-cues">
          <label>Music / ambience title<input data-music-field="name" maxlength="120"></label>
          <label>Music artist<input data-music-field="artist" maxlength="80"></label>
          <label>Music source CID<input data-music-field="cid" maxlength="170" placeholder="ipfs://CID"></label>
          <label>Or upload a source track<input type="file" data-music-file accept="audio/*,video/*"></label>
        </div>
        <label><span>What are we advertising? <span class="ads-i" title="Plain facts and the invite. DBusker only uses what you write here.">ⓘ</span></span>
          <textarea data-field="brief" rows="5" maxlength="1500"></textarea></label>
        <fieldset class="ads-seeds"><legend>Seed ads <span class="ads-i" title="Pick which old ads lend their look (🖼) or sound (🔊) to the new one.">ⓘ</span></legend>
          <div data-seeds></div></fieldset>
        <button type="button" class="ads-btn ads-ghost" data-act="save">💾 Save brief</button>
        <button type="button" class="ads-btn ads-ghost" data-act="starter">🌿 Load the Canopy example</button>
      </section>
      <section class="ads-card" data-step="script">
        <h3>📜 Script <span class="ads-i" title="The narration window leaves room for opening ambience and the musical finale. Edit freely; saving a new script clears old narration.">ⓘ</span></h3>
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
      <section class="ads-card" data-step="production">
        <h3>🌿 Sound &amp; scene cues <span class="ads-i" title="The renderer follows these cues: it loops the bird section under the narration and brings the finale in louder at the end. Blank loop/finale cues use the track's opening and its natural flow.">ⓘ</span></h3>
        <div class="ads-cues">
          <label>Ad length<select data-cue="durationSeconds"><option value="30">30 seconds</option><option value="45">45 seconds</option><option value="60">60 seconds</option></select></label>
          <label>Opening birds (seconds)<input data-cue="introSeconds" type="number" min="0" step=".1"></label>
          <label>Musical finale (seconds)<input data-cue="outroSeconds" type="number" min="0" step=".1"></label>
          <label>Bird loop: source start<input data-cue="birdStart" type="number" min="0" step=".1"></label>
          <label>Bird loop: source end<input data-cue="birdEnd" type="number" min="0" step=".1" placeholder="Choose after listening"></label>
          <label>Wonderful finale: source start<input data-cue="finaleStart" type="number" min="0" step=".1" placeholder="Choose after listening"></label>
          <label>Jolly's delivery<select data-cue="narrationStyle"><option value="documentary">Observant wildlife documentary</option><option value="calm">Calm invitation</option></select></label>
        </div>
        <p class="ads-meta" data-cue-summary></p>
        <label>Visual reference art CID<input data-cue="visualSeedUri" maxlength="170" placeholder="ipfs://CID"></label>
        <img data-visual-reference class="ads-reference" alt="Reference artwork for the rainforest scenes" hidden>
        <label>Rainforest / visual direction<textarea data-cue="visualDirection" rows="4" maxlength="1500"></textarea></label>
        <p class="ads-meta">Use Canopy art for the rainforest. Use real screen recordings for connect-wallet, profile and project steps; AI should not invent the interface.</p>
        <button type="button" class="ads-btn ads-ghost" data-act="save">💾 Save production cues</button>
      </section>
      <section class="ads-card" data-step="visuals">
        <h3>🎨 Rainforest scenes <span class="ads-i" title="Scenes play in order with slow drifts and crossfades. Mix Canopy art, real screen recordings of signing up, and Runway stills painted from the reference art.">ⓘ</span></h3>
        <div class="ads-scenes" data-scenes></div>
        <div class="ads-row">
          <input data-scene-uri maxlength="170" placeholder="ipfs://CID of art or a screen recording" aria-label="Scene CID">
          <select data-scene-kind aria-label="Scene type"><option value="image">🖼 image</option><option value="video">🎥 video</option></select>
          <button type="button" class="ads-btn ads-ghost" data-scene-add>＋ Add</button>
          <label class="ads-btn ads-ghost">📎 Upload<input type="file" data-scene-file accept="image/*,video/*" hidden></label>
        </div>
        <div class="ads-row">
          <input data-scene-note maxlength="300" aria-label="What this Runway scene should show">
          <button type="button" class="ads-btn" data-scene-paint>🌿 Paint with Runway</button>
        </div>
        <p class="ads-meta" data-scene-meta></p>
      </section>
      <section class="ads-card" data-step="assemble">
        <h3>🎞️ Assemble <span class="ads-i" title="Mixes the bird loop under your narration, swells the finale, plays the scenes and burns in the rolling credits. Runs on the worker; no AI credits.">ⓘ</span></h3>
        <button type="button" class="ads-btn" data-render>🎞️ Render the cut</button>
        <video data-cut controls playsinline preload="metadata" hidden></video>
        <p class="ads-meta" data-cut-meta></p>
      </section>
      <section class="ads-card" data-step="mint">
        <h3>🪙 Mint queue</h3>
        <button type="button" class="ads-btn" data-submit-render>📨 Submit this cut for approval</button>
        <details><summary>Use a finished MP4 from elsewhere</summary>
          <input type="file" data-final accept="video/mp4" aria-label="Finished advert MP4">
          <button type="button" class="ads-btn ads-ghost" data-submit>📨 Submit that MP4</button></details>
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
  const busy = on => {
    dialog.querySelectorAll('button, select, input, textarea').forEach(el => { if (!el.matches('[data-close]')) el.disabled = on; });
    if (!on && inbox) {
      $('[data-act="script"]').disabled = !inbox.capabilities?.script;
      $('[data-act="voice"]').disabled = !inbox.capabilities?.voice || !$('[data-field="script"]').value.trim();
      $('[data-scene-paint]').disabled = !inbox.capabilities?.visuals;
      if (current) {
        $('[data-render]').disabled = !current.voice;
        $('[data-submit-render]').disabled = !current.render || current.render.stale;
      }
    }
  };
  const personRow = person => `<div class="ads-person">
    <input data-person="name" maxlength="80" placeholder="Name" aria-label="Collaborator name" value="${esc(person.name)}">
    <input data-person="identity" maxlength="255" placeholder="Wallet or ENS (optional)" aria-label="Collaborator wallet or ENS" value="${esc(person.wallet || person.ens)}">
    <input data-person="role" maxlength="60" placeholder="Voice, music, visuals, editing…" aria-label="Contribution" value="${esc(person.role)}">
    <input data-person="fileUri" maxlength="170" placeholder="ipfs://CID (optional)" aria-label="Contributed file CID" value="${esc(person.fileUri)}">
    <label>📎 Source file<input type="file" data-person-file accept="audio/*,video/*,image/*"></label>
    <button type="button" class="ads-btn ads-ghost" data-remove-person aria-label="Remove collaborator">✕</button>
  </div>`;
  const readPeople = () => [...dialog.querySelectorAll('.ads-person')].map(row => {
    const get = field => row.querySelector(`[data-person="${field}"]`).value.trim();
    const identity = get('identity');
    const uri = get('fileUri');
    return { name: get('name'), role: get('role'), wallet: /^0x/i.test(identity) ? identity : '',
      ens: /^0x/i.test(identity) ? '' : identity, fileUri: uri && !uri.startsWith('ipfs://') ? `ipfs://${uri}` : uri };
  });
  const updateCredits = () => {
    const preview = $('[data-credit-preview]');
    preview.hidden = !$('[data-rolling]').checked;
    preview.querySelector('span').textContent = rollingAdCreditText({ collaborators: readPeople().filter(p => p.name && p.role) });
  };

  const fill = () => {
    $('[data-draft]').innerHTML = (inbox?.drafts || []).map(d => `<option value="${d.id}">${esc(d.title)}</option>`).join('');
    if (current) $('[data-draft]').value = current.id;
    $('[data-body]').hidden = !current;
    if (!current) return;
    for (const field of ['title', 'brief', 'script', 'scriptNote']) $(`[data-field="${field}"]`).value = current[field] || '';
    $('[data-people]').innerHTML = (current.collaborators || []).map(personRow).join('');
    $('[data-rolling]').checked = current.rollingCredits === true;
    updateCredits();
    const production = current.production || { durationSeconds: 30, introSeconds: 0, outroSeconds: 0,
      birdStart: 0, birdEnd: null, finaleStart: null, narrationStyle: 'calm', visualDirection: '', visualSeedUri: '' };
    for (const [field, value] of Object.entries(production)) $(`[data-cue="${field}"]`).value = value ?? '';
    const reference = $('[data-visual-reference]');
    reference.hidden = !production.visualSeedUri;
    if (production.visualSeedUri) reference.src = `${GATEWAY}${production.visualSeedUri.replace(/^ipfs:\/\//, '')}`;
    const narrationSeconds = production.durationSeconds - production.introSeconds - production.outroSeconds;
    $('[data-cue-summary]').textContent = `${production.introSeconds}s birds → ${narrationSeconds}s narration over the bird loop → ${production.outroSeconds}s ${current.music?.name || 'music'} finale.` +
      (production.birdEnd == null || production.finaleStart == null ? ' Blank cues use the track opening and its natural flow; listen and set them for the final cut.' : '');
    const m = current.music;
    for (const field of ['name', 'artist', 'cid']) $(`[data-music-field="${field}"]`).value = m?.[field] || '';
    $('[data-music]').innerHTML = m ? `<span>🎵 Music bed: <b>${esc(m.name)}</b> · ${esc(m.artist)}</span>
      <audio controls preload="none" src="${GATEWAY}${esc(m.cid)}"></audio>` : '';
    const names = Object.fromEntries((inbox.seeds || []).map(s => [s.cid, s.name]));
    $('[data-seeds]').innerHTML = (current.seeds || []).map(s => `<div class="ads-seed" data-cid="${s.cid}">
      <video src="${GATEWAY}${s.cid}#t=2" preload="metadata" muted playsinline controls></video>
      <span>${esc(names[s.cid] || s.cid.slice(0, 10))}</span>
      <label><input type="checkbox" data-use="images"${s.images ? ' checked' : ''}> 🖼 look</label>
      <label><input type="checkbox" data-use="audio"${s.audio ? ' checked' : ''}> 🔊 sound</label></div>`).join('');
    const count = words(current.script);
    $('[data-words]').textContent = current.script ? `${count} / ${Math.floor(narrationSeconds * 2.4)} suggested words · roughly ${Math.round(count / 2.4)} s; measure the recorded voice before assembly` : '';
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
    const scenes = current.scenes || [];
    $('[data-scenes]').innerHTML = scenes.map((scene, i) => {
      const src = scene.url ? `${service()}${scene.url}` : `${GATEWAY}${esc(scene.uri.replace(/^ipfs:\/\//, ''))}`;
      return `<figure class="ads-scene" data-index="${i}">${scene.kind === 'video'
        ? `<video src="${src}#t=1" preload="metadata" muted playsinline></video>` : `<img src="${src}" alt="" loading="lazy">`}
        <figcaption>${i + 1}. ${esc(scene.label || (scene.kind === 'video' ? 'Recording' : 'Art'))}</figcaption>
        <button type="button" class="ads-btn ads-ghost" data-scene-up aria-label="Move scene earlier"${i ? '' : ' disabled'}>↑</button>
        <button type="button" class="ads-btn ads-ghost" data-scene-remove aria-label="Remove scene">✕</button></figure>`;
    }).join('') || '<p class="ads-meta">No scenes yet; the reference art is used on its own.</p>';
    const beats = inbox.sceneBeats || [];
    $('[data-scene-note]').placeholder = beats[scenes.filter(s => s.file).length % (beats.length || 1)] || 'What this scene shows';
    $('[data-scene-paint]').disabled = !caps.visuals;
    $('[data-scene-meta]').textContent = caps.visuals
      ? `Runway: about ${inbox.runway?.creditsPerScene || 8} credits (~$${((inbox.runway?.creditsPerScene || 8) / 100).toFixed(2)}) per still; it stops at the ${inbox.runway?.reserve ?? 150}-credit reserve. Use real recordings for wallet and profile steps.`
      : 'Runway is not connected on the worker; add art and recordings by CID or upload.';
    const cut = current.render;
    const video = $('[data-cut]');
    video.hidden = !cut;
    if (cut && video.getAttribute('src') !== `${service()}${cut.url}`) video.src = `${service()}${cut.url}`;
    $('[data-render]').disabled = !current.voice;
    $('[data-render]').textContent = cut ? '🎞️ Render again' : `🎞️ Render the ${production.durationSeconds}-second cut`;
    $('[data-cut-meta]').textContent = !current.voice ? 'Narrate the script first.' : !cut ? 'Takes a minute or two on the worker.'
      : `${cut.seconds}s · voice ${cut.voiceSeconds}s · ${cut.scenes} scene${cut.scenes === 1 ? '' : 's'} · credits ${cut.credits ? 'rolling' : 'off'} · ${(cut.bytes / 1048576).toFixed(1)} MB` +
        (cut.stale ? ' · ⚠️ edited since this render; render again to include the changes' : '');
    $('[data-submit-render]').disabled = !cut || cut.stale;
    const done = { brief: !!current.brief, script: !!current.script, voice: !!current.voice, visuals: scenes.length > 0,
      assemble: !!cut && !cut.stale };
    dialog.querySelectorAll('[data-road]').forEach(li => li.classList.toggle('done', !!done[li.dataset.road]));
    const s = current.spend || {};
    $('[data-costs]').textContent = `🧾 This ad so far: words ${s.scriptTokens ? '< $0.01' : '$0'} · voice ${s.voiceCharacters || 0} ElevenLabs characters · Runway ${s.runwayCredits || 0} credits`;
  };

  const uploader = () => createBrowserIpfsUploader({ provider: window.DecentConfig?.ipfsUploadProvider || 'pinata',
    serviceUrl: service(), signer: window._wallet?.signer, address: window._wallet?.address, origin: location.origin });
  const brief = async () => {
    const credits = normalizeAdCredits({ collaborators: readPeople(), rolling: $('[data-rolling]').checked });
    const rows = [...dialog.querySelectorAll('.ads-person')];
    for (const [index, row] of rows.entries()) {
      const file = row.querySelector('[data-person-file]').files[0];
      if (!file) continue;
      if (file.size > 250 * 1024 * 1024) throw new Error('Each contributed file must be no larger than 250 MB');
      say(`Pinning ${file.name} for ${credits.collaborators[index].name}…`);
      credits.collaborators[index].fileUri = await uploader()(file);
      row.querySelector('[data-person="fileUri"]').value = credits.collaborators[index].fileUri;
      row.querySelector('[data-person-file]').value = '';
    }
    const cue = field => $(`[data-cue="${field}"]`).value;
    const optionalTime = field => cue(field) === '' ? null : Number(cue(field));
    let musicCid = $('[data-music-field="cid"]').value.trim();
    const musicFile = $('[data-music-file]').files[0];
    if (musicFile) {
      if (musicFile.size > 250 * 1024 * 1024) throw new Error('The source track must be no larger than 250 MB');
      say(`Pinning source track ${musicFile.name}…`);
      musicCid = await uploader()(musicFile);
      $('[data-music-field="cid"]').value = musicCid;
      $('[data-music-file]').value = '';
    }
    return { title: $('[data-field="title"]').value, brief: $('[data-field="brief"]').value,
      script: $('[data-field="script"]').value, scriptNote: $('[data-field="scriptNote"]').value,
      collaborators: credits.collaborators, rollingCredits: credits.rolling,
      music: { name: $('[data-music-field="name"]').value, artist: $('[data-music-field="artist"]').value, cid: musicCid },
      production: { durationSeconds: Number(cue('durationSeconds')), introSeconds: Number(cue('introSeconds')),
        outroSeconds: Number(cue('outroSeconds')), birdStart: Number(cue('birdStart')), birdEnd: optionalTime('birdEnd'),
        finaleStart: optionalTime('finaleStart'), narrationStyle: cue('narrationStyle'), visualDirection: cue('visualDirection'),
        visualSeedUri: cue('visualSeedUri') },
      scenes: (current.scenes || []).map(({ uri, file, kind, label }) => ({ uri, file, kind, label })),
      seeds: [...dialog.querySelectorAll('.ads-seed')].map(el => ({ cid: el.dataset.cid,
        images: el.querySelector('[data-use="images"]').checked, audio: el.querySelector('[data-use="audio"]').checked })) };
  };

  const run = async (command, message) => {
    busy(true);
    say(message);
    let succeeded = false;
    try {
      if (command.collect) {
        delete command.collect;
        command.draft = await brief();
      }
      const result = await studioCommand(command);
      if (command.action === 'voices') { say(''); return result; }
      inbox = result.inbox;
      if (result.draft) current = result.draft;
      else if (current) current = inbox.drafts.find(d => d.id === current.id) || null;
      if (!current) current = inbox.drafts[0] || null;
      say('');
      succeeded = true;
      return result;
    } catch (error) {
      say(error.message);
    } finally {
      busy(false);
      if (succeeded) fill();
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
    $('[data-add-person]').addEventListener('click', () => {
      if (dialog.querySelectorAll('.ads-person').length >= MAX_AD_COLLABORATORS) { say('Up to 20 collaborators per ad.'); return; }
      $('[data-people]').insertAdjacentHTML('beforeend', personRow({ name: '', role: '', wallet: '', ens: '', fileUri: '' }));
    });
    $('[data-people]').addEventListener('click', event => {
      const remove = event.target.closest('[data-remove-person]');
      if (remove) { remove.closest('.ads-person').remove(); updateCredits(); }
    });
    $('[data-people]').addEventListener('input', updateCredits);
    $('[data-rolling]').addEventListener('change', updateCredits);
    $('[data-draft]').addEventListener('change', event => {
      current = inbox.drafts.find(d => d.id === event.target.value) || current;
      fill();
    });
    $('[data-voice]').addEventListener('focus', () => void loadVoices());
    $('[data-voice]').addEventListener('pointerdown', () => void loadVoices());
    dialog.querySelectorAll('[data-act]').forEach(b => b.addEventListener('click', () => {
      const action = b.dataset.act;
      if (action === 'starter' && !confirm('Replace this draft’s brief, script, collaborators and production cues with the 60-second Canopy example?')) return;
      if (action === 'voice') {
        const voiceId = $('[data-voice]').value;
        if (!voiceId) { void loadVoices(); say('Choose your cloned voice first.'); return; }
        void run({ action: 'voice', id: current.id, voiceId, collect: true }, 'Recording the narration…');
      } else void run({ action, id: current.id, collect: action !== 'starter' }, action === 'script' ? 'DBusker is writing…' : 'Saving…');
    }));
    const editScenes = (change, message) => {
      current.scenes = change([...(current.scenes || [])]);
      return run({ action: 'save', id: current.id, collect: true }, message);
    };
    $('[data-scenes]').addEventListener('click', event => {
      const index = Number(event.target.closest('[data-index]')?.dataset.index);
      if (event.target.closest('[data-scene-remove]')) {
        if (current.scenes[index]?.file && !confirm('Remove this Runway scene? Its credits are already spent.')) return;
        void editScenes(list => list.filter((_, i) => i !== index), 'Removing the scene…');
      } else if (event.target.closest('[data-scene-up]') && index > 0) {
        void editScenes(list => { [list[index - 1], list[index]] = [list[index], list[index - 1]]; return list; }, 'Reordering…');
      }
    });
    $('[data-scene-add]').addEventListener('click', () => {
      const uri = $('[data-scene-uri]').value.trim();
      if (!uri) { say('Paste the CID of a picture or screen recording.'); return; }
      void editScenes(list => [...list, { uri: uri.startsWith('ipfs://') ? uri : `ipfs://${uri}`, file: '',
        kind: $('[data-scene-kind]').value, label: '' }], 'Adding the scene…').then(r => { if (r) $('[data-scene-uri]').value = ''; });
    });
    $('[data-scene-file]').addEventListener('change', async event => {
      const file = event.target.files[0];
      event.target.value = '';
      if (!file) return;
      if (file.size > 250 * 1024 * 1024) { say('Scenes must be no larger than 250 MB.'); return; }
      busy(true);
      let uri;
      try { say(`Pinning ${file.name}…`); uri = await uploader()(file); } catch (error) { say(error.message); return; }
      finally { busy(false); }
      await editScenes(list => [...list, { uri, file: '', kind: file.type.startsWith('video/') ? 'video' : 'image',
        label: file.name.replace(/\.[^.]+$/, '').slice(0, 60) }], 'Adding the scene…');
    });
    $('[data-scene-paint]').addEventListener('click', () => void run({ action: 'scene', id: current.id, collect: true,
      sceneNote: $('[data-scene-note]').value.trim() }, 'Runway is painting the scene (about a minute)…')
      .then(r => { if (r) $('[data-scene-note]').value = ''; }));
    $('[data-render]').addEventListener('click', () => void run({ action: 'render', id: current.id, collect: true },
      'Mixing the birds, voice and finale, and rendering the scenes…'));
    const submitCut = async (file, label) => {
      busy(true);
      try {
        say('Pinning the finished advert…');
        const uri = await uploader()(file);
        const adCredits = normalizeAdCredits({ collaborators: current.collaborators, rolling: current.rollingCredits });
        const result = await submitMediaForApproval({ serviceUrl: service(), signer: window._wallet.signer,
          address: window._wallet.address, origin: location.origin,
          media: { title: current.title, artist: current.collaborators.map(p => p.name).join(' & ').slice(0, 80) || 'DVert Studio',
            ipfsCid: uri.replace(/^ipfs:\/\//, ''), filename: file.name, mediaType: 'video/mp4',
            recipient: window._wallet.address, isDevertAd: true, adCredits } });
        say(`${label} submitted to the owner mint queue (${result.status}). Contributor files and credits travel with its metadata.`);
      } catch (error) { say(error.message); }
      finally { busy(false); }
    };
    $('[data-submit-render]').addEventListener('click', async () => {
      if (!current.render || current.render.stale) { say('Render the latest cut first.'); return; }
      busy(true);
      let file;
      try {
        say('Fetching the rendered cut…');
        const response = await fetch(`${service()}${current.render.url}`);
        if (!response.ok) throw new Error(`The rendered cut is unavailable (${response.status})`);
        file = new File([await response.blob()], `${current.title.replace(/[^\w-]+/g, '_').slice(0, 50) || 'dvert'}.mp4`, { type: 'video/mp4' });
      } catch (error) { say(error.message); return; }
      finally { busy(false); }
      await submitCut(file, 'The rendered cut');
    });
    $('[data-submit]').addEventListener('click', async () => {
      const file = $('[data-final]').files[0];
      if (!file || !/\.mp4$/i.test(file.name) || file.size > 250 * 1024 * 1024) { say('Choose a finished MP4 no larger than 250 MB.'); return; }
      const saved = await run({ action: 'save', id: current.id, collect: true }, 'Saving final credits…');
      if (saved) await submitCut(file, 'Your MP4');
    });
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
