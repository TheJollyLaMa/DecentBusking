import { isAdminWallet } from './admin-access.mjs';
import { adCreditText, CREDIT_STYLES, normalizeAdCredits, usedAdRobots, MAX_AD_COLLABORATORS, MAX_COLLABORATOR_FILES } from './ad-credits.mjs?v=20261213-reusable';
import { VOICE_DELIVERIES, VOICE_READING } from './ad-voice-guide.mjs';
import { openReadingRecorder } from './ad-reading-recorder.mjs';
import { canopyDemoBeats, needsLockedTake } from './ad-canopy-cut.mjs';
import { loadAdArtLibrary, matchAdArt } from './ad-art-library.mjs';
import { mountProjectArt, pinProjectImage } from './ad-project-art-ui.mjs';
import { MAX_AD_LINKS, normalizeAdLinks } from './ad-links.mjs';
import { createBrowserIpfsUploader } from './ipfs-upload.js?v=20261015-mime-sniff';
import { submitMediaForApproval } from './mint-submission.js?v=20261213-ad-links';

const GATEWAY = 'https://gateway.pinata.cloud/ipfs/';
const SESSION_KEY = 'decent-ad-studio-session';
const MAX_UPLOAD = 250 * 1024 * 1024;
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const service = () => (window.DecentConfig?.ipfsUploadServiceUrl || '').replace(/\/$/, '');
const cidOf = uri => String(uri || '').replace(/^ipfs:\/\//, '');
const asUri = value => { const v = String(value || '').trim(); return v && !v.startsWith('ipfs://') ? `ipfs://${v}` : v; };
const spoken = line => (String(line || '').replace(/\[pause\s+[\d.]+\]/gi, ' ').match(/[\p{L}\p{N}'’]+/gu) || []).length;
const budget = (seconds, speed) => Math.max(0, Math.floor((seconds - 1.2) * 2.4 * speed));
const SOUND = { birds: '🌿 source loop', bed: '🎙️ loop under voice', finale: '🎵 song finale', outro: '🌙 loop to dark' };
const LONG = ['render', 'preview', 'scene', 'animate', 'voice', 'script', 'canopy-sample', 'canopy-cut'];
const STEPS = [
  ['direct', '🎬', 'Direct'], ['people', '🤝', 'People, art & music'], ['voice', '🎙️', 'Voice'], ['board', '🗺️', 'Storyboard'],
  ['scenes', '🎨', 'Scenes'], ['cut', '🎞️', 'Preview & render'], ['mint', '🪙', 'Mint queue'],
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
    signal: AbortSignal.timeout(LONG.includes(command.action) ? 15 * 60_000 : 120_000) });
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

const i = text => `<span class="ads-help"><button type="button" class="ads-i" data-help aria-label="More information" aria-expanded="false">ⓘ</button><span class="ads-help-text" role="note" hidden>${esc(text)}</span></span>`;

function studioDialog() {
  const dialog = document.createElement('dialog');
  dialog.id = 'ad-studio';
  dialog.className = 'ad-studio';
  dialog.setAttribute('aria-labelledby', 'ad-studio-title');
  dialog.innerHTML = `<div class="ads-head">
      <h2 id="ad-studio-title">🎬 DVert Ad Studio</h2>
      <select data-draft aria-label="Ad draft"></select>
      <button type="button" class="ads-btn ads-ghost" data-new="blank">＋ New ad</button>
      <button type="button" class="ads-btn ads-ghost" data-archive>Archive</button>
      <button type="button" class="ads-close" data-close aria-label="Close studio">✕</button>
    </div>
    <p class="ads-meta ads-draft-notice" data-draft-notice></p>
    <details class="ads-archive" data-archives hidden><summary>Archived ads</summary><div data-archive-list></div></details>
    <ol class="ads-road" aria-label="Steps">${STEPS.map(([id, icon, label], n) =>
      `<li data-road="${id}"><a href="#ads-${id}"><span>${icon}</span><small>${n + 1} · ${label}</small></a></li>`).join('')}</ol>
    <div class="ads-body" data-body hidden>
      <section class="ads-card" data-canopy-guide hidden>
        <h3>🌿 Canopy first cut</h3>
        <p data-canopy-summary></p>
        <div class="ads-row"><button type="button" class="ads-btn" data-canopy-sample>1 · Preview one rainforest demo beat</button>
          <button type="button" class="ads-btn" data-canopy-cut>2 · Use this voice &amp; render the ad</button></div>
        <small>The real recording sits in Canopy Art A: caption bar trimmed, edges and dark backgrounds blended into the forest, text kept crisp; the finale fades the map into jungle. No Runway spend. ElevenLabs charges for new lines; the full cut replaces other voices on scripted lines. Nothing is minted or published.</small>
      </section>
      <section class="ads-card" id="ads-direct">
        <h3>🎬 Direct ${i('Tell DBusker the whole idea, like you would tell an editor: the story, the feeling, the order of things, the call to action. The storyboard is drafted from this.')}</h3>
        <div class="ads-weekly">
          <h4>💬 What’s new this week?</h4>
          <label>What should we announce? <span class="ads-meta">Optional direction; DBusker also checks this week’s public activity.</span>
            <textarea data-weekly-note rows="2" maxlength="800" placeholder="A new creator, a project milestone, a campaign, or a call to action…"></textarea></label>
          <button type="button" class="ads-btn" data-weekly-brief>✨ Draft this week’s ad with DBusker</button>
          <div class="ads-weekly-evidence" data-weekly-evidence hidden></div>
        </div>
        <label>Title<input data-field="title" maxlength="60"></label>
        <label>Director’s prompt<textarea data-field="prompt" rows="9" maxlength="2000" placeholder="What happens, in order: how it opens, what is on screen, what the narrator says, how the music moves, how it ends."></textarea></label>
        <h4>Playback buttons ${i('Websites and project Supporter tokens appear beside the separate purchase icon for the playing DVert in DBusk and DMTv. A purchase requires an active listing. Use a website favicon or an HTTPS icon. Find public Supporter art below to add a token button without using its art in the video. These are player controls, not part of the MP4.')}</h4>
        <div data-ad-links></div>
        <button type="button" class="ads-btn ads-ghost" data-add-link>＋ Website</button>
        <section data-project-art></section>
        <label><span>Look &amp; feel for painted scenes ${i('Runway uses this direction. An image on the beat is its reference; otherwise it uses the palette below. This does not restyle existing videos.')}</span>
          <textarea data-cue="visualDirection" rows="3" maxlength="1500"></textarea></label>
        <div class="ads-row"><label>Default palette CID<input data-cue="visualSeedUri" maxlength="170" placeholder="ipfs://CID"></label>
          <img data-visual-reference class="ads-reference" alt="Reference art" hidden></div>
        <p class="ads-meta">Credit palette art in People, art &amp; music too. Use a beat’s image for a different reference later in the ad.</p>
        <details><summary>🌐 More public Supporter art ${i('Matches prompt words to public Base Supporter artwork and project tags. Suggestions are not a copyright license. Nothing is generated or charged until you choose a scene action.')}</summary>
          <button type="button" class="ads-btn ads-ghost" data-find-art>Find matching project art</button>
          <label>Place selected artwork on<select data-art-beat></select></label>
          <p class="ads-meta" data-art-status></p><div class="ads-scenes" data-art-results></div>
        </details>
      </section>
      <section class="ads-card" id="ads-people">
        <h3>🤝 People, art &amp; music ${i('Name each contributor and attach their sources. Credits and contribution terms travel with the DVert. Terms record an agreement; they do not pay fees, split royalties or transfer copyright.')}</h3>
        <div class="ads-people" data-people></div>
        <div class="ads-row"><button type="button" class="ads-btn ads-ghost" data-add-person>＋ Person</button>
          <label class="ads-check"><input type="checkbox" data-rolling> Rolling credits along the bottom</label></div>
        <div class="ads-cues" data-credit-tools hidden>
          <label>Credits text ${i('Blank uses everyone above and the AI tools actually used. With no people yet, it shows the ad title and DVert Studio. Custom text changes the ticker, not the saved contributor records.')}
            <textarea data-cue="creditText" rows="2" maxlength="600"></textarea></label>
          <label>Credits style ${i('Credits roll in at the finale, so opening titles stay clear. Readable: a plain white ticker. Flourish, Wild and Untamed: cream hand lettering on moss that gently sways, and new paintings ask Runway for matching lettering (may be imperfect).')}
            <select data-cue="creditStyle">${Object.entries(CREDIT_STYLES).map(([k, v]) => `<option value="${k}">${v.label}</option>`).join('')}</select></label>
        </div>
        <div class="ads-credit-preview" data-credit-preview aria-label="Credit strip preview" hidden><span></span></div>
        <label class="ads-check"><input type="checkbox" data-cue="robotLogos" checked> Include logos for AI tools used</label>
        <div class="ads-robot-logos" data-robot-logos></div>
        <p class="ads-meta">Robot acknowledgement is not endorsement or an earning share. Contributor fees and royalties are not paid by this panel.</p>
        <h4>🎵 Song</h4>
        <label>From the platform<select data-platform-song><option value="">Choose a minted track…</option></select></label>
        <div class="ads-cues">
          <label>Song title<input data-music-field="name" maxlength="120"></label>
          <label>Artist<input data-music-field="artist" maxlength="80"></label>
          <label>File belongs to<select data-music-field="by" data-people-select></select></label>
          <label>Song CID<input data-music-field="cid" maxlength="170" placeholder="ipfs://CID"></label>
          <label>Or upload it<input type="file" data-music-file accept="audio/*,video/*"></label>
        </div>
        <audio data-music-player controls preload="none" hidden></audio>
        <div class="ads-cues">
          ${[['birdStart', 'Source loop starts', 'For Wonderful, choose the birds. For another song, choose an instrumental or ambient stretch. The loop\'s end crossfades into its start, so it repeats without a skip.'],
            ['birdEnd', 'Source loop ends', 'End before any instrument enters, or its first notes get cut off on every repeat. Blank uses eight seconds from the loop start.'],
            ['finaleStart', 'Song climax starts at', 'The source-song moment for the climax. The song plays softly under the narration, lands here 0.4 s after the finale\'s last spoken line and plays full for at least 10 s. Blank follows the timeline from the loop start.']]
            .map(([cue, label, help]) => `<label><span>${label} ${i(help)}</span><span class="ads-row">
              <input data-cue="${cue}" type="number" min="0" step=".1"><button type="button" class="ads-btn ads-ghost" data-cue-time="${cue}" title="Use the player position">⏱</button></span></label>`).join('')}
        </div>
      </section>
      <section class="ads-card" id="ads-voice">
        <h3>🎙️ Voice ${i('Redo one beat without replacing the rest. Pace changes speed; steadiness reduces variation; expression exaggerates the clone’s style. The source recording still matters.')}</h3>
        <div class="ads-cues">
          <label>Cloned voice<select data-voice><option value="">Choose a voice…</option></select></label>
          <label>Narrated by<select data-cue="narratorBy" data-people-select></select></label>
          <label>Delivery<select data-cue="narrationStyle">${Object.entries(VOICE_DELIVERIES).map(([key, value]) => `<option value="${key}">${value.label}</option>`).join('')}</select></label>
          <label>Pace <output data-out="speed"></output><input data-cue="speed" type="range" min="0.7" max="1.2" step="0.05"></label>
          <label>Steadiness <output data-out="stability"></output><input data-cue="stability" type="range" min="0" max="1" step="0.05"></label>
          <label>Expression <output data-out="style"></output><input data-cue="style" type="range" min="0" max="1" step="0.05"></label>
        </div>
        <button type="button" class="ads-btn ads-ghost" data-refresh-voices>Refresh voice library</button>
        <label>Reading direction for DBusker<input data-cue="deliveryNote" maxlength="400" placeholder="Leave room for the click. Sound curious, not salesy."></label>
        <p class="ads-meta">Direction guides “Rewrite lines only”; it does not magically transform an old recording. Delivery adjusts pace, steadiness and expression for new takes. Add <code>[pause 1]</code> for a breath. Audition one line before voicing all.</p>
        <details class="ads-reading"><summary>🎙️ My voice needs a better read</summary>
          <ol><li>Use your own voice, or a contributor’s with their permission. Choose them in “Narrated by.”</li>
            <li>On a beat, choose “Record a reading”. Stop and listen before sending. Re-voice uses your timing for this beat; Lock uses your original reading to create a voice for new lines. “Upload a take” still uses a finished recording as-is.</li>
            <li>For future ads: record the library passage for 1–2 minutes in a quiet, soft-furnished room, at a steady mic distance. No song, reverb, noise reduction effects or impersonation. Keep one delivery consistent throughout; record a separate sample for a very different mood.</li>
            <li>In <a href="https://elevenlabs.io/app/voice-lab" target="_blank" rel="noopener noreferrer">ElevenLabs Voices</a>, add an Instant Voice Clone, upload the clean sample, confirm permission, and save. Then refresh this list. Clone-training samples stay with you/ElevenLabs; do not pin them publicly here.</li></ol>
          <label>Practice this beat<select data-reading-beat></select></label>
          <blockquote data-reading-line></blockquote>
          <details><summary>Reusable library reading (about 1–2 minutes)</summary><p class="ads-reading-script">${esc(VOICE_READING)}</p></details>
          <a href="https://elevenlabs.io/docs/eleven-creative/voices/voice-cloning/instant-voice-cloning" target="_blank" rel="noopener noreferrer">Recording quality guide</a>
        </details>
      </section>
      <section class="ads-card" id="ads-board">
        <h3>🗺️ Storyboard ${i('Beats play in order. Each has a length, a sound, one narration line and the pictures under it. A beat grows if its voiced line runs long.')}</h3>
        <div class="ads-timeline" data-timeline></div>
        <div class="ads-row">
          <button type="button" class="ads-btn" data-script="storyboard">✨ Storyboard from prompt</button>
          <input data-field="note" maxlength="400" placeholder="Redirect: e.g. slower, fewer words, react to what she clicks" aria-label="Redirect note">
          <button type="button" class="ads-btn ads-ghost" data-script="lines">🔁 Rewrite lines only</button>
        </div>
        <div class="ads-beats" data-beats></div>
        <div class="ads-row"><button type="button" class="ads-btn ads-ghost" data-add-beat>＋ Beat</button>
          <button type="button" class="ads-btn ads-ghost" data-save>💾 Save</button>
          <button type="button" class="ads-btn" data-voice-all>🎙️ Voice every un-voiced line</button></div>
      </section>
      <section class="ads-card" id="ads-scenes">
        <h3>🎨 Scenes ${i('Pictures and recordings are placed on beats. A recording continues across consecutive beats unless a start offset is set. Posters fade into a faint background layer; generative morphing is not automatic.')}</h3>
        <div class="ads-scenes" data-scenes></div>
        <div class="ads-row">
          <input data-scene-uri maxlength="170" placeholder="ipfs://CID of art or a recording" aria-label="Scene CID">
          <select data-scene-kind aria-label="Scene type"><option value="image">🖼 image</option><option value="video">🎥 video</option></select>
          <button type="button" class="ads-btn ads-ghost" data-scene-add>＋ Add</button>
          <label class="ads-btn ads-ghost">📎 Upload<input type="file" data-scene-file accept="image/*,video/*" hidden></label>
          <button type="button" class="ads-btn ads-ghost" data-poster>🗞️ This week’s poster</button>
        </div>
        <div class="ads-row" data-seed-ads></div>
        <p class="ads-meta" data-scene-meta></p>
      </section>
      <section class="ads-card" id="ads-cut">
        <h3>🎞️ Preview &amp; render ${i('Spot-check one beat (👀 on its card) or the whole ad in low resolution first; previews cost no AI credits. Render the final cut when it feels right.')}</h3>
        <div class="ads-row"><button type="button" class="ads-btn ads-ghost" data-preview>👀 Quick preview of the whole ad</button>
          <button type="button" class="ads-btn" data-render>🎞️ Render the final cut</button></div>
        <video data-preview-video controls playsinline preload="metadata" hidden></video>
        <p class="ads-meta" data-preview-meta></p>
        <video data-cut controls playsinline preload="metadata" hidden></video>
        <p class="ads-meta" data-cut-meta></p>
      </section>
      <section class="ads-card" id="ads-mint">
        <h3>🪙 Mint queue ${i('Pins the cut and the narration stem, then sends the DVert to the owner mint queue with every collaborator’s files credited.')}</h3>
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
  let voiceLibrary = [];
  let artLibrary = null;
  let matchedArt = [];
  let dirty = false;
  let closeRecorder;
  let projectArtPanel = null;
  const $ = selector => dialog.querySelector(selector);
  const say = text => { $('[data-status]').textContent = text; };
  const linkRow = link => `<div class="ads-link-row" data-ad-link>
    <label>Destination URL<input data-link-url type="url" maxlength="2048" placeholder="https://..." value="${esc(link.url || '')}"></label>
    <label>Button label<input data-link-label maxlength="80" placeholder="Website name" value="${esc(link.label || '')}"></label>
    <details><summary>Icon (optional)</summary><label>Icon URL<input data-link-icon type="url" maxlength="2048" placeholder="https://.../icon.png" value="${esc(link.icon || '')}"></label></details>
    <button type="button" class="ads-btn ads-ghost" data-remove-link aria-label="Remove website">×</button></div>`;
  const fillLinks = links => {
    $('[data-ad-links]').innerHTML = links.map(linkRow).join('');
    $('[data-add-link]').disabled = links.length >= MAX_AD_LINKS;
  };
  const appendLink = (link = {}) => {
    const rows = [...dialog.querySelectorAll('[data-ad-link]')];
    if (link.url && rows.some(row => row.querySelector('[data-link-url]').value.trim() === link.url)) throw new Error('That playback button is already present.');
    if (rows.length >= MAX_AD_LINKS) throw new Error(`Use up to ${MAX_AD_LINKS} playback buttons.`);
    $('[data-ad-links]').insertAdjacentHTML('beforeend', linkRow(link));
    $('[data-add-link]').disabled = rows.length + 1 >= MAX_AD_LINKS;
    dirty = true;
  };
  const src = (scene, field = 'url') => scene[field] ? `${service()}${scene[field]}` : `${GATEWAY}${esc(cidOf(scene.uri))}`;
  const speed = () => Number($('[data-cue="speed"]').value) || 1;
  const uploader = () => createBrowserIpfsUploader({ provider: window.DecentConfig?.ipfsUploadProvider || 'pinata',
    serviceUrl: service(), signer: window._wallet?.signer, address: window._wallet?.address, origin: location.origin });
  const pin = async file => {
    if (file.size > MAX_UPLOAD) throw new Error('Files must be no larger than 250 MB');
    say(`Pinning ${file.name}…`);
    return uploader()(file);
  };

  const fileRow = file => `<div class="ads-file"><input data-file="uri" maxlength="170" placeholder="ipfs://CID" aria-label="File CID" value="${esc(file.uri)}">
    <input data-file="role" maxlength="60" placeholder="What it is" aria-label="File role" value="${esc(file.role)}">
    <button type="button" class="ads-btn ads-ghost" data-remove-file aria-label="Remove file">✕</button></div>`;
  const personRow = person => {
    const files = person.files?.length ? person.files : person.fileUri ? [{ uri: person.fileUri, role: person.role }] : [];
    return `<div class="ads-person">
    <input data-person="name" maxlength="80" placeholder="Name" aria-label="Collaborator name" value="${esc(person.name)}">
    <input data-person="identity" maxlength="255" placeholder="Wallet or ENS (optional)" aria-label="Collaborator wallet or ENS" value="${esc(person.wallet || person.ens)}">
    <input data-person="role" maxlength="60" placeholder="Voice, music, visuals, editing…" aria-label="Contribution" value="${esc(person.role)}">
    <button type="button" class="ads-btn ads-ghost" data-remove-person aria-label="Remove collaborator">✕ person</button>
    <label class="ads-person-terms">Contribution terms (optional)<input data-person="terms" maxlength="200" placeholder="Gifted for this ad, fee to agree, or an agreed fee — not a payment instruction" value="${esc(person.terms)}"></label>
    <div class="ads-files" data-files>${files.map(fileRow).join('')}</div>
    <div class="ads-row"><button type="button" class="ads-btn ads-ghost" data-add-file>＋ file by CID</button>
      <label class="ads-btn ads-ghost">📎 Upload a file<input type="file" data-person-file accept="audio/*,video/*,image/*" hidden></label></div>
  </div>`;
  };
  const readPeople = () => [...dialog.querySelectorAll('.ads-person')].map(row => {
    const get = field => row.querySelector(`[data-person="${field}"]`).value.trim();
    const identity = get('identity');
    const files = [...row.querySelectorAll('.ads-file')].map(f => ({ uri: asUri(f.querySelector('[data-file="uri"]').value),
      role: f.querySelector('[data-file="role"]').value.trim() })).filter(f => f.uri);
    return { name: get('name'), role: get('role'), terms: get('terms'), wallet: /^0x/i.test(identity) ? identity : '',
      ens: /^0x/i.test(identity) ? '' : identity, fileUri: '', files };
  });
  const peopleOptions = selected => `<option value="">—</option>` + readPeople().filter(p => p.name)
    .map(p => `<option${p.name === selected ? ' selected' : ''}>${esc(p.name)}</option>`).join('');
  const refreshPeopleSelects = () => dialog.querySelectorAll('[data-people-select]').forEach(select => {
    const value = select.value || select.dataset.value || '';
    select.innerHTML = peopleOptions(value);
  });
  const updateCredits = () => {
    const preview = $('[data-credit-preview]'), on = $('[data-rolling]').checked;
    const auto = adCreditText({ title: $('[data-field="title"]').value, music: current?.music,
      collaborators: readPeople().filter(p => p.name && p.role), beats: current?.beats, scenes: current?.scenes });
    $('[data-credit-tools]').hidden = !on;
    $('[data-cue="creditText"]').placeholder = auto;
    preview.hidden = !on;
    preview.querySelector('span').textContent = $('[data-cue="creditText"]').value.trim() || auto;
    $('[data-robot-logos]').innerHTML = usedAdRobots(current || {}).map(robot =>
      `<img src="img/ad-credits/${robot}.png" alt="${robot === 'runway' ? 'Runway' : 'ElevenLabs'}">`).join('');
    $('[data-robot-logos]').hidden = !on || !$('[data-cue="robotLogos"]').checked;
  };

  const readProduction = () => {
    const cue = field => $(`[data-cue="${field}"]`).value;
    const time = field => cue(field) === '' ? null : Number(cue(field));
    return { birdStart: Number(cue('birdStart')) || 0, birdEnd: time('birdEnd'), finaleStart: time('finaleStart'),
      narrationStyle: cue('narrationStyle'), narratorBy: cue('narratorBy'), posterSeconds: current.production.posterSeconds || 5.5,
      voice: { voiceId: $('[data-voice]').value, speed: speed(), stability: Number(cue('stability')), style: Number(cue('style')) },
      deliveryNote: cue('deliveryNote'), robotLogos: $('[data-cue="robotLogos"]').checked,
      visualDirection: cue('visualDirection'), visualSeedUri: asUri(cue('visualSeedUri')),
      creditStyle: cue('creditStyle') || 'readable', creditText: cue('creditText').trim() };
  };
  const collect = async () => {
    const music = { name: $('[data-music-field="name"]').value, artist: $('[data-music-field="artist"]').value,
      by: $('[data-music-field="by"]').value, cid: $('[data-music-field="cid"]').value.trim() };
    const upload = $('[data-music-file]').files[0];
    if (upload) {
      music.cid = await pin(upload);
      $('[data-music-field="cid"]').value = music.cid;
      $('[data-music-file]').value = '';
    }
    const credits = normalizeAdCredits({ collaborators: readPeople(), rolling: $('[data-rolling]').checked });
    return { title: $('[data-field="title"]').value, prompt: $('[data-field="prompt"]').value, note: $('[data-field="note"]').value,
      weeklyNote: $('[data-weekly-note]').value, projectArt: current.projectArt || null,
      adLinks: normalizeAdLinks([...dialog.querySelectorAll('[data-ad-link]')].map(row => ({
        url: row.querySelector('[data-link-url]').value, label: row.querySelector('[data-link-label]').value,
        icon: row.querySelector('[data-link-icon]').value,
      }))),
      collaborators: credits.collaborators, rollingCredits: credits.rolling, production: readProduction(),
      music: music.cid ? music : null,
      beats: current.beats.map(({ id, label, seconds, music: sound, line, visual, ...rest }) => ({ id, label, seconds, music: sound, line, visual,
        ...('pending' in rest ? { take: rest.pending } : {}) })),
      scenes: current.scenes.map(({ uri, file, kind, label, notes, beat, role, by, from }) => ({ uri, file, kind, label, notes, beat, role, by, from })) };
  };

  const timeline = () => {
    const total = current.beats.reduce((sum, b) => sum + Math.max(b.seconds, b.take?.seconds ? b.take.seconds + 1.2 : 0), 0);
    $('[data-timeline]').innerHTML = current.beats.map((b, n) => `<a href="#beat-${b.id}" class="ads-seg ads-${b.music}" style="flex:${b.seconds}"
      title="${esc(`${n + 1}. ${b.label} · ${b.seconds}s · ${SOUND[b.music]}`)}"><b>${n + 1}</b><small>${esc(b.label)}</small></a>`).join('') +
      `<span class="ads-total${total > inbox.maxSeconds ? ' ads-over' : ''}">${Math.round(total)} s / ${inbox.maxSeconds} s</span>`;
  };
  const beatCard = (beat, n) => {
    const words = spoken(beat.line);
    const room = budget(beat.seconds, speed());
    const take = beat.pending === null ? null : beat.pending || beat.take;
    const takeSrc = take ? take.url ? `${service()}${take.url}` : `${GATEWAY}${esc(cidOf(take.uri))}` : '';
    const scenes = current.scenes.filter(s => s.beat === beat.id);
    return `<article class="ads-beat ads-${beat.music}" id="beat-${beat.id}" data-beat="${beat.id}">
      <header class="ads-row"><b>${n + 1}</b><input data-b="label" maxlength="60" value="${esc(beat.label)}" aria-label="Beat name">
        <label class="ads-inline"><input data-b="seconds" type="number" min="2" max="60" step=".5" value="${beat.seconds}" aria-label="Seconds"> s</label>
        <select data-b="music" aria-label="Sound">${Object.entries(SOUND).map(([v, l]) => `<option value="${v}"${v === beat.music ? ' selected' : ''}>${l}</option>`).join('')}</select>
        <span class="ads-spacer"></span>
        <button type="button" class="ads-btn ads-ghost" data-beat-up aria-label="Move earlier"${n ? '' : ' disabled'}>↑</button>
        <button type="button" class="ads-btn ads-ghost" data-beat-remove aria-label="Remove beat">✕</button></header>
      <label><span>On screen</span><input data-b="visual" maxlength="300" value="${esc(beat.visual)}" placeholder="What we see during this beat"></label>
      <div class="ads-thumbs">${scenes.map(s => `<img src="${s.kind === 'video' && s.stillUrl ? `${service()}${s.stillUrl}` : s.kind === 'image' ? src(s) : ''}" alt="${esc(s.label)}" title="${esc(s.label)}"${s.kind === 'video' && !s.stillUrl ? ' hidden' : ''}>${s.kind === 'video' && !s.stillUrl ? `<span class="ads-chip" title="${esc(s.label)}">🎥 ${esc(s.label || 'recording')}</span>` : ''}`).join('') || '<span class="ads-meta">continues the previous picture</span>'}</div>
      <label><span>Line <small class="${words > room ? 'ads-over' : ''}" data-words>${words} / ${room} words</small></span>
        <textarea data-b="line" rows="2" maxlength="400" placeholder="(silence)">${esc(beat.line)}</textarea></label>
      <div class="ads-row">
        ${take ? `<audio controls preload="none" src="${takeSrc}"></audio><small class="ads-meta">${take.uri ? '📎 own recording' : `🎙️ ${esc(take.name || '')}`}${take.seconds ? ` · ${take.seconds}s` : ''}${take.seconds && take.seconds > beat.seconds - 1.2 ? ' · beat will stretch' : ''}</small>
          <button type="button" class="ads-btn ads-ghost" data-take-remove aria-label="Remove take">✕</button>` : ''}
        <button type="button" class="ads-btn ads-ghost" data-voice-beat${beat.line ? '' : ' disabled'}>🎙️ ${take ? 'Re-voice' : 'Voice'} line</button>
        <button type="button" class="ads-btn ads-ghost" data-record-beat>🎤 Record a reading</button>
        <label class="ads-btn ads-ghost">📎 Upload a take<input type="file" data-take-file accept="audio/*" hidden></label>
        <button type="button" class="ads-btn ads-ghost" data-paint-beat>🎨 Paint scene</button>
        <button type="button" class="ads-btn ads-ghost" data-preview-beat>👀 Preview beat</button>
      </div></article>`;
  };
  const sceneTile = (scene, n) => `<figure class="ads-scene" data-index="${n}">${scene.kind === 'video'
      ? `<video src="${src(scene)}#t=1" preload="metadata" muted playsinline controls></video>` : `<img src="${src(scene)}" alt="" loading="lazy">`}
    <figcaption><input data-s="label" maxlength="60" value="${esc(scene.label)}" aria-label="Scene name"></figcaption>
    <select data-s="beat" aria-label="Beat">${current.beats.map((b, k) => `<option value="${b.id}"${b.id === scene.beat ? ' selected' : ''}>${k + 1}. ${esc(b.label)}</option>`).join('')}</select>
    <select data-s="role" aria-label="Use as"><option value="scene"${scene.role !== 'poster' ? ' selected' : ''}>scene</option><option value="poster"${scene.role === 'poster' ? ' selected' : ''}>poster (hold, then melt)</option></select>
    <select data-s="by" data-value="${esc(scene.by)}" aria-label="Made by">${peopleOptions(scene.by)}${scene.by && !readPeople().some(p => p.name === scene.by) ? `<option selected>${esc(scene.by)}</option>` : ''}</select>
    ${scene.kind === 'video' ? `<label class="ads-inline" title="Jump to this second of the video. 0 keeps playing on from the last beat that used it.">starts at <input data-s="from" type="number" min="0" step=".5" value="${scene.from || 0}"> s</label>
      <textarea data-s="notes" rows="2" maxlength="600" placeholder="Shot list: 0–6s connects wallet…">${esc(scene.notes)}</textarea>` : ''}
    <div class="ads-row">${scene.file && scene.kind === 'image' ? '<button type="button" class="ads-btn ads-ghost" data-animate>✨ Animate</button>' : ''}
      <button type="button" class="ads-btn ads-ghost" data-scene-remove aria-label="Remove scene">✕</button></div></figure>`;

  const fill = () => {
    dirty = false;
    const drafts = inbox?.drafts || [];
    $('[data-draft]').innerHTML = drafts.filter(d => !d.archived).map(d => `<option value="${d.id}">${esc(d.title)} · ${d.id.slice(-4)}</option>`).join('');
    $('[data-archives]').hidden = !drafts.some(d => d.archived);
    $('[data-archive-list]').innerHTML = drafts.filter(d => d.archived).map(d =>
      `<button type="button" class="ads-btn ads-ghost" data-restore="${d.id}">Restore ${esc(d.title)} · ${d.id.slice(-4)}</button>`).join('');
    $('[data-draft-notice]').textContent = current?.notice || (current ? 'New ad starts a separate blank production. Archive keeps a draft and its files for later.' : 'Choose New ad to begin, or restore an archived draft.');
    if (current) $('[data-draft]').value = current.id;
    $('[data-body]').hidden = !current;
    $('[data-archive]').disabled = !current;
    if (!current) return;
    const p = current.production;
    for (const field of ['title', 'prompt', 'note']) $(`[data-field="${field}"]`).value = current[field] || '';
    $('[data-weekly-note]').value = current.weeklyNote || '';
    fillLinks(current.adLinks || []);
    const facts = current.weeklyFacts;
    const evidence = facts ? [
      ...(facts.work || []).map(item => `🔧 ${item.repo}: ${item.title}`),
      ...(facts.campaigns || []).map(item => `🎁 ${item.title} · ${item.asset.toUpperCase()} · ends ${item.ends} · ${item.terms}`),
      ...(facts.live || []).map(item => `🎙️ ${item.performer}: ${item.title} · ${item.when}`),
    ] : [];
    $('[data-weekly-evidence]').hidden = !facts;
    $('[data-weekly-evidence]').innerHTML = facts
      ? `<strong>Public facts used · week of ${esc(facts.week)}</strong>${evidence.length
        ? `<ul>${evidence.map(item => `<li>${esc(item)}</li>`).join('')}</ul>`
        : '<p>No merged work, eligible campaigns or scheduled performances were found for this week.</p>'}`
      : '';
    $('[data-people]').innerHTML = (current.collaborators || []).map(personRow).join('');
    $('[data-rolling]').checked = current.rollingCredits === true;
    $('[data-cue="creditStyle"]').value = p.creditStyle || 'readable';
    for (const field of ['birdStart', 'birdEnd', 'finaleStart', 'narrationStyle', 'visualDirection', 'visualSeedUri', 'creditText', 'deliveryNote']) {
      $(`[data-cue="${field}"]`).value = p[field] ?? '';
    }
    $('[data-cue="robotLogos"]').checked = p.robotLogos !== false;
    updateCredits();
    $('[data-cue="speed"]').value = p.voice.speed;
    $('[data-cue="stability"]').value = p.voice.stability;
    $('[data-out="speed"]').textContent = `${p.voice.speed}×`;
    $('[data-out="stability"]').textContent = p.voice.stability;
    $('[data-cue="style"]').value = p.voice.style ?? VOICE_DELIVERIES[p.narrationStyle].style;
    $('[data-out="style"]').textContent = $('[data-cue="style"]').value;
    $('[data-music-field="by"]').dataset.value = current.music?.by || '';
    $('[data-cue="narratorBy"]').dataset.value = p.narratorBy || '';
    $('[data-music-field="by"]').value = '';
    $('[data-cue="narratorBy"]').value = '';
    refreshPeopleSelects();
    const reference = $('[data-visual-reference]');
    reference.hidden = !p.visualSeedUri;
    if (p.visualSeedUri) reference.src = `${GATEWAY}${cidOf(p.visualSeedUri)}`;
    const m = current.music;
    for (const field of ['name', 'artist', 'cid']) $(`[data-music-field="${field}"]`).value = m?.[field] || '';
    const player = $('[data-music-player]');
    player.hidden = !m;
    if (m && player.getAttribute('src') !== `${GATEWAY}${m.cid}`) player.src = `${GATEWAY}${m.cid}`;
    if (p.voice.voiceId && ![...$('[data-voice]').options].some(o => o.value === p.voice.voiceId)) {
      $('[data-voice]').add(new Option(current.readingVoice?.id === p.voice.voiceId ? current.readingVoice.name : 'Saved voice', p.voice.voiceId));
    }
    if (p.voice.voiceId || voicesLoaded) $('[data-voice]').value = p.voice.voiceId;
    else $('[data-voice]').innerHTML = '<option value="">Choose a voice…</option>';
    $('[data-platform-song]').innerHTML = '<option value="">Choose a minted track…</option>' + (inbox.tracks || []).map((t, n) =>
      `<option value="${n}">${esc(t.name)} · ${esc(t.artist)}</option>`).join('');
    const beatOptions = current.beats.map(b => `<option value="${b.id}">${esc(b.label)}</option>`).join('');
    $('[data-art-beat]').innerHTML = beatOptions;
    $('[data-art-beat]').value = current.beats.find(b => b.music === 'finale')?.id || current.beats[0].id;
    $('[data-reading-beat]').innerHTML = beatOptions;
    $('[data-reading-beat]').value = current.beats.find(b => b.line)?.id || current.beats[0].id;
    readingLine();
    showArt();
    timeline();
    $('[data-beats]').innerHTML = current.beats.map(beatCard).join('');
    $('[data-scenes]').innerHTML = current.scenes.map(sceneTile).join('') ||
      '<p class="ads-meta">No scenes yet; the reference art carries the whole ad.</p>';
    $('[data-seed-ads]').innerHTML = (inbox.seeds || []).map(s => `<button type="button" class="ads-btn ads-ghost" data-seed="${s.cid}"
      title="Add this earlier DVert as a video scene">🎥 ${esc(s.name.replace(/_/g, ' ').slice(0, 28))}</button>`).join('');
    const caps = inbox.capabilities || {};
    const costs = inbox.costs || {};
    $('[data-scene-meta]').textContent = caps.visuals
      ? `Runway: ~${costs.creditsPerStill} credits per painted still, ${costs.creditsPerVideoSecond} credits per animated second (a 5 s motion ≈ ${5 * costs.creditsPerVideoSecond}). It stops at the ${costs.reserve}-credit reserve. Paint and check a still before animating it.`
      : 'Runway is not connected on the worker; add art and recordings by CID or upload.';
    $('[data-poster]').hidden = !caps.poster;
    const preview = current.preview;
    const pv = $('[data-preview-video]');
    pv.hidden = !preview;
    if (preview && pv.getAttribute('src') !== `${service()}${preview.url}`) pv.src = `${service()}${preview.url}`;
    const beatName = id => { const k = current.beats.findIndex(b => b.id === id); return k < 0 ? 'a beat' : `beat ${k + 1}`; };
    $('[data-preview-meta]').textContent = preview ? `Preview of ${preview.beat ? beatName(preview.beat) : 'the whole ad'} · ${preview.seconds}s · low resolution, no credits strip` : '';
    const cut = current.render;
    const video = $('[data-cut]');
    video.hidden = !cut;
    if (cut && video.getAttribute('src') !== `${service()}${cut.url}`) video.src = `${service()}${cut.url}`;
    $('[data-cut-meta]').innerHTML = !cut ? 'The final cut renders on the worker in a few minutes; no AI credits.'
      : `${cut.seconds}s · credits ${cut.credits ? 'rolling' : 'off'} · ${(cut.bytes / 1048576).toFixed(1)} MB` +
        (cut.stretched?.length ? ` · stretched ${cut.stretched.map(s => `${beatName(s.id)} +${s.by}s`).join(', ')}` : '') +
        (cut.stemUrl ? ` · <a href="${service()}${cut.stemUrl}" download>narration stem</a>` : '') +
        (cut.stale ? ' · ⚠️ edited since this render; render again to include the changes' : '');
    const done = { direct: !!current.prompt, people: !!current.music && current.collaborators.length > 0,
      voice: !!p.voice.voiceId, board: current.beats.some(b => b.take), scenes: current.scenes.length > 0, cut: !!cut && !cut.stale };
    dialog.querySelectorAll('[data-road]').forEach(li => li.classList.toggle('done', !!done[li.dataset.road]));
    const s = current.spend || {};
    const b = inbox.balances || {};
    $('[data-costs]').textContent = `🧾 This ad: DBusker ${s.scriptTokens || 0} tokens (< $0.01) · ElevenLabs ${s.voiceCharacters || 0} characters${s.unmeteredReadings ? ` + ${s.unmeteredReadings} re-voice(s) with cost not reported` : ''} · Runway ${s.runwayCredits || 0} credits (~$${((s.runwayCredits || 0) / 100).toFixed(2)})` +
      ` · Left: ${b.voiceCharacters ?? '?'} characters, ${b.runwayCredits ?? '?'} Runway credits`;
    projectArtPanel?.sync();
    gate();
  };
  const gate = () => {
    if (!current || !inbox) { $('[data-archive]').disabled = true; return; }
    const caps = inbox.capabilities || {};
    const demo = canopyDemoBeats(current)[0];
    $('[data-canopy-guide]').hidden = !demo;
    if (demo) {
      const locked = current.readingVoice;
      const production = readProduction();
      const pending = current.beats.filter(b => needsLockedTake(b, production, locked?.id));
      const ready = !!locked && current.canopySample?.beat === demo.id && current.canopySample?.file === demo.take?.file && !pending.includes(demo);
      $('[data-canopy-sample]').disabled = !caps.voice || !locked;
      $('[data-canopy-cut]').disabled = !caps.voice || !ready;
      $('[data-canopy-summary]').textContent = !locked ? 'Record and lock a reading first. No need to read every line.' :
        `Locked voice: ${locked.name} · Sample: ${demo.label}. ${ready ? `${pending.length} scripted line(s) need this delivery for the full cut.` :
          'Audition one line before generating the rest.'}`;
    }
    dialog.querySelectorAll('[data-script]').forEach(el => { el.disabled = !caps.script; });
    $('[data-weekly-brief]').disabled = !caps.weeklyBrief;
    dialog.querySelectorAll('[data-voice-beat]').forEach(el => { el.disabled ||= !caps.voice; });
    dialog.querySelectorAll('[data-record-beat]').forEach(el => { el.disabled = !caps.voice; });
    $('[data-voice-all]').disabled = !caps.voice;
    dialog.querySelectorAll('[data-paint-beat], [data-animate]').forEach(el => { el.disabled = !caps.visuals; });
    $('[data-submit-render]').disabled = !current.render || current.render.stale;
  };
  const busy = on => {
    dialog.querySelectorAll('button, select, input, textarea').forEach(el => { if (!el.matches('[data-close]')) el.disabled = on; });
    if (!on) gate();
  };

  const run = async (command, message, { throwOnError = false } = {}) => {
    busy(true);
    say(message);
    let succeeded = false;
    try {
      if (command.collect) {
        delete command.collect;
        command.draft = await collect();
      }
      const result = await studioCommand(command);
      if (command.action === 'voices') { say(''); return result; }
      inbox = result.inbox;
      if (result.draft && !result.draft.archived) current = result.draft;
      else if (current) current = inbox.drafts.find(d => d.id === current.id) || null;
      if (!current || current.archived) current = inbox.drafts.find(d => !d.archived) || null;
      say('');
      succeeded = true;
      return result;
    } catch (error) {
      say(error.message);
      if (throwOnError) throw error;
    } finally {
      busy(false);
      if (succeeded) fill();
    }
  };
  const act = (action, message, extra = {}) => run({ action, id: current.id, collect: true, ...extra }, message);

  const loadVoices = async () => {
    if (voicesLoaded || !inbox?.capabilities?.voice) return;
    const result = await run({ action: 'voices' }, 'Finding your cloned voices…');
    if (!result?.voices) return;
    voicesLoaded = true;
    voiceLibrary = result.voices;
    $('[data-voice]').innerHTML = '<option value="">Choose a voice…</option>' + result.voices.map(v =>
      `<option value="${esc(v.voiceId)}">${esc(v.name)}${v.contributor ? ` · ${esc(v.contributor.name)}` : ''}</option>`).join('');
    const saved = current?.production.voice.voiceId;
    if (saved) {
      if (!result.voices.some(v => v.voiceId === saved)) {
        $('[data-voice]').add(new Option(current.readingVoice?.id === saved ? current.readingVoice.name : 'Saved voice', saved));
      }
      $('[data-voice]').value = saved;
    }
    if (!result.voices.length) say('No cloned voice found. Open “My voice needs a better read” for the recording and setup guide.');
  };

  const open = async () => {
    dialog ||= wire(studioDialog());
    dialog.showModal();
    if (!inbox) {
      await run({ action: 'inbox' }, 'Opening the studio…');
    }
  };

  const readingLine = () => {
    const beat = current?.beats.find(b => b.id === $('[data-reading-beat]').value);
    $('[data-reading-line]').textContent = beat?.line || '(This beat is silent. Choose a narrated beat.)';
  };
  const showArt = () => {
    if (!artLibrary) return;
    matchedArt = matchAdArt(artLibrary.assets, `${$('[data-field="prompt"]').value} ${$('[data-cue="visualDirection"]').value}`).slice(0, 16);
    $('[data-art-status]').textContent = `${matchedArt.length} matches from ${artLibrary.assets.length} published artworks · ${artLibrary.generatedAt || 'date unavailable'}. ${artLibrary.warning}`;
    $('[data-art-results]').innerHTML = matchedArt.map((art, n) => `<figure class="ads-scene">
      <img src="${art.uri ? GATEWAY + esc(cidOf(art.uri)) : esc(art.url)}" alt="${esc(art.label)}" loading="lazy">
      <figcaption>${esc(art.label)}</figcaption><small>${esc(art.name)} · ${esc(art.metadataStatus)}</small>
      <small>${esc(art.license)} (repository declaration; confirm artwork rights)</small>
      <div class="ads-row"><button type="button" class="ads-btn ads-ghost" data-art="${n}">Add to beat</button>
      <button type="button" class="ads-btn ads-ghost" data-palette="${n}">Use as palette</button>
      ${art.supporterLink ? `<button type="button" class="ads-btn ads-ghost" data-supporter-link="${n}">Add Supporter playback button</button>` : ''}</div></figure>`).join('');
  };
  const addContributor = (person, file) => {
    const rows = [...dialog.querySelectorAll('.ads-person')];
    let row = rows.find(row => {
      const identity = row.querySelector('[data-person="identity"]').value.toLowerCase();
      return person.wallet && identity === person.wallet.toLowerCase() || row.querySelector('[data-person="name"]').value === person.name;
    });
    if (!row) {
      if (rows.length >= MAX_AD_COLLABORATORS) throw new Error('Remove an unused collaborator before adding another');
      $('[data-people]').insertAdjacentHTML('beforeend', personRow({ ...person, files: [] }));
      row = $('[data-people]').lastElementChild;
    }
    const identity = row.querySelector('[data-person="identity"]');
    if (person.wallet && identity.value && identity.value.toLowerCase() !== person.wallet.toLowerCase()) {
      throw new Error('That name already has a different wallet. Use distinct contributor names.');
    }
    if (!identity.value && person.wallet) identity.value = person.wallet;
    if (file && ![...row.querySelectorAll('[data-file="uri"]')].some(el => el.value === file.uri)) {
      if (row.querySelectorAll('.ads-file').length >= MAX_COLLABORATOR_FILES) throw new Error('This contributor has reached the file limit');
      row.querySelector('[data-files]').insertAdjacentHTML('beforeend', fileRow(file));
    }
    refreshPeopleSelects();
    updateCredits();
    return row.querySelector('[data-person="name"]').value;
  };

  function wire(el) {
    dialog = el;
    projectArtPanel = mountProjectArt(dialog, { people: readPeople, draft: () => current, upload: uploader, busy, say,
      saveLibrary: async library => {
        current.projectArt = library;
        return act('save', 'Saving this project art library…');
      },
      applyStyle: async style => {
        $('[data-cue="visualDirection"]').value = style;
        await run({ action: 'save', id: current.id, collect: true }, 'Saving project style…', { throwOnError: true });
      },
      place: async (assets, palette, manifestUri) => {
        const empty = current.beats.filter(beat => !current.scenes.some(scene => scene.beat === beat.id && scene.role !== 'poster'));
        if (!palette && (assets.length > empty.length || current.scenes.length + assets.length > 16)) {
          throw new Error(`Select up to ${Math.min(empty.length, 16 - current.scenes.length)} images for empty beats. Existing scenes are not replaced.`);
        }
        const people = readPeople();
        for (const name of new Set(assets.map(asset => asset.name))) {
          const person = people.find(p => p.name === name);
          const needed = assets.filter(asset => asset.name === name).length + (manifestUri ? 1 : 0);
          if ((person?.files.length || 0) + needed > MAX_COLLABORATOR_FILES) {
            throw new Error(`${name} needs ${needed} free source-file slots in People, art & music. Remove unused sources or select fewer images.`);
          }
        }
        for (const [index, asset] of assets.entries()) {
          const uri = await pinProjectImage(asset, uploader());
          const by = addContributor(asset, { uri, role: asset.label.slice(0, 60) });
          if (manifestUri) addContributor(asset, { uri: manifestUri, role: 'Project art library (source manifest)' });
          if (palette) {
            const before = asUri($('[data-cue="visualSeedUri"]').value);
            $('[data-cue="visualSeedUri"]').value = uri;
            for (const scene of current.scenes) if (before && scene.uri === before && scene.kind === 'image' && scene.role !== 'poster') {
              Object.assign(scene, { uri, label: asset.label.slice(0, 60), by });
            }
          } else current.scenes.push({ uri, file: '', label: asset.label.slice(0, 60), kind: 'image', by,
            role: 'scene', beat: empty[index].id, from: 0 });
        }
        if (!await act('save', 'Saving project artwork and contributor credits…')) throw new Error('Artwork changes were not saved; keep the Studio open and retry Save');
      },
    });
    dialog.addEventListener('input', () => { dirty = true; });
    dialog.addEventListener('change', () => { dirty = true; });
    dialog.addEventListener('close', () => { closeRecorder?.(); closeRecorder = null; });
    dialog.addEventListener('click', event => {
      const help = event.target.closest('[data-help]');
      if (!help) return;
      event.preventDefault();
      const expanded = help.getAttribute('aria-expanded') !== 'true';
      help.setAttribute('aria-expanded', String(expanded));
      help.nextElementSibling.hidden = !expanded;
    });
    $('[data-close]').addEventListener('click', async () => {
      if (dirty && current && !await act('save', 'Saving before closing…')) return;
      dialog.close();
    });
    dialog.addEventListener('cancel', event => {
      if (!dirty || !current) return;
      event.preventDefault();
      $('[data-close]').click();
    });
    dialog.querySelectorAll('[data-new]').forEach(b => b.addEventListener('click', async () => {
      if (current && !await act('save', 'Saving this ad before starting another…')) return;
      await run({ action: 'new', template: 'blank', requestId: crypto.randomUUID() }, 'Starting a new ad…');
    }));
    $('[data-archive]').addEventListener('click', async () => {
      if (current && confirm(`Archive “${current.title}”? Its work and files are kept; you can restore it below.`)) await act('archive', 'Archiving without deleting…');
    });
    $('[data-archive-list]').addEventListener('click', async event => {
      const id = event.target.closest('[data-restore]')?.dataset.restore;
      if (!id) return;
      if (current && !await act('save', 'Saving this ad…')) return;
      await run({ action: 'restore', id }, 'Restoring the ad…');
    });
    $('[data-draft]').addEventListener('change', async event => {
      const id = event.target.value;
      if (current && !await act('save', 'Saving before switching ads…')) { $('[data-draft]').value = current.id; return; }
      current = inbox.drafts.find(d => d.id === id && !d.archived) || current;
      fill();
    });
    $('[data-voice]').addEventListener('focus', () => void loadVoices());
    $('[data-voice]').addEventListener('pointerdown', () => void loadVoices());
    $('[data-refresh-voices]').addEventListener('click', () => { voicesLoaded = false; void loadVoices(); });
    $('[data-add-link]').addEventListener('click', () => {
      try { appendLink(); } catch (error) { say(error.message); }
    });
    $('[data-ad-links]').addEventListener('click', event => {
      const remove = event.target.closest('[data-remove-link]');
      if (!remove) return;
      remove.closest('[data-ad-link]').remove();
      $('[data-add-link]').disabled = false;
      dirty = true;
    });
    $('[data-voice]').addEventListener('change', () => {
      const person = voiceLibrary.find(v => v.voiceId === $('[data-voice]').value)?.contributor;
      if (!person) {
        $('[data-cue="narratorBy"]').value = '';
        $('[data-cue="narratorBy"]').dataset.value = '';
        say('Choose the voice owner in Narrated by. Voice names alone do not prove who owns them.');
        return;
      }
      try { $('[data-cue="narratorBy"]').value = addContributor({ ...person, role: 'narration' }); }
      catch (error) { say(error.message); }
    });
    $('[data-cue="narrationStyle"]').addEventListener('change', event => {
      const preset = VOICE_DELIVERIES[event.target.value];
      for (const field of ['speed', 'stability', 'style']) {
        $(`[data-cue="${field}"]`).value = preset[field];
        $(`[data-cue="${field}"]`).dispatchEvent(new Event('input', { bubbles: true }));
      }
      say('Delivery applies to the next takes. Existing audio stays unchanged until you re-voice it.');
    });
    $('[data-reading-beat]').addEventListener('change', readingLine);
    for (const field of ['speed', 'stability', 'style']) $(`[data-cue="${field}"]`).addEventListener('input', event => {
      $(`[data-out="${field}"]`).textContent = field === 'speed' ? `${event.target.value}×` : event.target.value;
      if (field === 'speed') dialog.querySelectorAll('.ads-beat').forEach(card => {
        const beat = current.beats.find(b => b.id === card.dataset.beat);
        const words = spoken(beat.line), room = budget(beat.seconds, speed());
        const label = card.querySelector('[data-words]');
        label.textContent = `${words} / ${room} words`;
        label.classList.toggle('ads-over', words > room);
      });
    });
    $('[data-visual-reference]').addEventListener('error', event => { event.target.hidden = true; });
    $('[data-find-art]').addEventListener('click', async () => {
      $('[data-art-status]').textContent = 'Reading the public Base Supporter imagery catalog…';
      try { artLibrary = await loadAdArtLibrary(); showArt(); }
      catch (error) { $('[data-art-status]').textContent = error.message; }
    });
    for (const selector of ['[data-field="prompt"]', '[data-cue="visualDirection"]']) $(selector).addEventListener('input', showArt);
    $('[data-art-results]').addEventListener('click', async event => {
      const link = event.target.closest('[data-supporter-link]');
      if (link) {
        try {
          appendLink(matchedArt[Number(link.dataset.supporterLink)].supporterLink);
          await act('save', 'Saving Supporter playback button…');
        } catch (error) { say(error.message); }
        return;
      }
      const button = event.target.closest('[data-art], [data-palette]');
      if (!button) return;
      const art = matchedArt[Number(button.dataset.art ?? button.dataset.palette)];
      busy(true);
      try {
        if (!art.uri) {
          const response = await fetch(art.url, { signal: AbortSignal.timeout(30000) });
          if (!response.ok) throw new Error(`Project artwork is unavailable (${response.status})`);
          const blob = await response.blob();
          art.uri = await pin(new File([blob], new URL(art.url).pathname.split('/').at(-1), { type: blob.type }));
        }
        const by = addContributor(art, { uri: art.uri, role: art.label.slice(0, 60) });
        if ('palette' in button.dataset) $('[data-cue="visualSeedUri"]').value = art.uri;
        else {
          if (current.scenes.some(s => s.uri === art.uri && s.beat === $('[data-art-beat]').value)) { say('That image is already on this beat.'); return; }
          current.scenes.push({ uri: art.uri, file: '', label: art.label, kind: 'image', by, role: 'scene', beat: $('[data-art-beat]').value, from: 0 });
        }
        await act('save', 'Saving artwork and its contributor…');
      } catch (error) { say(error.message); } finally { busy(false); }
    });
    $('[data-platform-song]').addEventListener('change', async event => {
      if (event.target.value === '') return;
      const track = inbox.tracks[Number(event.target.value)];
      try {
        const by = addContributor({ name: track.artist, wallet: track.wallet, role: 'music' },
          { uri: `ipfs://${track.cid}`, role: `${track.name} (song)`.slice(0, 60) });
        for (const [key, value] of Object.entries({ name: track.name, artist: track.artist, cid: track.cid, by })) $(`[data-music-field="${key}"]`).value = value;
        await act('save', 'Selecting the platform song and crediting its artist…');
      } catch (error) { say(error.message); }
    });
    $('[data-cue="visualSeedUri"]').addEventListener('change', event => {
      const reference = $('[data-visual-reference]');
      reference.hidden = !event.target.value.trim();
      reference.src = `${GATEWAY}${cidOf(asUri(event.target.value))}`;
    });
    dialog.querySelectorAll('[data-cue-time]').forEach(b => b.addEventListener('click', () => {
      $(`[data-cue="${b.dataset.cueTime}"]`).value = $('[data-music-player]').currentTime.toFixed(1);
    }));

    // People and their files.
    $('[data-add-person]').addEventListener('click', () => {
      if (dialog.querySelectorAll('.ads-person').length >= MAX_AD_COLLABORATORS) { say('Up to 20 collaborators per ad.'); return; }
      $('[data-people]').insertAdjacentHTML('beforeend', personRow({ name: '', role: '', wallet: '', ens: '', files: [] }));
    });
    $('[data-people]').addEventListener('click', event => {
      const row = event.target.closest('.ads-person');
      if (event.target.closest('[data-remove-person]')) {
        const name = row.querySelector('[data-person="name"]').value;
        if (name && (current.beats.some(b => (b.pending || b.take)?.by === name) ||
            current.scenes.some(s => s.by === name || s.sourceBy === name) || $('[data-music-field="by"]').value === name)) {
          say('This person still has a song, take or scene in the ad. Remove or reassign that contribution first.'); return;
        }
        row.remove(); dirty = true; updateCredits(); refreshPeopleSelects();
      }
      else if (event.target.closest('[data-remove-file]')) event.target.closest('.ads-file').remove();
      else if (event.target.closest('[data-add-file]')) {
        if (row.querySelectorAll('.ads-file').length >= MAX_COLLABORATOR_FILES) { say(`Up to ${MAX_COLLABORATOR_FILES} files per person.`); return; }
        row.querySelector('[data-files]').insertAdjacentHTML('beforeend', fileRow({ uri: '', role: '' }));
      }
    });
    $('[data-people]').addEventListener('change', async event => {
      if (!event.target.matches('[data-person-file]')) return;
      const file = event.target.files[0];
      event.target.value = '';
      if (!file) return;
      const row = event.target.closest('.ads-person');
      busy(true);
      try {
        const uri = await pin(file);
        row.querySelector('[data-files]').insertAdjacentHTML('beforeend', fileRow({ uri, role: file.name.replace(/\.[^.]+$/, '').slice(0, 60) }));
        say(`${file.name} pinned; save to keep it.`);
      } catch (error) { say(error.message); } finally { busy(false); }
    });
    $('[data-people]').addEventListener('input', () => { updateCredits(); refreshPeopleSelects(); });
    $('[data-rolling]').addEventListener('change', updateCredits);
    for (const field of ['creditText', 'creditStyle', 'robotLogos']) $(`[data-cue="${field}"]`).addEventListener('input', updateCredits);
    $('[data-field="title"]').addEventListener('input', updateCredits);

    $('[data-weekly-brief]').addEventListener('click', () =>
      void act('weekly-brief', 'DBusker is checking this week’s public activity and drafting your ad…'));

    // Storyboard.
    dialog.querySelectorAll('[data-script]').forEach(b => b.addEventListener('click', () => {
      const lines = b.dataset.script === 'lines';
      if (!lines && current.beats.some(x => x.take) && !confirm('Draft a fresh storyboard? Beats are replaced and voiced takes are discarded; your pictures stay on their beat numbers.')) return;
      void act('script', lines ? 'DBusker is rewriting the lines to fit the pictures…' : 'DBusker is storyboarding…', { mode: b.dataset.script });
    }));
    $('[data-beats]').addEventListener('input', event => {
      const card = event.target.closest('[data-beat]');
      const field = event.target.dataset.b;
      if (!card || !field) return;
      const beat = current.beats.find(b => b.id === card.dataset.beat);
      beat[field] = ['seconds'].includes(field) ? Number(event.target.value) : event.target.value;
      if (field === 'line' || field === 'seconds') {
        readingLine();
        const words = spoken(beat.line), room = budget(beat.seconds, speed());
        const label = card.querySelector('[data-words]');
        label.textContent = `${words} / ${room} words`;
        label.classList.toggle('ads-over', words > room);
        card.querySelector('[data-voice-beat]').disabled = !beat.line.trim() || !inbox.capabilities?.voice;
      }
      if (field === 'seconds' || field === 'label' || field === 'music') timeline();
    });
    $('[data-beats]').addEventListener('click', event => {
      const card = event.target.closest('[data-beat]');
      if (!card) return;
      const beatId = card.dataset.beat;
      const index = current.beats.findIndex(b => b.id === beatId);
      const beat = current.beats[index];
      if (event.target.closest('[data-beat-remove]')) {
        if (current.beats.length === 1) { say('An ad needs at least one beat.'); return; }
        if ((beat.line || beat.take) && !confirm(`Remove beat ${index + 1}? Its pictures move to the first beat.`)) return;
        current.beats.splice(index, 1);
        void act('save', 'Removing the beat…');
      } else if (event.target.closest('[data-beat-up]') && index > 0) {
        [current.beats[index - 1], current.beats[index]] = [current.beats[index], current.beats[index - 1]];
        void act('save', 'Reordering…');
      } else if (event.target.closest('[data-take-remove]')) {
        beat.pending = null;
        void act('save', 'Removing the take…');
      } else if (event.target.closest('[data-record-beat]')) {
        if (!beat.line.trim()) { say('Choose a beat with a narration line first.'); return; }
        const narrator = $('[data-cue="narratorBy"]').value;
        if (!narrator) { say('Choose yourself in Narrated by before recording.'); return; }
        const id = current.id;
        closeRecorder = openReadingRecorder({ label: beat.label, line: beat.line, narrator, hasVoice: !!$('[data-voice]').value,
          send: async (action, clip, requestId) => {
            if (!dialog.open || current?.id !== id) throw new Error('Reopen the original ad to record a reading.');
            const saved = await run({ action: 'save', id, collect: true }, 'Saving the script and narrator…', { throwOnError: true });
            const response = await fetch(`${service()}/api/ad-studio/reading/${id}/${beatId}/${action}/${requestId}`, {
              method: 'POST', headers: { authorization: `Bearer ${saved.session}`, 'content-type': clip.type },
              body: clip, signal: AbortSignal.timeout(120_000),
            });
            const result = await response.json();
            if (!response.ok) throw new Error(result.error || `Reading request failed (${response.status})`);
            if (!dialog.open || current?.id !== id) throw new Error('The reading was saved to the original ad. Reopen it to continue.');
            current = result.draft;
            inbox = result.inbox;
            if (action === 'lock-reading') voicesLoaded = false;
            fill();
            return action === 'lock-reading' ? { pending: current.readingVoice.verificationPending } :
              { url: `${service()}${current.beats.find(b => b.id === beatId).take.url}` };
          } });
      } else if (event.target.closest('[data-voice-beat]')) {
        if (!$('[data-voice]').value) { void loadVoices(); say('Choose your cloned voice in 🎙️ Voice first.'); return; }
        void act('voice', `Voicing line ${index + 1}…`, { beatId });
      } else if (event.target.closest('[data-paint-beat]')) {
        void act('scene', `Runway is painting a scene for beat ${index + 1} (about a minute)…`, { beatId });
      } else if (event.target.closest('[data-preview-beat]')) {
        void act('preview', `Rendering a quick preview of beat ${index + 1}…`, { beatId })
          .then(r => { if (r) $('[data-preview-video]').scrollIntoView({ behavior: 'smooth', block: 'center' }); });
      }
    });
    $('[data-beats]').addEventListener('change', async event => {
      if (!event.target.matches('[data-take-file]')) return;
      const file = event.target.files[0];
      event.target.value = '';
      if (!file) return;
      if (!$('[data-cue="narratorBy"]').value) { say('Choose Narrated by before uploading a performance.'); return; }
      const beat = current.beats.find(b => b.id === event.target.closest('[data-beat]').dataset.beat);
      busy(true);
      let uri;
      try { uri = await pin(file); } catch (error) { say(error.message); return; } finally { busy(false); }
      beat.pending = { uri, by: $('[data-cue="narratorBy"]').value };
      await act('save', 'Placing your recording on the beat…');
    });
    $('[data-add-beat]').addEventListener('click', () => {
      if (current.beats.length >= inbox.maxBeats) { say(`Up to ${inbox.maxBeats} beats per ad.`); return; }
      const finale = current.beats.findIndex(b => ['finale', 'outro'].includes(b.music));
      current.beats.splice(finale < 0 ? current.beats.length : finale, 0, { id: '', label: 'New beat', seconds: 6, music: 'bed', line: '', visual: '' });
      void act('save', 'Adding a beat…');
    });
    $('[data-save]').addEventListener('click', () => void act('save', 'Saving…'));
    $('[data-voice-all]').addEventListener('click', () => {
      if (!$('[data-voice]').value) { void loadVoices(); say('Choose your cloned voice in 🎙️ Voice first.'); return; }
      void act('voice', 'Voicing every line without a take…', { beatId: 'all' });
    });

    // Scenes.
    $('[data-scenes]').addEventListener('input', event => {
      const tile = event.target.closest('[data-index]');
      const field = event.target.dataset.s;
      if (!tile || !field) return;
      current.scenes[Number(tile.dataset.index)][field] = field === 'from' ? Number(event.target.value) || 0 : event.target.value;
    });
    $('[data-scenes]').addEventListener('change', event => {
      if (['beat', 'role'].includes(event.target.dataset.s)) void act('save', 'Placing the scene…');
    });
    $('[data-scenes]').addEventListener('click', event => {
      const index = Number(event.target.closest('[data-index]')?.dataset.index);
      const scene = current.scenes[index];
      if (event.target.closest('[data-scene-remove]')) {
        if (scene.file && !confirm('Remove this studio scene? Its credits are already spent.')) return;
        current.scenes.splice(index, 1);
        void act('save', 'Removing the scene…');
      } else if (event.target.closest('[data-animate]')) {
        const beat = current.beats.find(b => b.id === scene.beat);
        const seconds = Math.min(10, Math.max(2, Math.round(beat?.seconds || 5)));
        const cost = seconds * (inbox.costs?.creditsPerVideoSecond || 5);
        if (!confirm(`Animate this still into ${seconds} s of motion? About ${cost} Runway credits (~$${(cost / 100).toFixed(2)}).`)) return;
        void act('animate', 'Runway is bringing the still to life (a few minutes)…', { file: scene.file, seconds });
      }
    });
    const addScene = (scene, message) => {
      const finale = current.beats.find(b => b.music === 'finale');
      current.scenes.push({ file: '', label: '', notes: '', role: 'scene', by: '', from: 0,
        beat: (scene.kind === 'image' && finale ? finale : current.beats[0]).id, ...scene });
      return act('save', message);
    };
    $('[data-scene-add]').addEventListener('click', () => {
      const uri = asUri($('[data-scene-uri]').value);
      if (!uri) { say('Paste the CID of a picture or recording.'); return; }
      void addScene({ uri, kind: $('[data-scene-kind]').value }, 'Adding the scene…').then(r => { if (r) $('[data-scene-uri]').value = ''; });
    });
    $('[data-seed-ads]').addEventListener('click', event => {
      const cid = event.target.closest('[data-seed]')?.dataset.seed;
      const seed = cid && inbox.seeds.find(s => s.cid === cid);
      if (seed) void addScene({ uri: `ipfs://${cid}`, kind: 'video', label: seed.name.slice(0, 60) }, 'Adding the earlier DVert…');
    });
    $('[data-scene-file]').addEventListener('change', async event => {
      const file = event.target.files[0];
      event.target.value = '';
      if (!file) return;
      busy(true);
      let uri;
      try { uri = await pin(file); } catch (error) { say(error.message); return; } finally { busy(false); }
      await addScene({ uri, kind: file.type.startsWith('video/') ? 'video' : 'image', label: file.name.replace(/\.[^.]+$/, '').slice(0, 60),
        by: $('[data-cue="narratorBy"]').value }, 'Adding the scene…');
    });
    $('[data-poster]').addEventListener('click', () => void act('poster', 'Bringing in this week’s poster…'));

    // Cut and mint.
    for (const [selector, action, player, message] of [
      ['[data-canopy-sample]', 'canopy-sample', '[data-preview-video]', 'Preparing one framed demo with your locked voice…'],
      ['[data-canopy-cut]', 'canopy-cut', '[data-cut]', 'Voicing the remaining scripted lines and rendering the complete ad…'],
    ]) $(selector).addEventListener('click', async () => {
      const result = await act(action, message);
      if (result) $(player).scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
    $('[data-preview]').addEventListener('click', () => void act('preview', 'Rendering a quick low-res preview…'));
    $('[data-render]').addEventListener('click', () => void act('render', 'Rendering the final cut (a few minutes)…'));
    const creditedFiles = async stemUri => {
      const people = normalizeAdCredits({ collaborators: current.collaborators, rolling: current.rollingCredits });
      const give = (name, uri, role) => {
        const person = people.collaborators.find(p => p.name === name);
        if (!uri) return;
        if (!person) throw new Error(`Credit “${name || 'the source owner'}” in People, art & music before submitting`);
        person.files ||= [];
        if (!person.files.some(f => f.uri === uri)) {
          if (person.files.length >= MAX_COLLABORATOR_FILES) throw new Error(`${person.name} has more than ${MAX_COLLABORATOR_FILES} source files. Remove unused sources before submitting.`);
          person.files.push({ uri, role: role.slice(0, 60) });
        }
      };
      const narrators = new Set(current.beats.filter(b => b.take).map(b => b.take.by));
      for (const beat of current.beats) {
        const take = beat.take;
        if (!take) continue;
        if (take.contributor && !people.collaborators.some(p => p.name === take.by)) people.collaborators.push({ ...take.contributor, files: [] });
        const owner = people.collaborators.find(p => p.name === take.by);
        if (take.contributor && (String(take.contributor.wallet || '').toLowerCase() !== String(owner?.wallet || '').toLowerCase() ||
            String(take.contributor.ens || '').toLowerCase() !== String(owner?.ens || '').toLowerCase())) {
          throw new Error(`The take on “${beat.label}” belongs to ${take.by}'s saved identity. Restore that wallet/ENS or replace the take before submitting.`);
        }
        const uri = take.uri || await uploader()(await fetchFile(take.url, `voice-${beat.id}.mp3`, 'audio/mpeg'));
        give(take.by, uri, `narration: ${beat.label}`);
      }
      if (narrators.size === 1) give([...narrators][0], stemUri, 'narration mix');
      if (current.music) give(current.music.by, `ipfs://${current.music.cid}`, `${current.music.name} (song)`);
      for (const scene of current.scenes) {
        if (scene.uri) give(scene.by, scene.uri, scene.label || scene.kind);
        else if (scene.file && scene.by && people.collaborators.some(p => p.name === scene.by)) {
          const type = scene.kind === 'video' ? 'video/mp4' : /\.jpg$/.test(scene.file) ? 'image/jpeg' : 'image/png';
          give(scene.by, await uploader()(await fetchFile(scene.url, scene.file, type)), scene.label || scene.kind);
        }
        if (scene.sourceUri && scene.sourceBy) give(scene.sourceBy, scene.sourceUri, 'Runway reference artwork');
      }
      return normalizeAdCredits(people);
    };
    const submitCut = async (file, label, stem = null) => {
      busy(true);
      try {
        say('Pinning the finished advert…');
        const uri = await uploader()(file);
        let stemUri = '';
        if (stem) { say('Pinning the narration stem…'); stemUri = await uploader()(stem); }
        const adCredits = await creditedFiles(stemUri);
        const result = await submitMediaForApproval({ serviceUrl: service(), signer: window._wallet.signer,
          address: window._wallet.address, origin: location.origin,
          media: { title: current.title, artist: current.collaborators.map(p => p.name).join(' & ').slice(0, 80) || 'DVert Studio',
            ipfsCid: cidOf(uri), filename: file.name, mediaType: 'video/mp4',
            recipient: window._wallet.address, isDevertAd: true, adCredits, adLinks: current.adLinks || [] } });
        say(`${label} submitted to the owner mint queue (${result.status}). Every collaborator’s files and credits travel with it.`);
      } catch (error) { say(error.message); }
      finally { busy(false); }
    };
    const fetchFile = async (url, name, type) => {
      const response = await fetch(`${service()}${url}`);
      if (!response.ok) throw new Error(`The rendered file is unavailable (${response.status})`);
      return new File([await response.blob()], name, { type });
    };
    $('[data-submit-render]').addEventListener('click', async () => {
      if (dirty && !await act('save', 'Saving the latest credits and direction…')) return;
      if (!current.render || current.render.stale) { say('Render the latest cut first.'); return; }
      const base = current.title.replace(/[^\w-]+/g, '_').slice(0, 50) || 'dvert';
      busy(true);
      let cut, stem = null;
      try {
        say('Fetching the rendered cut…');
        cut = await fetchFile(current.render.url, `${base}.mp4`, 'video/mp4');
        if (current.render.stemUrl) stem = await fetchFile(current.render.stemUrl, `${base}_narration.m4a`, 'audio/mp4');
      } catch (error) { say(error.message); return; }
      finally { busy(false); }
      await submitCut(cut, 'The rendered cut', stem);
    });
    $('[data-submit]').addEventListener('click', async () => {
      const file = $('[data-final]').files[0];
      if (!file || !/\.mp4$/i.test(file.name) || file.size > MAX_UPLOAD) { say('Choose a finished MP4 no larger than 250 MB.'); return; }
      const saved = await act('save', 'Saving final credits…');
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
