import { mountStudioPass } from './ad-studio-pass.mjs?v=20261219-remix';
import { adCreditText, CREDIT_STYLES, normalizeAdCredits, usedAdRobots, usedVoiceGrants, MAX_AD_COLLABORATORS, MAX_AD_SOURCE_FILES, MAX_COLLABORATOR_FILES } from './ad-credits.mjs?v=20261222-art-drift';
import { CHARACTER_TRAITS, VOICE_DELIVERIES, VOICE_READING } from './ad-voice-guide.mjs?v=20261220-polish';
import { openReadingRecorder } from './ad-reading-recorder.mjs?v=20261219-sample';
import { CANOPY_DEMO, CANOPY_FOREST, firstVoiceSampleBeat, needsLockedTake, keepsRecording } from './ad-canopy-cut.mjs?v=20261219-remix';
import { morphArt, motionOrigin, moveCredits, plannedSeconds, remixPath } from './ad-motion-plan.mjs?v=20261224-kling4';
import { loadAdArtLibrary, matchAdArt } from './ad-art-library.mjs';
import { mountProjectArt, pinProjectImage } from './ad-project-art-ui.mjs?v=20261219-library-reuse';
import { MAX_AD_LINKS, normalizeAdLinks } from './ad-links.mjs';
import { findSiteIcon, imageLoads } from './site-favicon.mjs';
import { createBrowserIpfsUploader } from './ipfs-upload.js?v=20261015-mime-sniff';
import { submitMediaForApproval } from './mint-submission.js?v=20261217-agency';
import { describeAdSale, evenShares, normalizeAdSale } from './ad-sale.mjs?v=20261217-agency';
import { adKitText, adSaleUrl, dreachAdvert, DREACH_BANNER_URL, DREACH_WIDGET_URL, mountDReachHost, reloadDReach } from './ad-promote.mjs?v=20261221-outreach-reload';
import { DEVERT_BROWSER_ABI, DEVERT_USDC_ABI, DEVERT_USDC_ADDRESS, purchaseDevertCampaign } from './devert-tab.mjs?v=20261107-review';
import { adjustBoundary, captureFilmstrip, drawTimeline, quietSpans, timelineSecondAt } from './ad-studio-timeline.mjs?v=20261222-av-timeline';

const GATEWAY = 'https://gateway.pinata.cloud/ipfs/';
const SESSION_KEY = 'decent-ad-studio-session';
const MAX_UPLOAD = 250 * 1024 * 1024;
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const service = () => (window.DecentConfig?.ipfsUploadServiceUrl || '').replace(/\/$/, '');
const cidOf = uri => String(uri || '').replace(/^ipfs:\/\//, '');
const asUri = value => { const v = String(value || '').trim(); return v && !v.startsWith('ipfs://') ? `ipfs://${v}` : v; };
const spoken = line => (String(line || '').replace(/\[pause\s+[\d.]+\]/gi, ' ').match(/[\p{L}\p{N}'’]+/gu) || []).length;
const budget = (seconds, speed) => Math.max(0, Math.floor((seconds - 1.2) * 2.4 * speed));
const sentences = line => String(line || '').trim().split(/(?<=[.!?…])\s+/u).filter(Boolean);
/** A kept recording plays as recorded, and a voiced take stretches its beat, so only an unvoiced line can run over. */
const lineMeter = (beat, rate) => {
  const long = beat.line.length > 400, near = beat.line.length >= 360;
  if (keepsRecording(beat)) {
    return { text: `🔒 ${beat.original?.original ? 'Original recording' : 'Kept take'} · ${beat.take?.seconds ?? beat.seconds} s`, over: long, near };
  }
  const words = spoken(beat.line), room = budget(beat.seconds, rate);
  return { text: `${beat.line.length}/400 chars · about ${Math.ceil(words / (2.4 * rate) + 1.2)} s · ${words}/${room} words at ${rate}×`,
    over: long || words > room && !beat.take?.seconds, near };
};
const showMeter = (label, beat, rate) => {
  const meter = lineMeter(beat, rate);
  label.textContent = meter.text;
  label.classList.toggle('ads-over', meter.over);
  label.classList.toggle('ads-near-limit', !meter.over && meter.near);
};
const shortWallet = address => `${esc(address.slice(0, 6))}${Array.from({ length: 4 }, () =>
  '<img src="img/Ens_Eth_Breathe.png" alt="" aria-hidden="true">').join('')}${esc(address.slice(-4))}`;
const SOUND = { birds: '🌿 source loop', bed: '🎙️ loop under voice', finale: '🎵 song finale', outro: '🌙 loop to dark' };
const LONG = ['render', 'preview', 'scene', 'scene-repaint', 'scene-resume', 'scene-batch', 'animate', 'voice', 'script',
  'sample', 'voice-rest', 'cut', 'motion', 'pin', 'remix', 'retry-stems', 'remix-path', 'design-voice'];
const RUNWAY_ACTIONS = ['scene', 'scene-resume', 'scene-repaint', 'scene-batch', 'animate', 'motion', 'remix-path'];
const paintedCount = batch => `${batch.completed - batch.errors.length}/${batch.total} painted`;
const PLAYBOOK = 'https://github.com/TheJollyLaMa/DecentBusking/blob/main/docs/DVERT-STUDIO.md';
const STEPS = [
  ['direct', '🎬', 'Direct'], ['people', '🤝', 'People, art & music'], ['voice', '🎙️', 'Voice'], ['board', '🗺️', 'Storyboard'],
  ['scenes', '🎨', 'Scenes & motion'], ['cut', '🎞️', 'Preview & render'], ['mint', '🪙', 'Mint queue'], ['promote', '📣', 'Promote'],
];
// What each step needs before it opens: [readiness key, step that provides it, what to do there].
const NEEDS = {
  people: [['direction', 'direct', 'Give the ad a title and a director’s prompt']],
  voice: [['people', 'people', 'Credit at least one person; the narrator must be credited']],
  board: [['direction', 'direct', 'Write the director’s prompt; the storyboard is drafted from it']],
  scenes: [['lines', 'board', 'Draft the storyboard so pictures have beats to sit on']],
  cut: [['lines', 'board', 'Write at least one narrated line']],
  mint: [['cut', 'cut', 'Render a final cut that includes your latest changes']],
  promote: [['minted', 'mint', 'Submit the cut; it opens once the owner has minted it']],
};
const singleCid = uri => /^ipfs:\/\/[^/?#]+$/.test(uri || '');

export function adStudioMessage({ address, origin, issuedAt }) {
  return ['DecentBusking DVert ad studio', `Wallet: ${address.toLowerCase()}`,
    `Origin: ${origin}`, `Issued At: ${issuedAt}`].join('\n');
}

async function studioCommand(command, silent = false) {
  const wallet = window._wallet;
  if (!wallet?.signer || !wallet.address) throw new Error('Connect your wallet first');
  if (!service()) throw new Error('The Render worker URL is not configured');
  const address = wallet.address.toLowerCase();
  const key = `${SESSION_KEY}:${address}`;
  const guard = () => {
    if (window._wallet?.address?.toLowerCase() !== address) throw new Error('Wallet changed. Reopen Studio for the connected account.');
  };
  const post = body => fetch(`${service()}/api/ad-studio`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ...command, ...body }),
    signal: AbortSignal.timeout(LONG.includes(command.action) ? 15 * 60_000 : 120_000) });
  let response = sessionStorage.getItem(key) ? await post({ session: sessionStorage.getItem(key) }) : null;
  if (!response || response.status === 401) {
    sessionStorage.removeItem(key);
    if (silent) throw new Error('Studio session expired. Retry save to sign in again.');
    guard();
    const issuedAt = new Date().toISOString();
    const signature = await wallet.signer.signMessage(adStudioMessage({ address: wallet.address, origin: location.origin, issuedAt }));
    guard();
    response = await post({ address: wallet.address, issuedAt, signature });
  }
  const result = await response.json().catch(() => null);
  guard();
  if (!response.ok) throw new Error(result?.error || `Studio request failed (${response.status})`);
  if (!result?.inbox || !Array.isArray(result.inbox.drafts)) throw new Error('Incomplete Studio response. Reopen to check saved work before retrying.');
  if (result.session) sessionStorage.setItem(key, result.session);
  return result;
}

export async function studioAccess(wallet, fetchImpl = fetch, fresh = false) {
  if (!service() || !/^0x[0-9a-f]{40}$/i.test(wallet || '')) throw new Error('Connect a wallet and check the Studio worker connection.');
  const response = await fetchImpl(`${service()}/api/ad-studio/access?wallet=${wallet.toLowerCase()}${fresh ? '&fresh=1' : ''}`,
    { signal: AbortSignal.timeout(15_000), cache: 'no-store' });
  const result = await response.json();
  if (!response.ok || typeof result.member !== 'boolean' || fresh && result.fresh !== true) {
    throw new Error(result.error || 'The Studio pass check is unavailable. Check again before buying.');
  }
  return result.member;
}

const i = text => `<span class="ads-help"><button type="button" class="ads-i" data-help aria-label="More information" aria-expanded="false">ⓘ</button><span class="ads-help-text" role="note" hidden>${esc(text)}</span></span>`;

function studioDialog() {
  const dialog = document.createElement('dialog');
  dialog.id = 'ad-studio';
  dialog.className = 'ad-studio';
  dialog.setAttribute('aria-labelledby', 'ad-studio-title');
  dialog.innerHTML = `  <div class="ads-head">
    <h2 id="ad-studio-title">🎬 DVert Ad Studio</h2>
    <select data-draft aria-label="Ad draft"></select>
    <button type="button" class="ads-close" data-close aria-label="Close studio">✕</button>
  </div>
  <div class="ads-quick-actions" aria-label="Studio shortcuts">
    <button type="button" class="ads-btn ads-ghost" data-new="blank">＋ New ad</button>
    <details class="ads-weekly-menu" data-remix-menu><summary class="ads-btn ads-ghost">🔁 Remix an ad</summary>
      <div class="ads-weekly ads-remix-picker">
        <p class="ads-meta">New draft · ElevenLabs transcribes the audio and separates the background. Uses AI credits. No Runway spend.</p>
        <label>DMTv ending · keep takes &amp; art from<select data-ending></select></label>
        <button type="button" class="ads-btn" data-remix-dmtv>❄ Prepare DMTv #194</button>
        <label>Past or minted ad<select data-remix-select></select></label>
        <label>Or paste a video CID<input data-remix-cid maxlength="170" placeholder="ipfs://…"></label>
        <button type="button" class="ads-btn" data-remix-go>Transcribe &amp; remix</button>
      </div>
    </details>
    <button type="button" class="ads-btn ads-ghost" data-copy title="Start the next ad from this one: people, voice, song, art, beats and backdrop come along; renders and spend start fresh">⧉ Copy as next ad</button>
    <details class="ads-weekly-menu"><summary class="ads-btn ads-ghost">💬 What’s new this week?</summary>
      <div class="ads-weekly">
        <label>What should we announce? <span class="ads-meta">Optional direction; DBusker also checks this week’s public activity.</span>
          <textarea data-weekly-note rows="2" maxlength="800" placeholder="A new creator, a project milestone, a campaign, or a call to action…"></textarea></label>
        <button type="button" class="ads-btn" data-weekly-brief>✨ Draft this week’s ad with DBusker</button>
        <div class="ads-weekly-evidence" data-weekly-evidence hidden></div>
      </div>
    </details>
    <button type="button" class="ads-btn ads-ghost" data-archive>Archive</button>
    <details class="ads-weekly-menu"><summary class="ads-btn ads-ghost">📖 Playbook</summary>
      <div class="ads-weekly"><ol data-playbook></ol><a href="${PLAYBOOK}" target="_blank" rel="noopener noreferrer">Full production guide ↗</a></div></details>
  </div>
    <p class="ads-meta ads-draft-notice" data-draft-notice></p>
  <div class="ads-save-state" role="status"><span data-save-status>Changes save automatically.</span>
    <button type="button" class="ads-btn ads-ghost" data-save-retry hidden>↻ Retry save</button></div>
    <details class="ads-archive" data-archives hidden><summary>Archived ads</summary><div data-archive-list></div></details>
    <ol class="ads-road" aria-label="Steps">${STEPS.map(([id, icon, label], n) =>
      `<li data-road="${id}"><a data-jump="${id}" href="#ads-${id}"><span>${icon}</span><small>${n + 1} · ${label}</small><em data-road-state></em></a></li>`).join('')}</ol>
    <div class="ads-body" data-body hidden>
      <section class="ads-card" id="ads-direct">
        <h3>🎬 Direct ${i('Tell DBusker the whole idea, like you would tell an editor: the story, the feeling, the order of things, the call to action. The storyboard is drafted from this.')}</h3>
        <p class="ads-how">Name the ad, say what it announces, and add the buttons viewers can click while it plays.</p>
        <label>Title<input data-field="title" maxlength="60"></label>
        <label>Director’s prompt<textarea data-field="prompt" rows="9" maxlength="2000" placeholder="What happens, in order: how it opens, what is on screen, what the narrator says, how the music moves, how it ends."></textarea></label>
        <label class="ads-inline-label"><span>Target length ${i('Optional. DBusker storyboards beats adding up to about this many seconds. Every DVert can be at most 120 seconds. Leave blank to let the story decide.')}</span>
          <span class="ads-row"><input data-cue="targetSeconds" type="number" min="15" max="120" step="5" placeholder="any" aria-label="Target length in seconds"> seconds</span></label>
        <h4>Playback buttons ${i('Websites and project Supporter tokens appear beside the separate purchase icon for the playing DVert in DBusk and DMTv. A purchase requires an active listing. The Studio finds each website’s own icon; paste an HTTPS icon when it finds none. Find public Supporter art in People, art & music to add a token button without using its art in the video. These are player controls, not part of the MP4.')}</h4>
        <div data-ad-links></div>
        <button type="button" class="ads-btn ads-ghost" data-add-link>＋ Website</button>
      </section>
      <section class="ads-card" id="ads-people">
        <h3>🤝 People, art &amp; music ${i('Name each contributor and attach their sources. Credits and contribution terms travel with the DVert. Terms record an agreement; they do not pay fees, split royalties or transfer copyright.')}</h3>
        <p class="ads-how">① Credit your team. ② Bring in project art. ③ Add a song if you want one.</p>
        <h4>👥 Who made it</h4>
        <div class="ads-people" data-people></div>
        <div class="ads-row"><button type="button" class="ads-btn ads-ghost" data-add-person>＋ Person</button>
          <label class="ads-check"><input type="checkbox" data-rolling> Rolling credits along the bottom</label></div>
        <div class="ads-cues" data-credit-tools hidden>
          <label>Credits text ${i('Blank uses everyone above and the AI tools actually used. With no people yet, it shows the ad title and DVert Studio. Custom text changes the credits shown in the video, not the saved contributor records. Put • between credits; “role: name” shows the role above the name.')}
            <textarea data-cue="creditText" rows="2" maxlength="600"></textarea></label>
          <label>Credits style ${i('From the finale on (in a remix with no finale, once the original part ends), each credit appears as its own title card, so none is cut off. A person’s card shows while their own work is on screen, and the ElevenLabs and Runway cards keep off pictures a person made. Readable: plain white. Flourish: bold lettering lit by the scene behind it. Wild and Untamed: vine lettering lit by the scene, swaying more. Cosmic drift: smaller vine letters that glow, split and shift colour as they drift, best read when paused. New paintings also ask Runway for matching lettering (may be imperfect; never for Readable or Cosmic drift).')}
            <select data-cue="creditStyle">${Object.entries(CREDIT_STYLES).map(([k, v]) => `<option value="${k}">${v.label}</option>`).join('')}</select></label>
        </div>
        <div class="ads-credit-preview" data-credit-preview aria-label="Credit strip preview" hidden><span></span></div>
        <label class="ads-check"><input type="checkbox" data-cue="robotLogos" checked> Include logos for AI tools used</label>
        <div class="ads-robot-logos" data-robot-logos></div>
        <p class="ads-meta">Robot acknowledgement is not endorsement or an earning share. Contributor fees and royalties are not paid by this panel.</p>
        <section data-project-art></section>
        <label><span>Look &amp; feel for painted scenes and motion ${i('Runway uses this direction for painted scenes and the moving backdrop. An image on the beat is its reference; otherwise it uses the palette below. This does not restyle existing videos.')}</span>
          <textarea data-cue="visualDirection" rows="3" maxlength="1500" placeholder="Deep indigo, warm highlights, slow camera drift. Keep the logo sharp and centered; keep motion behind it."></textarea></label>
        <div class="ads-row"><label>Default palette CID<input data-cue="visualSeedUri" maxlength="170" placeholder="ipfs://CID"></label>
          <img data-visual-reference class="ads-reference" alt="Reference art" hidden></div>
        <p class="ads-meta">The palette is the backdrop for screen recordings when there is no moving backdrop. Credit its artist above.</p>
        <details><summary>🌐 More public Supporter art ${i('Matches prompt words to public Base Supporter artwork and project tags. Suggestions are not a copyright license. Nothing is generated or charged until you choose a scene action.')}</summary>
          <button type="button" class="ads-btn ads-ghost" data-find-art>Find matching project art</button>
          <label>Place selected artwork on<select data-art-beat></select></label>
          <p class="ads-meta" data-art-status></p><div class="ads-scenes" data-art-results></div>
        </details>
        <h4>🎵 Song ${i('No song? Leave it empty — the ad renders over silence.')}</h4>
        <label>From the platform<select data-platform-song><option value="">Choose a minted track…</option></select></label>
        <div class="ads-cues">
          <label>Song title<input data-music-field="name" maxlength="120"></label>
          <label>Artist<input data-music-field="artist" maxlength="80"></label>
          <label>File belongs to<select data-music-field="by" data-people-select></select></label>
          <label>Song CID<input data-music-field="cid" maxlength="170" placeholder="ipfs://CID"></label>
          <label>Or upload it<input type="file" data-music-file accept="audio/*,video/*"></label>
          <button type="button" class="ads-btn ads-ghost" data-music-clear hidden>✕ Clear song</button>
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
        <p class="ads-how">Choose a voice, design a character or record once. Original takes stay locked until you choose Re-voice.</p>
        <div class="ads-cues">
          <label>Saved voice<select data-voice><option value="">Choose a voice…</option></select></label>
          <label>Narrated by<select data-cue="narratorBy" data-people-select></select></label>
          <label>Delivery<select data-cue="narrationStyle">${Object.entries(VOICE_DELIVERIES).map(([key, value]) => `<option value="${key}">${value.label}</option>`).join('')}</select></label>
          <label>Pace <output data-out="speed"></output><input data-cue="speed" type="range" min="0.7" max="1.2" step="0.05"></label>
          <label>Steadiness <output data-out="stability"></output><input data-cue="stability" type="range" min="0" max="1" step="0.05"></label>
          <label>Expression <output data-out="style"></output><input data-cue="style" type="range" min="0" max="1" step="0.05"></label>
        </div>
        <div class="ads-row">
          <button type="button" class="ads-btn ads-ghost" data-refresh-voices>Refresh voices</button>
          <button type="button" class="ads-btn" data-sample-mic>🎤 Record a voice sample</button>
          <button type="button" class="ads-btn" data-voice-sample>① Hear one beat</button>
          <button type="button" class="ads-btn" data-voice-rest hidden>② Voice the rest</button>
        </div>
        <p class="ads-meta" data-voice-summary></p>
        <div class="ads-cues" data-audition hidden></div>
        <div class="ads-row" data-voice-mode hidden>
          <button type="button" class="ads-btn ads-ghost" data-keep-all>🔒 Keep originals</button>
          <button type="button" class="ads-btn ads-ghost" data-revoice-all>🎙 One voice throughout</button>
          ${i('Marks which takes to voice. Nothing is generated until you press a voice action. For just one section use its Keep original / Re-voice switch in Storyboard.')}
        </div>
        <fieldset data-design><legend>✨ Design a character ${i('Choose original traits, not a real person. Three short ElevenLabs previews use credits. Saving one makes it available in your voice library.')}</legend>
          <div class="ads-cues">${Object.entries(CHARACTER_TRAITS).map(([key, values]) =>
            `<label>${key[0].toUpperCase() + key.slice(1)}<select data-trait="${key}">${values.map(v => `<option>${esc(v)}</option>`).join('')}</select></label>`).join('')}</div>
          <button type="button" class="ads-btn" data-design-go>✨ Design 3 previews · ElevenLabs</button>
          <div data-design-results hidden>
            <p class="ads-meta" data-design-traits></p>
            <label>Name your voice<input data-design-name maxlength="80" placeholder="Midnight storyteller"></label>
            <div class="ads-cues" data-design-choices></div>
          </div>
        </fieldset>
        <details data-source-voice hidden><summary>🎙 Voice from this ad · permission required</summary>
          <p class="ads-meta">Keep authentic recordings without copying a voice. Matching needs your own credited voice or admin-reviewed written permission from the speaker or rights holder. These details travel with the mint. Never link a private document.</p>
          <div class="ads-cues">
            <label>Original speaker<select data-source-speaker></select></label>
            <label>Permission<select data-permission-kind><option value="">Not granted</option><option value="self">My credited voice</option><option value="written">Reviewed written permission</option></select></label>
            <label>Granted by<input data-grantor maxlength="80"></label>
            <label>Granted on<input data-grant-date type="date"></label>
            <label>Scope<select data-grant-scope><option value="ad">Only this ad</option><option value="series">Series from this source</option></select></label>
            <label>Public permission link<input data-grant-link maxlength="512" placeholder="https:// or ipfs://"></label>
          </div>
          <label class="ads-check"><input type="checkbox" data-grant-confirm>I own this voice or have verified permission for this use.</label>
          <button type="button" class="ads-btn" data-match-speaker disabled>Use authorized speaker</button>
        </details>
        <label>Reading direction for DBusker<input data-cue="deliveryNote" maxlength="400" placeholder="Leave room for the click. Sound curious, not salesy."></label>
        <details class="ads-reading"><summary>ⓘ Recording and delivery</summary>
          <p>For a reusable voice, read 1–2 minutes in a quiet room. Lock creates your voice in ElevenLabs. To keep a performance’s timing, record a line in Storyboard and choose Re-voice. Delivery only affects new takes.</p>
          <label>Practice this beat<select data-reading-beat></select></label>
          <blockquote data-reading-line></blockquote>
          <details><summary>Reusable library reading (about 1–2 minutes)</summary><p class="ads-reading-script">${esc(VOICE_READING)}</p></details>
          <a href="https://elevenlabs.io/docs/eleven-creative/voices/voice-cloning/instant-voice-cloning" target="_blank" rel="noopener noreferrer">Recording quality guide</a>
        </details>
      </section>
      <section class="ads-card" id="ads-board">
        <h3>🗺️ Storyboard ${i('Beats play in order. Each has a length, a sound, one narration line and the pictures under it. A beat grows if its voiced line runs long.')}</h3>
        <p class="ads-how">✨ Draft beats from your prompt, edit the lines, then voice them (🎙️ one at a time, or all at once below).</p>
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
        <h3>🎨 Scenes &amp; motion ${i('Pictures and recordings are placed on beats. A recording continues across consecutive beats unless a start offset is set. Posters fade into a faint background layer.')}</h3>
        <p class="ads-how">Put a picture or recording on each beat. Tick 🖥 on screen recordings so they melt into the backdrop. Optionally film a moving backdrop below.</p>
        <div class="ads-quick" data-remix-tools hidden>
          <h4>❄ Continue the original ${i('Each new still shows the falling particles crystallizing into pieces of your project art. Every move then studies that art (Kling 4.0 reference images), so it keeps taking shape and melting back into the motion instead of sitting on top as a picture. Stills painted before this are repainted once, keeping their adjustment notes.')}</h4>
          <div class="ads-row"><img data-first-frame class="ads-reference" alt="Original first frame">→<img data-last-frame class="ads-reference" alt="Original last frame">
            <label>Picture<select data-whole><option value="keep">Keep footage · move from the last frame</option><option value="whole">Morph the whole picture</option></select></label>
            <label class="ads-check"><input type="checkbox" data-extend>Extend background sound</label></div>
          <audio data-atmosphere controls preload="none" hidden></audio>
          <p class="ads-meta" data-stems-status></p>
          <button type="button" class="ads-btn ads-ghost" data-retry-stems hidden>↻ Separate background only · ElevenLabs</button>
          <p data-remix-plan></p>
          <button type="button" class="ads-btn" data-remix-render>🎬 Paint, film &amp; render</button>
        </div>
        <div class="ads-row" data-video-recovery hidden><span role="status" data-video-progress></span>
          <button type="button" class="ads-btn" data-resume-video>↻ Resume video</button></div>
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
        <div class="ads-row"><button type="button" class="ads-btn" data-paint-missing>🎨 Paint missing scenes</button>
          <small class="ads-meta" data-scene-batch-status role="status"></small></div>
        <label class="ads-check"><input type="checkbox" data-cue="artDrift"> ✨ Also float our art on top ${i('Optional overlay, free (no AI credits). The pieces of project art each painted beat was shaped around also drift through that beat as themselves, as gently turning cards in the outer thirds. Off by default: remix moves already grow the art out of the scene. Kept original beats stay as they were.')}</label>
        <div class="ads-motion" data-motion>
          <h4>🌿 Moving backdrop ${i('Runway (Kling) films one slow camera move from each image to the next, using both images as its first and last frames. The moves are stitched into one backdrop that plays across the whole ad: behind 🖥 screen recordings (their edges and dark backgrounds blend in) and on the opening, finale and closing beats that have no picture. A still whose image is on the camera path comes alive: the backdrop plays on its beat instead. Images must be pinned single files with a credited artist.')}</h4>
          <p class="ads-how">① Click images in the order the camera should travel. Start with your opening picture and end with your finale picture to bring them to life. ② Choose seconds per move. ③ 🎬 Film the moves. Paid moves are kept; changing the order only films new pairs.</p>
          <div class="ads-motion-pick" data-motion-pick></div>
          <ol class="ads-motion-seeds" data-motion-seeds></ol>
          <div class="ads-row">
            <label class="ads-inline">Seconds per move <input data-motion-seconds type="number" min="3" max="15" step="1" value="8"></label>
            <input data-motion-note maxlength="400" placeholder="Camera direction, e.g. drift slowly up through the leaves" aria-label="Camera direction">
          </div>
          <p class="ads-meta" data-motion-cost></p>
          <div class="ads-row"><button type="button" class="ads-btn" data-motion-go>🎬 Film the moves</button>
            <button type="button" class="ads-btn ads-ghost" data-motion-clear>✕ Remove backdrop</button></div>
          <div class="ads-motion-segments" data-motion-segments></div>
          <video data-motion-video controls muted playsinline preload="metadata" hidden></video>
        </div>
      </section>
      <section class="ads-card" id="ads-cut">
        <h3>🎞️ Preview &amp; render ${i('Spot-check one beat (👀 on its card) or the whole ad in low resolution first; previews cost no AI credits. Render the final cut when it feels right. Each new final cut keeps the earlier ones below, so a revision never loses a version you liked.')}</h3>
        <p class="ads-how">Preview, render, watch, note what to change, render again. Earlier cuts stay below.</p>
        <div class="ads-quick" data-quick hidden>
          <h4>⚡ One-voice cut</h4>
          <p data-quick-summary></p>
          <div class="ads-row"><button type="button" class="ads-btn" data-quick-sample>① Hear one beat</button>
            <button type="button" class="ads-btn" data-quick-cut>② Voice the rest &amp; render the ad</button></div>
          <div class="ads-cues" data-audition hidden></div>
          <small class="ads-meta">Only selected lines are voiced. ElevenLabs charges for new lines; no Runway spend. Nothing is minted or published.</small>
        </div>
        <div class="ads-row"><button type="button" class="ads-btn ads-ghost" data-preview>👀 Build the free audio/video timeline preview</button>
          <button type="button" class="ads-btn ads-ghost" data-timeline-zoom-out aria-label="Zoom out timeline">−</button>
          <button type="button" class="ads-btn ads-ghost" data-timeline-zoom-in aria-label="Zoom in timeline">＋</button>
          <output data-timeline-zoom>100%</output></div>
        <video data-preview-video controls playsinline preload="metadata" hidden></video>
        <p class="ads-meta" data-preview-meta></p>
        <div class="ads-timeline-editor">
          <div class="ads-timeline-scroll" data-timeline-scroll tabindex="0" aria-label="Scrollable video and audio timeline">
            <canvas data-timeline-canvas role="img" aria-label="Storyboard picture track and mixed-audio waveform; drag an editable beat boundary to adjust timing."></canvas>
          </div>
          <p class="ads-meta" data-timeline-status aria-live="polite">A free preview shows the actual picture and mixed audio. Drag a gold boundary or use the half-second controls below.</p>
          <div class="ads-timeline-boundaries" data-timeline-boundaries></div>
          <div class="ads-timeline-quiet" data-timeline-quiet hidden></div>
        </div>
        <label><span>📝 Notes for this version ${i('What you changed or want to check. The note is saved with the next final cut, so the history below says what each version tried.')}</span>
          <textarea data-field="revision" rows="2" maxlength="600" placeholder="e.g. quieter song under the voice, longer jungle finale"></textarea></label>
        <div class="ads-row"><button type="button" class="ads-btn" data-render>🎞️ Render the final cut</button></div>
        <video data-cut controls playsinline preload="metadata" hidden></video>
        <p class="ads-meta" data-cut-meta></p>
        <div class="ads-cut-history" data-cut-history hidden></div>
      </section>
      <section class="ads-card" id="ads-mint">
        <h3>🪙 Mint queue ${i('The worker pins the cut, its narration, a cover image and the sources. Then one wallet signature sends the DVert to the owner mint queue with every collaborator’s files credited.')}</h3>
        <p class="ads-how">① Set the editions and sale. ② Submit the cut you like. The owner approves it before anything is minted.</p>
        <fieldset class="ads-sale">
          <legend>🪙 Editions &amp; sale ${i('Choose these figures for each ad. Some editions are sold together from one pool; the rest go to the collaborators by their shares. Sale income and resale royalties (10%) collect in one shared wallet on Base, and each collaborator withdraws their own share whenever they like. Buyers get a collectible edition with permission to display and promote the ad, not copyright or a share of income.')}</legend>
          <label class="ads-check"><input type="checkbox" data-sale-on> Sell editions together and share the income</label>
          <div class="ads-sale-fields" data-sale-fields hidden>
            <div class="ads-row">
              <label>Total editions <input data-sale-supply type="number" min="2" max="1000000" step="1" value="100"></label>
              <label>For sale together <input data-sale-pool type="number" min="1" step="1" value="50"></label>
              <label>Price each (USDC) <input data-sale-price inputmode="decimal" value="5" maxlength="14"></label>
            </div>
            <div class="ads-sale-shares" data-sale-shares></div>
            <label class="ads-check"><input type="checkbox" data-sale-agency> 🎁 Donate 10% of the editions to A Decent Agency ${i('Sends 10% of all the editions to decentagency.eth when the ad is minted. The number for sale stays as entered; the collaborators keep the rest. It is a gift of tokens only: sale income and royalties are still shared between the collaborators.')}</label>
          </div>
          <p class="ads-meta" data-sale-summary role="status"></p>
        </fieldset>
        <button type="button" class="ads-btn" data-submit-render>📨 Submit this cut for approval</button>
        <details><summary>Use a finished MP4 from elsewhere</summary>
          <input type="file" data-final accept="video/mp4" aria-label="Finished advert MP4">
          <button type="button" class="ads-btn ads-ghost" data-submit>📨 Submit that MP4</button></details>
        <p class="ads-meta" data-mint-state role="status"></p>
      </section>
      <section class="ads-card" id="ads-promote">
        <h3>📣 Promote ${i('Once the ad is minted: run it on DVert radio for 5 USDC a week, and take it to Decent OutReach to voice-email your contacts. Each is its own choice; neither sends or spends anything until you confirm it.')}</h3>
        <p class="ads-how">① Run the ad on DVert radio. ② Open Decent OutReach and send it to your contacts.</p>
        <p class="ads-meta" data-promote-state></p>
        <div class="ads-row ads-promote-run">
          <label class="ads-inline">Weeks <input data-promote-weeks type="number" min="1" max="12" step="1" value="1"></label>
          <button type="button" class="ads-btn" data-promote-run>▶ Run on DVert radio · 5 USDC</button>
        </div>
        <p class="ads-meta" data-promote-run-status role="status"></p>
        <button type="button" class="ads-dreach-banner" data-dreach-toggle aria-expanded="false" aria-controls="ads-dreach-panel">
          <img src="${DREACH_BANNER_URL}" alt="" loading="lazy"><span>☿ Decent OutReach · voice-email this ad to your contacts</span></button>
        <div class="ads-dreach-panel" id="ads-dreach-panel" data-dreach-panel hidden>
          <p class="ads-how">① OutReach → Campaigns → New multi-project campaign: this ad opens the email. ② Pick your projects and contacts, then send. ${i('New project → From DecentCanopy fills a project in from its Canopy profile, art included. Sending one project only? Copy the opener below into its message. Your contacts and email stay in OutReach, on your side.')}</p>
          <textarea data-adkit rows="5" readonly aria-label="Ad opener for your outreach message"></textarea>
          <div class="ads-row"><button type="button" class="ads-btn ads-ghost" data-adkit-copy>📋 Copy the ad opener</button>
          <button type="button" class="ads-btn ads-ghost" data-dreach-reload>↻ Load the newest OutReach</button>
          ${i('Brings OutReach updates in right here, without leaving the studio. You stay signed in, and your contacts, campaigns and recordings are kept.')}</div>
          <iframe data-dreach-frame title="Decent OutReach workspace" data-src="${DREACH_WIDGET_URL}" loading="lazy"></iframe>
        </div>
      </section>
      <p class="ads-costs" data-costs></p>
    </div>
    <nav class="ads-step-foot" data-step-nav hidden aria-label="Step navigation">
      <button type="button" class="ads-btn ads-ghost" data-prev>← Back</button>
      <span data-step-number></span>
      <button type="button" class="ads-btn" data-next>Next →</button>
    </nav>
    <p class="ads-status" data-status role="status" aria-live="polite"></p>`;
  // A locked step stays visible but inert; its banner sits outside it so the "go there" buttons still work.
  for (const [id] of STEPS) if (NEEDS[id]) {
    dialog.querySelector(`#ads-${id}`).insertAdjacentHTML('beforebegin', `<div class="ads-lock" data-lock="${id}" hidden></div>`);
  }
  dialog.querySelector('[data-playbook]').innerHTML = STEPS.map(([id, icon, label]) =>
    `<li><button type="button" class="ads-btn ads-ghost" data-jump="${id}">${icon} ${esc(label)}</button>
    ${esc(dialog.querySelector(`#ads-${id} .ads-how`).textContent)}</li>`).join('');
  document.body.append(dialog);
  return dialog;
}

export function mountAdStudio(button) {
  if (!button) return;
  let dialog = null;
  let inbox = null;
  let current = null;
  let voicesLoaded = false;
  let voicesLoading = false;
  let voiceLibrary = [];
  let artLibrary = null;
  let matchedArt = [];
  let dirty = false;
  let saveTimer = null;
  let saving = null, edits = 0;
  let openingWallet = '';
  let step = 'direct', displayedDraft = '', walletVersion = 0;
  let closeRecorder;
  let projectArtPanel = null;
  let motionEdit = null;
  let busyNow = false;
  let timelineZoom = 1, timelineDrag = null, timelinePointer = null, timelineOverride = null, filmstrip = [], filmstripOwner = '';
  const $ = selector => dialog.querySelector(selector);
  const showStep = (id, focus = true) => {
    const index = STEPS.findIndex(([key]) => key === id);
    if (index < 0) return;
    step = id;
    for (const [key] of STEPS) {
      const card = $(`#ads-${key}`);
      card.hidden = key !== id;
      if (card.hidden) for (const player of card.querySelectorAll('video, audio')) player.pause();
      const lock = $(`[data-lock="${key}"]`);
      if (lock) lock.hidden = card.hidden || !card.inert;
      const jump = $(`[data-road="${key}"] a`);
      if (key === id) jump.setAttribute('aria-current', 'step');
      else jump.removeAttribute('aria-current');
    }
    $('[data-step-nav]').hidden = !current;
    $('[data-prev]').hidden = index === 0;
    $('[data-next]').hidden = index === STEPS.length - 1;
    $('[data-next]').textContent = `${STEPS[index + 1]?.[2] || ''} →`;
    $('[data-step-number]').textContent = `${index + 1} / ${STEPS.length}`;
    if (!focus) {
      if (id === 'cut') drawCutTimeline();
      return;
    }
    for (const menu of dialog.querySelectorAll('.ads-weekly-menu')) menu.open = false;
    $('[data-body]').scrollTop = 0;
    const target = $(`[data-lock="${id}"]:not([hidden]) button`) || $(`#ads-${id} h3`);
    if (!target.matches('button')) target.tabIndex = -1;
    target.focus({ preventScroll: true });
    $(`[data-road="${id}"]`).scrollIntoView({ inline: 'nearest', block: 'nearest' });
    if (id === 'voice' && !$('#ads-voice').inert && !busyNow) void loadVoices(true);
    if (id === 'cut') drawCutTimeline();
  };
  const say = text => {
    const status = $('[data-status]');
    status.textContent = text;
    // Runway refused because the balance would fall under the reserve: nothing was charged, and credits are bought in its developer portal.
    if (!/Runway credits \(\d+\).*reserve/.test(text)) return;
    const link = Object.assign(document.createElement('a'), { className: 'ads-topup', href: 'https://dev.runwayml.com/',
      target: '_blank', rel: 'noopener', textContent: '➕ Top up Runway credits' });
    status.append('. Nothing was charged and finished work is kept. ', link, ' (your organization → Billing), then press the button again.');
  };
  const linkRow = link => `<div class="ads-link-row" data-ad-link>
    <label>Destination URL<input data-link-url type="url" maxlength="2048" placeholder="https://..." value="${esc(link.url || '')}"></label>
    <label>Button label<input data-link-label maxlength="80" placeholder="Website name" value="${esc(link.label || '')}"></label>
    <details><summary><img data-link-preview alt="" width="20" height="20" referrerpolicy="no-referrer" hidden> Icon <small data-link-icon-status role="status"></small></summary><label>Icon URL<input data-link-icon type="url" maxlength="2048" placeholder="https://.../icon.png" value="${esc(link.icon || '')}"></label></details>
    <button type="button" class="ads-btn ads-ghost" data-remove-link aria-label="Remove website">×</button></div>`;
  const fillLinks = links => {
    $('[data-ad-links]').innerHTML = links.map(linkRow).join('');
    $('[data-add-link]').disabled = links.length >= MAX_AD_LINKS;
    dialog.querySelectorAll('[data-ad-link]').forEach(row => void checkLinkIcon(row));
  };
  // Every website button should show the site's own icon: find it when none is given and prove a given one loads.
  const checkLinkIcon = async row => {
    const url = row.querySelector('[data-link-url]').value.trim();
    const input = row.querySelector('[data-link-icon]');
    const note = row.querySelector('[data-link-icon-status]');
    const preview = row.querySelector('[data-link-preview]');
    const label = row.querySelector('[data-link-label]').value.trim() || 'the first letter';
    const unchanged = () => row.isConnected && row.querySelector('[data-link-url]').value.trim() === url;
    const missing = text => { preview.hidden = true; note.textContent = text; row.querySelector('details').open = true; };
    if (!url) { preview.hidden = true; note.textContent = ''; return; }
    let icon = input.value.trim();
    note.textContent = icon ? '· checking…' : '· finding the site’s icon…';
    if (icon) {
      const ok = await imageLoads(icon);
      if (!unchanged() || input.value.trim() !== icon) return;
      if (!ok) return missing(`· ⚠ this icon does not load, so the button would show “${label.slice(0, 1).toUpperCase()}”`);
    } else {
      icon = await findSiteIcon(url);
      if (!unchanged() || input.value.trim()) return;
      if (!icon) return missing(`· ⚠ no icon found on this site; paste one, or the button shows “${label.slice(0, 1).toUpperCase()}”`);
      input.value = icon;
      markDirty();
    }
    preview.src = icon;
    preview.hidden = false;
    note.textContent = '· ✓ ready';
  };
  const appendLink = (link = {}) => {
    const rows = [...dialog.querySelectorAll('[data-ad-link]')];
    if (link.url && rows.some(row => row.querySelector('[data-link-url]').value.trim() === link.url)) throw new Error('That playback button is already present.');
    if (rows.length >= MAX_AD_LINKS) throw new Error(`Use up to ${MAX_AD_LINKS} playback buttons.`);
    $('[data-ad-links]').insertAdjacentHTML('beforeend', linkRow(link));
    $('[data-add-link]').disabled = rows.length + 1 >= MAX_AD_LINKS;
    markDirty();
  };
  const src = (scene, field = 'url') => scene[field] ? `${service()}${scene[field]}` : `${GATEWAY}${esc(cidOf(scene.uri))}`;
  const recording = take => `${src(take)}${take.original ? `#t=${take.from},${(take.from + take.seconds).toFixed(3)}` : ''}`;
  const seedSrc = uri => uri.startsWith('studio:') ? `${service()}/api/ad-studio/media/${esc(uri.slice(7))}` : `${GATEWAY}${esc(cidOf(uri))}`;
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
    const identity = person.wallet || person.ens || '';
    const walletDisplay = person.name ? esc(person.name) : person.ens ? esc(person.ens) :
      /^0x[0-9a-f]{40}$/i.test(identity) ? shortWallet(identity) : esc(identity);
    return `<div class="ads-person">
    <input data-person="name" maxlength="80" placeholder="Name" aria-label="Collaborator name" value="${esc(person.name)}">
    <input data-person="identity" maxlength="255" placeholder="Wallet or ENS (optional)" aria-label="Collaborator wallet or ENS" value="${esc(identity)}">
    <small class="ads-wallet-preview" data-wallet-preview>${walletDisplay}</small>
    <input data-person="role" maxlength="60" placeholder="Voice, music, visuals, editing…" aria-label="Contribution" value="${esc(person.role)}">
    <button type="button" class="ads-btn ads-ghost" data-remove-person aria-label="Remove collaborator">✕ person</button>
    <label class="ads-person-terms">Contribution terms (optional)<input data-person="terms" maxlength="200" placeholder="Gifted for this ad, fee to agree, or an agreed fee — not a payment instruction" value="${esc(person.terms)}"></label>
    <div class="ads-files" data-files>${files.map(fileRow).join('')}</div>
    <div class="ads-row"><button type="button" class="ads-btn ads-ghost" data-add-file>＋ file by CID</button>
      <label class="ads-btn ads-ghost">📎 Upload a file<input type="file" data-person-file accept="audio/*,video/*,image/*" hidden></label></div>
  </div>`;
  };
  const refreshWalletPreview = row => {
    const name = row.querySelector('[data-person="name"]').value.trim();
    const identity = row.querySelector('[data-person="identity"]').value.trim();
    const preview = row.querySelector('[data-wallet-preview]');
    if (name || identity && !/^0x[0-9a-f]{40}$/i.test(identity)) preview.textContent = name || identity;
    else preview.innerHTML = /^0x[0-9a-f]{40}$/i.test(identity) ? shortWallet(identity) : '';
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
    const auto = adCreditText({ title: $('[data-field="title"]').value, music: current?.music, sourceGrants: current?.sourceGrants,
      collaborators: readPeople().filter(p => p.name && p.role), beats: current?.beats, scenes: current?.scenes, motion: current?.motion });
    $('[data-credit-tools]').hidden = !on;
    $('[data-cue="creditText"]').placeholder = auto;
    preview.hidden = !on;
    const own = $('[data-cue="creditText"]').value.trim();
    preview.querySelector('span').textContent = own ? adCreditText({ ...current, production: { creditText: own } }) : auto;
    $('[data-robot-logos]').innerHTML = usedAdRobots(current || {}).map(robot =>
      `<img src="img/ad-credits/${robot}.png" alt="${robot === 'runway' ? 'Runway' : 'ElevenLabs'}">`).join('');
    $('[data-robot-logos]').hidden = !on || !$('[data-cue="robotLogos"]').checked;
  };

  const readProduction = () => {
    const cue = field => $(`[data-cue="${field}"]`).value;
    const time = field => cue(field) === '' ? null : Number(cue(field));
    const target = cue('targetSeconds').trim();
    return { birdStart: Number(cue('birdStart')) || 0, birdEnd: time('birdEnd'), finaleStart: time('finaleStart'),
      narrationStyle: cue('narrationStyle'), narratorBy: cue('narratorBy'), posterSeconds: current.production.posterSeconds || 5.5,
      voice: { voiceId: $('[data-voice]').value, speed: speed(), stability: Number(cue('stability')), style: Number(cue('style')) },
      deliveryNote: cue('deliveryNote'), robotLogos: $('[data-cue="robotLogos"]').checked, artDrift: $('[data-cue="artDrift"]').checked,
      visualDirection: cue('visualDirection'), visualSeedUri: asUri(cue('visualSeedUri')),
      creditStyle: cue('creditStyle') || 'readable', creditText: cue('creditText').trim(),
      targetSeconds: target === '' ? null : Math.min(120, Math.max(15, Math.round(Number(target)) || 15)) };
  };
  // Sale figures (step 7). Shares belong to credited people who have a wallet; they start even.
  const saleWallets = () => readPeople().filter(person => person.name && /^0x[0-9a-fA-F]{40}$/.test(person.wallet));
  const drawSaleShares = () => {
    const people = saleWallets(), box = $('[data-sale-shares]');
    // Rebuilt only when the people change, so typing a share keeps its focus.
    const key = people.map(person => `${person.wallet.toLowerCase()}=${person.name}`).join('|');
    if (box.dataset.people === key && box.childElementCount) return;
    box.dataset.people = key;
    const typed = new Map([...box.querySelectorAll('[data-sale-share]')].map(input => [input.dataset.saleShare, input.value]));
    const saved = new Map((current?.sale?.shares || []).map(share => [share.wallet.toLowerCase(), String(share.bps / 100)]));
    const even = evenShares(Math.max(1, people.length));
    box.innerHTML = people.map((person, n) => {
      const wallet = person.wallet.toLowerCase();
      return `<label class="ads-inline">${esc(person.name)} <input data-sale-share="${esc(wallet)}" data-sale-name="${esc(person.name)}"
        type="number" min="0.01" max="100" step="0.01" value="${esc(typed.get(wallet) ?? saved.get(wallet) ?? String(even[n] / 100))}" aria-label="Share for ${esc(person.name)} in percent"> %</label>`;
    }).join('') || '<p class="ads-meta">Add a Base wallet to at least one person in People, art &amp; music.</p>';
  };
  const readSale = () => $('[data-sale-on]').checked ? {
    supply: Number($('[data-sale-supply]').value), pool: Number($('[data-sale-pool]').value), priceUsdc: $('[data-sale-price]').value.trim(),
    shares: [...dialog.querySelectorAll('[data-sale-share]')].map(input => ({ name: input.dataset.saleName, wallet: input.dataset.saleShare,
      bps: Math.round(Number(input.value) * 100) })),
    ...($('[data-sale-agency]').checked ? { agencyBps: 1000 } : {}),
  } : null;
  /** The checked figures, `null` when the sale is off, or `undefined` (with the reason shown) while they are incomplete. */
  const checkedSale = () => {
    const on = $('[data-sale-on]').checked, summary = $('[data-sale-summary]');
    $('[data-sale-fields]').hidden = !on;
    if (!on) { summary.textContent = 'Off: one edition is minted to you, as before.'; return null; }
    drawSaleShares();
    const unpaid = readPeople().filter(person => person.name && !/^0x[0-9a-fA-F]{40}$/.test(person.wallet)).map(person => person.name);
    try {
      const sale = normalizeAdSale(readSale());
      summary.textContent = describeAdSale(sale) + (unpaid.length ? ` ${unpaid.join(', ')} ${unpaid.length > 1 ? 'have' : 'has'} no wallet in People, so no share.` : '') +
        ' The owner confirms twice when minting.';
      return sale;
    } catch (error) { summary.textContent = `⚠️ ${error.message}`; return undefined; }
  };
  const fillSale = () => {
    const sale = current.sale;
    $('[data-sale-on]').checked = !!sale;
    $('[data-sale-agency]').checked = !!sale?.agencyBps;
    if (sale) {
      $('[data-sale-supply]').value = sale.supply;
      $('[data-sale-pool]').value = sale.pool;
      $('[data-sale-price]').value = sale.priceUsdc;
    }
    $('[data-sale-shares]').innerHTML = '';
    delete $('[data-sale-shares]').dataset.people;
    checkedSale();
  };

  // Step 8. The minted token, its sale page and the opener to paste into an outreach message.
  const promoteContract = () => current.minted?.contract || window.DecentConfig?.contractAddress || '';
  const offerAdvert = () => { if (window.CanopyDReach) window.CanopyDReach.advert = dreachAdvert(current.minted, current.title, promoteContract()); };
  const drawPromote = () => {
    const minted = current.minted, on = minted?.status === 'minted';
    offerAdvert();
    $('[data-mint-state]').textContent = !current.submission ? '' : on ? `✅ Minted as token #${minted.tokenId}. Promote is open below.`
      : '⏳ Submitted. Waiting for the owner to mint it in the Admin panel mint queue.';
    const state = $('[data-promote-state]'), key = JSON.stringify([minted, current.submission, current.sale, current.title]);
    if (state.dataset.key === key) return;
    state.dataset.key = key;
    state.textContent = on ? `Token #${minted.tokenId} · ` : '';
    if (!on) return;
    const sale = Object.assign(document.createElement('a'), { className: 'ads-topup', href: adSaleUrl(promoteContract(), minted.tokenId),
      target: '_blank', rel: 'noopener', textContent: '🛒 Sale page' });
    state.append(sale);
    $('[data-adkit]').value = adKitText({ title: current.title, cid: current.submission.cid, gateway: GATEWAY, contract: promoteContract(),
      tokenId: minted.tokenId, collaborators: current.collaborators, links: current.adLinks || [], sale: current.sale });
  };

  const collect = () => {
    const music = { name: $('[data-music-field="name"]').value, artist: $('[data-music-field="artist"]').value,
      by: $('[data-music-field="by"]').value, cid: $('[data-music-field="cid"]').value.trim() };
    const credits = normalizeAdCredits({ collaborators: readPeople(), rolling: $('[data-rolling]').checked });
    // Incomplete sale figures are not saved over the last good ones; the summary line says what is missing.
    const sale = checkedSale();
    return { ...(sale !== undefined ? { sale } : {}), title: $('[data-field="title"]').value, prompt: $('[data-field="prompt"]').value, note: $('[data-field="note"]').value,
      revision: $('[data-field="revision"]').value, weeklyNote: $('[data-weekly-note]').value, projectArt: current.projectArt || null,
      adLinks: normalizeAdLinks([...dialog.querySelectorAll('[data-ad-link]')].map(row => ({
        url: row.querySelector('[data-link-url]').value, label: row.querySelector('[data-link-label]').value,
        icon: row.querySelector('[data-link-icon]').value,
      }))),
      collaborators: credits.collaborators, rollingCredits: credits.rolling, production: readProduction(),
      music: music.cid ? music : null,
      ...(current.remix ? { whole: $('[data-whole]').value === 'whole', extend: $('[data-extend]').checked } : {}),
      beats: current.beats.map(({ id, label, seconds, music: sound, line, visual, ...rest }) => ({ id, label, seconds, music: sound, line, visual,
        ...(typeof rest.keep === 'boolean' ? { keep: rest.keep } : {}),
        ...('pending' in rest ? { take: rest.pending } : {}) })),
      scenes: current.scenes.map(({ uri, file, kind, label, notes, beat, role, by, from, screen }) => ({ uri, file, kind, label, notes, beat, role, by, from,
        ...(screen ? { screen: true } : {}) })),
      // Only an edited order is sent; fewer than two images keeps the saved backdrop until it is removed on purpose.
      ...(motionEdit && motionEdit.seeds.length >= 2 ? { motion: motionEdit } : {}) };
  };

  const timeline = () => {
    const total = current.beats.reduce((sum, b) => sum + plannedSeconds(b), 0);
    const target = Number($('[data-cue="targetSeconds"]').value) || 0;
    $('[data-timeline]').innerHTML = current.beats.map((b, n) => `<a href="#beat-${b.id}" class="ads-seg ads-${b.music}" style="flex:${b.seconds}"
      title="${esc(`${n + 1}. ${b.label} · ${b.seconds}s · ${SOUND[b.music]}`)}"><b>${n + 1}</b><small>${esc(b.label)}</small></a>`).join('') +
      `<span class="ads-total${total > inbox.maxSeconds ? ' ads-over' : ''}" title="Beats grow when a voiced line runs long">${Math.round(total)} s${target ? ` · aim ${target} s` : ''} · max ${inbox.maxSeconds} s</span>`;
  };
  const drawCutTimeline = () => {
    if (!current || !dialog) return;
    const canvas = $('[data-timeline-canvas]');
    const preview = current.preview;
    const source = preview?.timeline;
    let start = 0;
    const beats = source?.beats || current.beats.map((beat, index) => {
      const seconds = plannedSeconds(beat);
      const item = { ...beat, index, start, seconds, locked: !!(beat.original?.original || beat.take?.original) };
      start += seconds;
      return item;
    });
    const duration = source?.duration || start;
    const display = timelineOverride?.beats ? timelineOverride : { duration, beats };
    const spans = preview?.waveform ? quietSpans(preview.waveform) : [];
    drawTimeline(canvas, { duration: display.duration, beats: display.beats, waveform: preview?.waveform,
      quiet: spans, thumbnails: filmstrip, playhead: $('[data-preview-video]').currentTime || 0, zoom: timelineZoom });
    $('[data-timeline-zoom]').textContent = `${Math.round(timelineZoom * 100)}%`;

    const wholePreview = !!(preview && !preview.beat && source);
    const editable = wholePreview && !preview.stale;
    $('[data-timeline-boundaries]').innerHTML = beats.slice(1).map((beat, index) => {
      const rightIndex = index + 1, left = beats[index], locked = left.locked || beat.locked;
      return `<div class="ads-timeline-boundary"><span>After beat ${rightIndex} · ${left.start + left.seconds}s${locked ? ' · 🔒 locked' : ''}</span>
        <button type="button" class="ads-btn ads-ghost" data-timeline-nudge="${rightIndex}" data-delta="-0.5"
          aria-label="Move boundary after beat ${rightIndex} earlier by half a second"${!editable || locked ? ' disabled' : ''}>← 0.5 s</button>
        <button type="button" class="ads-btn ads-ghost" data-timeline-nudge="${rightIndex}" data-delta="0.5"
          aria-label="Move boundary after beat ${rightIndex} later by half a second"${!editable || locked ? ' disabled' : ''}>0.5 s →</button></div>`;
    }).join('');
    $('[data-timeline-boundaries]').hidden = beats.length < 2;
    $('[data-timeline-quiet]').innerHTML = spans.length
      ? `<strong>🔎 ${spans.length} sustained quiet spot${spans.length === 1 ? '' : 's'} · listen before changing anything</strong>` +
        spans.map(span => `<button type="button" class="ads-btn ads-ghost" data-timeline-listen="${span.start}">▶ ${span.start}s–${span.end}s · ${span.lowestDb} dB · listen</button>`).join('')
      : '';
    $('[data-timeline-quiet]').hidden = !spans.length;

    const status = $('[data-timeline-status]');
    status.textContent = !preview ? 'Build the free preview to see its actual picture and mixed-audio waveform.' :
      preview.beat ? 'This is a one-beat spot-check. Build a free whole-ad preview to see its full picture and waveform.' :
      !source ? preview.waveformError ? `The preview waveform could not be analyzed: ${preview.waveformError} The video remains playable.`
        : 'This preview has no full-ad timeline. Build a fresh whole-ad preview.' :
      preview.stale ? '⚠ This preview predates your latest edits. Rebuild the free preview; timing adjustments are paused until then.' :
      preview.waveform ? spans.length
        ? '⚠ Sustained quiet spots are highlighted for listening; they are cues, not automatic errors or edits.'
        : 'Actual mixed-audio waveform · no sustained quiet spots detected. Listen through before making a final cut.'
        : `The preview plays, but its waveform is unavailable: ${preview.waveformError || 'no audio levels were returned.'}`;

    const owner = wholePreview ? `${current.id}|${preview.url}|${source.duration}` : '';
    if (owner !== filmstripOwner) {
      filmstripOwner = owner;
      filmstrip = [];
      if (owner) void captureFilmstrip(`${service()}${preview.url}`, source.duration, {
        shouldContinue: () => filmstripOwner === owner,
      }).then(frames => {
        if (filmstripOwner !== owner) return;
        filmstrip = frames;
        drawCutTimeline();
      }).catch(error => {
        if (filmstripOwner !== owner) return;
        status.textContent += ` Filmstrip unavailable: ${error.message}`;
      });
    }
  };
  const beatCard = (beat, n) => {
    const meter = lineMeter(beat, speed());
    const take = beat.pending === null ? null : beat.pending || beat.take;
    const takeSrc = take ? recording(take) : '';
    const kept = keepsRecording(beat);
    const scenes = current.scenes.filter(s => s.beat === beat.id);
    const runwayJob = current.sceneJobs?.[beat.id];
    const recoverable = runwayJob && !['FAILED', 'CANCELLED'].includes(runwayJob.status);
    const repaintable = scenes.find(s => s.kind === 'image' && s.role !== 'poster');
    return `<article class="ads-beat ads-${beat.music}" id="beat-${beat.id}" data-beat="${beat.id}">
      <header class="ads-row"><b>${n + 1}</b><input data-b="label" maxlength="60" value="${esc(beat.label)}" aria-label="Beat name">
        <label class="ads-inline"><input data-b="seconds" type="number" min="2" max="60" step=".1" value="${beat.seconds}" aria-label="Seconds"${beat.original?.original ? ' readonly' : ''}> s</label>
        <select data-b="music" aria-label="Sound">${Object.entries(SOUND).map(([v, l]) => `<option value="${v}"${v === beat.music ? ' selected' : ''}>${l}</option>`).join('')}</select>
        <span class="ads-spacer"></span>
        <button type="button" class="ads-btn ads-ghost" data-beat-up aria-label="Move earlier"${n ? '' : ' disabled'}>↑</button>
        <button type="button" class="ads-btn ads-ghost" data-insert aria-label="Insert a beat after this one">＋</button>
        <button type="button" class="ads-btn ads-ghost" data-beat-remove aria-label="Remove beat">✕</button></header>
      ${beat.original || take?.uri ? `<div class="ads-row">
        <select data-keep aria-label="Recording for beat ${n + 1}"><option value="keep"${kept ? ' selected' : ''}>🔒 Keep original</option>
        <option value="replace"${!kept ? ' selected' : ''}>🎙 Re-voice</option></select>
        ${beat.original?.original ? `<small>${esc(beat.original.by)} · ${esc(beat.original.speaker)} · ${beat.original.from}s</small>
          ${!scenes.some(s => s.kind === 'video') ? '<button type="button" class="ads-btn ads-ghost" data-original-scene>↩ Original picture</button>' : ''}` : ''}
        ${!kept && beat.original ? `<label>A · Original<audio controls preload="none" src="${recording(beat.original)}"></audio></label>` : ''}
      </div>` : ''}
      <label><span>On screen</span><input data-b="visual" maxlength="300" value="${esc(beat.visual)}" placeholder="What we see during this beat"></label>
      <div class="ads-thumbs">${scenes.map(s => `<img src="${s.kind === 'video' && s.stillUrl ? `${service()}${s.stillUrl}` : s.kind === 'image' ? src(s) : ''}" alt="${esc(s.label)}" title="${esc(s.label)}"${s.kind === 'video' && !s.stillUrl ? ' hidden' : ''}>${s.kind === 'video' && !s.stillUrl ? `<span class="ads-chip" title="${esc(s.label)}">🎥 ${esc(s.label || 'recording')}</span>` : ''}`).join('') || '<span class="ads-meta">continues the previous picture</span>'}</div>
      <label><span>Line <small class="${meter.over ? 'ads-over' : meter.near ? 'ads-near-limit' : ''}" data-words>${esc(meter.text)}</small></span>
        <textarea data-b="line" rows="2" placeholder="(silence)">${esc(beat.line)}</textarea></label>
      <div class="ads-row">
        ${take ? `<span class="ads-row" data-active-take><audio controls preload="none" src="${takeSrc}"></audio><small class="ads-meta">${take.original ? 'Original soundtrack' : take.uri ? '📎 own recording' : `🎙️ ${esc(take.name || '')}`}${take.seconds ? ` · ${take.seconds}s` : ''}${!take.original && take.seconds > beat.seconds - 1.2 ? ' · beat will stretch' : ''}</small>
          ${take.original ? '' : '<button type="button" class="ads-btn ads-ghost" data-take-remove aria-label="Remove take">✕</button>'}</span>` : ''}
        <button type="button" class="ads-btn ads-ghost" data-voice-beat${!kept && beat.line ? '' : ' disabled'}>🎙️ ${take ? 'Re-voice' : 'Voice'} line</button>
        <button type="button" class="ads-btn ads-ghost" data-record-beat>🎤 Record a reading</button>
        <label class="ads-btn ads-ghost">📎 Upload a take<input type="file" data-take-file accept="audio/*" hidden></label>
        ${!repaintable || recoverable ? `<button type="button" class="ads-btn ads-ghost" data-paint-beat${recoverable ? ' data-resume-scene' : ''}
          title="${recoverable ? 'Resume the existing Runway task; this does not start another generation' :
            runwayJob ? 'The previous task failed; starting again may spend more credits' : 'Paint one still for this beat'}">
          ${recoverable ? '↻ Resume Runway task' : runwayJob ? '⚠ Paint again · may spend again' : beat.original?.original ? '🎨 Restyle picture' : '🎨 Paint scene'}</button>` : ''}
        ${repaintable && !recoverable ? `<input data-scene-prompt maxlength="300" aria-label="Adjustment for replacement scene"
          placeholder="Adjustment (optional)" value="${esc(runwayJob?.adjustment || repaintable.notes || '')}">
          <button type="button" class="ads-btn ads-ghost" data-repaint-beat
            title="${runwayJob ? 'The prior task failed. This starts a new paid task, keeping the current image until it succeeds.' :
              'Paint a replacement and keep this image until it succeeds'}">🔁 ${runwayJob ? 'Retry repaint · may spend again' : 'Repaint this still'}</button>` : ''}
        <button type="button" class="ads-btn ads-ghost" data-preview-beat>👀 Preview beat</button>
        <button type="button" class="ads-btn ads-ghost" data-split-beat${sentences(beat.line).length < 2 ? ' hidden' : ''}
          ${take || beat.original ? 'disabled title="A recorded take cannot map to several beats"' : ''}>✂️ Split into beats</button>
      </div>
      <p class="ads-meta" data-runway-status="${esc(beat.id)}" role="status"${runwayJob ? '' : ' hidden'}>${runwayJob
        ? `Runway task ${esc(runwayJob.taskId || 'starting')} · ${esc(runwayJob.status)}${runwayJob.progress ? ` · ${Math.round(runwayJob.progress * 100)}%` : ''}${runwayJob.adjustment ? ` · Adjustment: ${esc(runwayJob.adjustment)}` : ''}${runwayJob.error ? ` · ${esc(runwayJob.error)}` : ''}`
        : ''}</p></article>`;
  };
  const sceneTile = (scene, n) => `<figure class="ads-scene" data-index="${n}">${scene.kind === 'video'
      ? `<video src="${src(scene)}#t=${scene.from || 0}" preload="metadata" muted playsinline controls></video>` : `<img src="${src(scene)}" alt="" loading="lazy">`}
    <figcaption><input data-s="label" maxlength="60" value="${esc(scene.label)}" aria-label="Scene name"></figcaption>
    <select data-s="beat" aria-label="Beat">${current.beats.map((b, k) => `<option value="${b.id}"${b.id === scene.beat ? ' selected' : ''}>${k + 1}. ${esc(b.label)}</option>`).join('')}</select>
    <select data-s="role" aria-label="Use as"><option value="scene"${scene.role !== 'poster' ? ' selected' : ''}>scene</option><option value="poster"${scene.role === 'poster' ? ' selected' : ''}>poster (hold, then melt)</option></select>
    <select data-s="by" data-value="${esc(scene.by)}" aria-label="Made by">${peopleOptions(scene.by)}${scene.by && !readPeople().some(p => p.name === scene.by) ? `<option selected>${esc(scene.by)}</option>` : ''}</select>
    ${scene.kind === 'video' ? `<label class="ads-check ads-screen" title="Blends the recording's edges and dark background into the backdrop, keeping its text crisp"><input type="checkbox" data-s="screen"${scene.screen || scene.uri === CANOPY_DEMO ? ' checked' : ''}${scene.uri === CANOPY_DEMO ? ' disabled' : ''}> 🖥 Screen recording</label>
      <label class="ads-inline" title="Jump to this second of the video. 0 keeps playing on from the last beat that used it.">starts at <input data-s="from" type="number" min="0" step=".5" value="${scene.from || 0}"> s</label>
      <textarea data-s="notes" rows="2" maxlength="600" placeholder="Shot list: 0–6s connects wallet…">${esc(scene.notes)}</textarea>` : ''}
    <div class="ads-row">${scene.file && scene.kind === 'image' ? `<button type="button" class="ads-btn ads-ghost" data-animate>✨ Animate · ${animationSeconds(scene) * inbox.costs.creditsPerVideoSecond} credits</button>` : ''}
      <button type="button" class="ads-btn ads-ghost" data-scene-remove aria-label="Remove scene">✕</button></div></figure>`;
  const animationSeconds = scene => Math.min(10, Math.max(2, Math.round(current.beats.find(b => b.id === scene.beat)?.seconds || 5)));

  const fill = () => {
    dirty = false;
    timelineOverride = null;
    clearTimeout(saveTimer);
    const drafts = inbox?.drafts || [];
    const changed = displayedDraft !== current?.id;
    displayedDraft = current?.id;
    const earlier = drafts.filter(d => !d.archived && (d.render?.file || d.submission?.cid));
    const sources = [...new Map([...(inbox?.seeds || []), ...(inbox?.remixSources || [])].map(s => [s.cid, s])).values()];
    $('[data-remix-select]').innerHTML = `<option value="">Choose a finished ad…</option>` +
      earlier.map(d => `<option value="draft:${d.id}">${esc(d.title)} · prior cut</option>`).join('') +
      sources.map(s => `<option value="${esc(s.cid)}">${s.tokenId ? `#${esc(s.tokenId)} · ` : ''}${esc(s.name)}</option>`).join('');
    const endings = inbox?.endings || [];
    $('[data-ending]').innerHTML = endings.map(d =>
      `<option value="${d.id}">${esc(d.title)} · ${d.id.slice(-4)} · ${d.takes}/3 takes · ${d.art} images</option>`).join('') +
      '<option value="">Fresh example · no saved takes</option>';
    if (endings.some(d => d.id === current?.id && d.takes === endings[0].takes)) $('[data-ending]').value = current.id;
    $('[data-remix-dmtv]').textContent = !inbox?.capabilities?.remix ? 'Transcription unavailable' :
      endings.length ? '❄ Prepare DMTv #194' : '❄ Prepare DMTv #194 · sample ending';
    for (const b of dialog.querySelectorAll('[data-remix-go],[data-remix-dmtv]')) b.disabled = !inbox?.capabilities?.remix;
    $('[data-draft]').innerHTML = drafts.filter(d => !d.archived).map(d => `<option value="${d.id}">${d.ownerWallet ? '👤 ' : ''}${esc(d.title)} · ${d.id.slice(-4)}</option>`).join('');
    $('[data-archives]').hidden = !drafts.some(d => d.archived);
    $('[data-archive-list]').innerHTML = drafts.filter(d => d.archived).map(d =>
      `<div class="ads-row"><button type="button" class="ads-btn ads-ghost" data-restore="${d.id}">Restore ${esc(d.title)} · ${d.id.slice(-4)}</button>
        <button type="button" class="ads-btn ads-ghost ads-danger" data-delete="${d.id}" aria-label="Delete ${esc(d.title)} permanently">🗑 Delete</button></div>`).join('');
    const source = current?.copiedFrom && drafts.find(d => d.id === current.copiedFrom);
    $('[data-draft-notice]').textContent = current?.notice || (current?.remix ? current.remix.stemError ||
      `Original · ${current.remix.seconds}s · ${current.beats.filter(b => b.original?.original && keepsRecording(b)).length} recording(s) locked. ${current.remix.dmtv && !current.remix.endingDraft ? 'Example ending — replace before using.' : 'Review the ending, then Scenes & motion.'}`
      : current?.copiedFrom
      ? `Copied from “${source?.title || 'an earlier ad'}”. Change the title, prompt and anything new; takes, art and the backdrop are reused until you change them.`
      : current ? '' : 'Start a new ad, remix one or restore an archived draft.');
    if (current) $('[data-draft]').value = current.id;
    $('[data-body]').hidden = !current;
    $('.ads-road').hidden = !current;
    $('[data-step-nav]').hidden = !current;
    $('[data-archive]').disabled = !current;
    $('[data-copy]').disabled = !current;
    $('[data-weekly-brief]').disabled = !current || !inbox?.capabilities?.weeklyBrief;
    if (!current) return;
    motionEdit = null;
    if (changed) {
      $('[data-grant-confirm]').checked = false;
      for (const key of ['grantor', 'grant-date', 'grant-link', 'permission-kind', 'design-name', 'scene-uri']) $(`[data-${key}]`).value = '';
      $('[data-final]').value = '';
      $('[data-body]').scrollTop = 0;
    }
    const { remix, voiceDesign } = current;
    $('[data-remix-tools]').hidden = !remix;
    $('[data-source-voice]').hidden = !remix;
    $('[data-voice-mode]').hidden = !current.beats.some(b => b.original || b.take?.uri);
    if (remix) {
      $('[data-whole]').value = remix.whole ? 'whole' : 'keep';
      $('[data-extend]').checked = remix.extend;
      $('[data-first-frame]').src = `${service()}${remix.openingUrl}`;
      $('[data-last-frame]').src = `${service()}${remix.frameUrl}`;
      $('[data-atmosphere]').hidden = !remix.bedUrl;
      if (remix.bedUrl) $('[data-atmosphere]').src = `${service()}${remix.bedUrl}`;
      $('[data-stems-status]').textContent = remix.stemError ? `⚠ ${remix.stemError}` :
        current.music ? 'The selected song replaces the background stem.' : `Separated sound · ${remix.bedSeconds}s · no song needed.`;
      $('[data-retry-stems]').hidden = !remix.stemError;
      const selected = $('[data-source-speaker]').value;
      const speakers = current.beats.filter(b => b.original?.original && !['multiple', 'unknown'].includes(b.original.speaker));
      $('[data-source-speaker]').innerHTML = speakers
        .map(b => `<option value="${b.id}">${esc(b.label)} · ${esc(b.original.by)}</option>`).join('');
      if (speakers.some(b => b.id === selected)) $('[data-source-speaker]').value = selected;
      $('[data-permission-kind] option[value="written"]').disabled = !inbox.capabilities.reviewGrants;
    }
    $('[data-design-results]').hidden = !voiceDesign;
    $('[data-design-traits]').textContent = voiceDesign?.description || '';
    $('[data-design-choices]').innerHTML = (voiceDesign?.previews || []).map((choice, i) =>
      `<div><audio controls preload="none" src="${src(choice)}"></audio>
        <button type="button" class="ads-btn ads-ghost" data-design-save="${i}">Save voice ${i + 1}</button></div>`).join('');
    const voiceId = current.production.voice.voiceId;
    const sampled = current.beats.find(b => b.id === current.canopySample?.beat && b.take?.file && b.take.file === current.canopySample.file &&
      b.take.voiceId === voiceId);
    const take = sampled?.take || (current.testTake?.voiceId === voiceId && current.testTake);
    const original = (take?.grant && current.beats.find(b => b.original?.by === take.grant.speaker)?.original) ||
      sampled?.original || current.beats.findLast(b => b.original?.original)?.original;
    for (const panel of dialog.querySelectorAll('[data-audition]')) {
      panel.hidden = !take;
      panel.dataset.audition = voiceId;
      panel.innerHTML = !take ? '' : `${original ? `<label>A · Original<audio controls preload="none" src="${recording(original)}"></audio></label>` : ''}
        <label>${original ? 'B · ' : ''}${esc(sampled?.label || 'Test line')}<audio controls preload="metadata" src="${src(take)}"></audio></label>`;
    }
    const p = current.production;
    for (const field of ['title', 'prompt', 'note', 'revision']) $(`[data-field="${field}"]`).value = current[field] || '';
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
    fillSale();
    $('[data-cue="creditStyle"]').value = p.creditStyle || 'readable';
    for (const field of ['birdStart', 'birdEnd', 'finaleStart', 'narrationStyle', 'visualDirection', 'visualSeedUri', 'creditText', 'deliveryNote', 'targetSeconds']) {
      $(`[data-cue="${field}"]`).value = p[field] ?? '';
    }
    $('[data-cue="robotLogos"]').checked = p.robotLogos !== false;
    $('[data-cue="artDrift"]').checked = p.artDrift === true;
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
    $('[data-music-clear]').hidden = !m;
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
    const missingScenes = current.beats.filter(beat => !current.scenes.some(scene => scene.beat === beat.id && scene.role !== 'poster') &&
      !current.sceneJobs?.[beat.id]).length;
    $('[data-paint-missing]').hidden = !caps.visuals;
    $('[data-paint-missing]').textContent = `🎨 Paint ${missingScenes} missing scene${missingScenes === 1 ? '' : 's'} · ~${missingScenes * (costs.creditsPerStill || 8)} credits`;
    $('[data-paint-missing]').disabled = !caps.visuals || missingScenes === 0;
    const batch = current.sceneBatch;
    $('[data-scene-batch-status]').textContent = !batch ? '' : batch.status === 'interrupted'
      ? 'Batch interrupted. Check saved tasks in Storyboard before painting missing scenes.'
      : paintedCount(batch) + (batch.errors.length ? ` · Check Storyboard: ${batch.errors.map(error => `${error.beat}: ${error.message}`).join('; ')}` : '');
    $('[data-scene-meta]').textContent = caps.visuals
      ? `Runway: ~${costs.creditsPerStill} credits per painted still, ${costs.creditsPerVideoSecond} credits per animated second (a 5 s motion ≈ ${5 * costs.creditsPerVideoSecond}), ${costs.creditsPerMotionSecond} credits per second of moving backdrop${costs.creditsPerArtMotionSecond ? ` (${costs.creditsPerArtMotionSecond} when a remix move studies your project art)` : ''}. It stops at the ${costs.reserve}-credit reserve. Paint and check a still before animating it.`
      : 'Runway is not connected on the worker; add art and recordings by CID or upload.';
    $('[data-poster]').hidden = !caps.poster;
    $('[data-motion-seconds]').value = current.motion?.seconds || 8;
    $('[data-motion-note]').value = current.motion?.note || '';
    drawMotion();
    const job = current.videoJob || current.videoFailure;
    $('[data-video-recovery]').hidden = !job;
    $('[data-resume-video]').hidden = !current.videoJob;
    $('[data-video-progress]').textContent = job ? `Runway · ${job.taskId} · ${job.status} ${Math.round(job.progress * 100)}% · ${job.error || ''}` +
      (job.refunded ? ` · ↩ Runway refunded ${job.refunded} credits` : '') : '';
    const preview = current.preview;
    const pv = $('[data-preview-video]');
    pv.hidden = !preview;
    if (preview && pv.getAttribute('src') !== `${service()}${preview.url}`) pv.src = `${service()}${preview.url}`;
    const beatName = id => { const k = current.beats.findIndex(b => b.id === id); return k < 0 ? 'a beat' : `beat ${k + 1}`; };
    const artNote = (record, safe = text => text) => !record?.art ? '' : ` · ✨ ${record.art.shown} art drift${record.art.shown === 1 ? '' : 's'}` +
      (record.art.skipped?.length ? ` · ⚠️ left out ${record.art.skipped.map(piece => safe(piece.label)).join(', ')} (could not read the image)` : '');
    $('[data-preview-meta]').textContent = preview ? `Preview of ${preview.beat ? beatName(preview.beat) : 'the whole ad'} · ${preview.seconds}s · low resolution, no credits strip` +
      artNote(preview) + (preview.stale ? ' · ⚠️ older than the current edits' : '') : '';
    drawCutTimeline();
    const cut = current.render;
    const video = $('[data-cut]');
    video.hidden = !cut;
    if (cut && video.getAttribute('src') !== `${service()}${cut.url}`) video.src = `${service()}${cut.url}`;
    $('[data-cut-meta]').innerHTML = !cut ? 'The final cut renders on the worker in a few minutes; no AI credits.'
      : `${cut.seconds}s · credits ${cut.credits ? 'rolling' : 'off'} · ${(cut.bytes / 1048576).toFixed(1)} MB` +
        (cut.stretched?.length ? ` · stretched ${cut.stretched.map(s => `${beatName(s.id)} +${s.by}s`).join(', ')}` : '') + artNote(cut, esc) +
        (cut.stemUrl ? ` · <a href="${service()}${cut.stemUrl}" download>narration stem</a>` : '') +
        (cut.note ? ` · 📝 ${esc(cut.note)}` : '') +
        (cut.stale ? cut.restoredAt ? ' · ↩ an earlier cut you chose; edits made after it are not in it'
          : ' · ⚠️ edited since this render; render again to include the changes' : '');
    const cuts = current.cuts || [];
    $('[data-cut-history]').hidden = !cuts.length;
    $('[data-cut-history]').innerHTML = cuts.length ? `<h4>🗂 Earlier cuts ${i(`The last ${inbox.maxCuts || 3} final cuts are kept beside the current one. Using one swaps it with the current cut; nothing is deleted. The oldest is removed when a newer render would make more than ${inbox.maxCuts || 3}.`)}</h4>
      <div class="ads-scenes">${cuts.map(c => `<figure class="ads-scene"><video src="${service()}${c.url}" preload="none" controls playsinline></video>
        <figcaption>${esc(when(c.at))} · ${c.seconds}s</figcaption>${c.note ? `<small>📝 ${esc(c.note)}</small>` : ''}
        <button type="button" class="ads-btn ads-ghost" data-restore-cut="${esc(c.file)}">↩ Use this cut</button></figure>`).join('')}</div>` : '';
    const s = current.spend || {};
    const b = inbox.balances || {};
    $('[data-costs]').textContent = `🧾 This ad: DBusker ${s.scriptTokens || 0} tokens (< $0.01) · ElevenLabs ${s.voiceCharacters || 0} characters${s.unmeteredReadings ? ` + ${s.unmeteredReadings} re-voice(s) with cost not reported` : ''} · Runway ${s.runwayCredits || 0} credits (~$${((s.runwayCredits || 0) / 100).toFixed(2)})` +
      (inbox.budget ? ` · 💳 Your week: $${inbox.budget.spentUsd.toFixed(2)} of $${inbox.budget.capUsd} AI budget used` +
        (inbox.budget.resetsAt ? `, frees up ${when(inbox.budget.resetsAt)}` : '')
        : ` · Left: ${b.voiceCharacters ?? '?'} characters, ${b.runwayCredits ?? '?'} Runway credits`);
    projectArtPanel?.sync();
    gate();
    showStep(changed ? remix ? 'board' : 'direct' : step, false);
  };
  const when = at => at ? new Date(at).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '';

  // Moving backdrop: an ordered camera path through credited, single-file images.
  let motionChoices = [];
  let motionKey = '';
  const motionPlan = () => motionEdit || { seeds: (current.motion?.seeds || []).map(seed => ({ ...seed })),
    seconds: current.motion?.seconds || 8, note: current.motion?.note || '' };
  const motionCandidates = () => {
    const seen = new Set(), list = [];
    const add = (uri, label, local = null) => {
      if (local) {
        if (seen.has(local.file)) return;
        seen.add(local.file);
        list.push({ ...local, uri: '', label: String(label || 'image').slice(0, 60) });
        return;
      }
      if (!singleCid(uri) || seen.has(uri)) return;
      seen.add(uri);
      list.push({ uri, label: String(label || 'image').slice(0, 60) });
    };
    for (const asset of current.projectArt?.manifest.assets || []) add(asset.uri, asset.label);
    if (current.remix) list.unshift({ uri: `studio:${current.remix.frame}`, label: 'Original ending' });
    for (const scene of current.scenes) if (scene.kind === 'image' && scene.role !== 'poster' && scene.by &&
      readPeople().some(person => person.name === scene.by)) {
      if (scene.uri) add(scene.uri, scene.label);
      else if (scene.file && scene.url) add('', scene.label, { file: scene.file, url: scene.url });
    }
    const credited = new Set(current.collaborators.flatMap(person => (person.files || []).map(file => file.uri)));
    for (const [uri, label] of [[current.production.visualSeedUri, 'Palette'], [CANOPY_FOREST, 'Canopy Art A · rainforest']]) {
      if (credited.has(uri)) add(uri, label);
    }
    return list;
  };
  // A remix move that studies the project art is filmed on Kling 4.0, billed at its own rate and rounded up per move.
  const moveRate = () => current.remix && morphArt(current).length && inbox.costs?.creditsPerArtMotionSecond ||
    inbox.costs?.creditsPerMotionSecond || 9;
  const motionCost = plan => {
    const filmed = (from, to) => (current.motion?.segments || []).some(seg => seg && seg.from === from && seg.to === to && seg.seconds === plan.seconds);
    const moves = plan.seeds.slice(1).map((to, k) => filmed(plan.seeds[k].uri, to.uri));
    const toFilm = moves.filter(done => !done).length;
    return { moves: moves.length, toFilm, credits: toFilm * moveCredits(plan.seconds, moveRate()) };
  };
  const drawMotion = () => {
    const plan = motionPlan(), max = inbox.maxMotionSeeds || 9, rate = moveRate();
    motionChoices = motionCandidates();
    const m = current.motion;
    const key = JSON.stringify([plan, m, motionChoices]);
    if (key === motionKey) return;
    motionKey = key;
    $('[data-motion-pick]').innerHTML = motionChoices.length ? motionChoices.map((c, n) =>
      `<button type="button" class="ads-motion-choice" data-motion-add="${n}" title="${c.file ? 'Pin this painted still and add it to the camera path' : 'Add this image to the camera path'}">
        <img src="${c.file ? esc(`${service()}${c.url}`) : seedSrc(c.uri)}" alt="" loading="lazy">
        <span>${c.file ? '📌 ' : '＋ '}${esc(c.label)}</span></button>`).join('')
      : '<p class="ads-meta">No credited single-file images yet. Pin the project art library in People, art &amp; music, or place images on beats.</p>';
    $('[data-motion-seeds]').innerHTML = plan.seeds.map((seed, n) => `<li data-motion-seed="${n}">
      <img src="${seedSrc(seed.uri)}" alt="" loading="lazy"><span>${esc(seed.label || 'image')}</span>
      <button type="button" class="ads-btn ads-ghost" data-motion-up aria-label="Move ${esc(seed.label || 'image')} earlier">↑</button>
      <button type="button" class="ads-btn ads-ghost" data-motion-remove aria-label="Remove ${esc(seed.label || 'image')}">✕</button></li>`).join('');
    const cost = motionCost(plan);
    $('[data-motion-cost]').textContent = plan.seeds.length < 2 ? `Choose at least 2 images, up to ${max}.`
      : `${cost.moves} move${cost.moves === 1 ? '' : 's'} × ${plan.seconds} s = ${cost.moves * plan.seconds} s of backdrop · ` +
        (cost.toFilm ? `${cost.toFilm} to film ≈ ${cost.credits} Runway credits (~$${(cost.credits / 100).toFixed(2)})` : 'nothing new to film') +
        (cost.moves > cost.toFilm ? ` · ${cost.moves - cost.toFilm} already filmed and kept` : '') +
        (current.remix && plan.seeds[0].uri !== `studio:${current.remix.opening}` ?
          `. Starts after the original at ${motionOrigin(current.beats, false)}s.` : '. It spans the whole ad.');
    const pairs = m ? m.seeds.slice(1).map((to, k) => ({ from: m.seeds[k], to, seg: m.segments[k] })) : [];
    $('[data-motion-segments]').innerHTML = pairs.map(({ from, to, seg }, k) => `<figure class="ads-scene" data-segment="${k}">
      ${seg ? `<video src="${service()}${seg.url}" preload="metadata" muted playsinline controls></video>` : '<div class="ads-pending">⏳ not filmed yet</div>'}
      <figcaption>${k + 1}. ${esc(from.label || 'image')} → ${esc(to.label || 'image')}</figcaption>
      ${seg ? `<button type="button" class="ads-btn ads-ghost" data-motion-redo="${k}">🔁 Film again · ~${moveCredits(seg.seconds, rate)} credits</button>` : ''}</figure>`).join('');
    const backdrop = $('[data-motion-video]');
    backdrop.hidden = !m?.url;
    if (m?.url && backdrop.getAttribute('src') !== `${service()}${m.url}`) backdrop.src = `${service()}${m.url}`;
  };
  const editMotion = change => {
    motionEdit ||= structuredClone(motionPlan());
    change(motionEdit);
    markDirty();
    drawMotion();
    gate();
  };

  const STEP_ICON = Object.fromEntries(STEPS.map(([id, icon]) => [id, icon]));
  const readiness = () => {
    const value = selector => $(selector).value.trim();
    const lines = current.beats.some(b => b.line.trim());
    const cut = current.render;
    return { direction: !!(value('[data-field="title"]') && value('[data-field="prompt"]')),
      people: readPeople().some(p => p.name), lines,
      voice: !!$('[data-voice]').value,
      takes: lines && current.beats.every(b => !b.line.trim() || !!(b.pending === null ? null : b.pending || b.take)),
      scenes: current.scenes.length > 0 || !!current.motion?.file,
      cut: !!cut && (!cut.stale || !!cut.restoredAt), minted: current.minted?.status === 'minted' };
  };
  const gate = () => {
    if (!current || !inbox) { $('[data-archive]').disabled = true; $('[data-copy]').disabled = true; return; }
    const caps = inbox.capabilities || {};
    const has = readiness();
    const done = { direct: has.direction, people: has.people, voice: has.voice, board: has.takes, scenes: has.scenes, cut: has.cut,
      mint: !!current.submission };
    const attention = {
      voice: has.lines && current.beats.some(beat => beat.line.trim() && !beat.take) && !has.voice,
      board: Object.keys(current.sceneJobs || {}).length || current.beats.some(beat => beat.line.trim() && !beat.take && !beat.pending) ||
        current.beats.some(beat => lineMeter(beat, speed()).over),
      scenes: current.videoJob || current.videoFailure || current.remix?.stemError ||
        ['partial', 'interrupted'].includes(current.sceneBatch?.status),
      cut: Boolean(current.render?.stale),
    };
    drawPromote();
    let next = null;
    for (const [id, , label] of STEPS) {
      const missing = (NEEDS[id] || []).filter(([need]) => !has[need]);
      const section = $(`#ads-${id}`);
      section.inert = missing.length > 0;
      section.classList.toggle('ads-locked', missing.length > 0);
      const banner = $(`[data-lock="${id}"]`);
      const html = missing.length ? `<span>🔒 ${esc(label)} opens after:</span> ${missing.map(([, step, text]) =>
        `<button type="button" class="ads-btn ads-ghost" data-jump="${step}">${STEP_ICON[step]} ${esc(text)}</button>`).join('')}` : '';
      if (banner && banner.dataset.html !== html) { banner.dataset.html = html; banner.innerHTML = html; }
      if (banner) banner.hidden = !html || step !== id;
      const li = $(`[data-road="${id}"]`);
      li.classList.toggle('done', !!done[id]);
      li.classList.toggle('locked', missing.length > 0);
      li.classList.toggle('needs-attention', !!attention[id]);
      li.title = missing.length ? `First: ${missing.map(m => m[2]).join('; ')}` :
        attention[id] ? 'Needs attention' : done[id] ? 'Done' : '';
      li.querySelector('[data-road-state]').textContent = missing.length ? '🔒' : attention[id] ? '!' : done[id] ? '✓' : '';
      if (!next && !missing.length && !done[id]) next = id;
    }
    dialog.querySelectorAll('[data-road]').forEach(li => li.classList.toggle('next', li.dataset.road === next));
    const lines = current.beats.filter(b => b.line.trim());
    $('[data-quick]').hidden = !lines.length;
    const voiceId = $('[data-voice]').value;
    const demo = voiceId && firstVoiceSampleBeat(current, readProduction(), voiceId);
    $('[data-voice-sample]').disabled = !caps.voice || !voiceId;
    $('[data-voice-sample]').textContent = demo ? '① Hear one beat' : 'Hear a test line';
    $('[data-voice-summary]').textContent = !voiceId ? 'Select, record or design a voice first.' :
      demo ? `Audition: ${demo.label} · one line at most.` : 'Test this voice on one short line without changing any beat.';
    $('[data-sample-mic]').disabled = $('[data-design-go]').disabled = !caps.voice;
    const grant = $('[data-permission-kind]').value;
    const speaker = current.beats.find(b => b.id === $('[data-source-speaker]').value)?.original;
    const ownSpeaker = !!speaker?.speakerWallet && speaker.speakerWallet === openingWallet;
    $('[data-permission-kind] option[value="self"]').disabled = !ownSpeaker;
    $('[data-match-speaker]').disabled = !current.remix?.vocals || !speaker || !grant || (grant === 'self' && !ownSpeaker) ||
      !$('[data-grant-confirm]').checked || !$('[data-grantor]').value.trim() || !$('[data-grant-date]').value ||
      grant === 'written' && (!caps.reviewGrants || !$('[data-grant-link]').value.trim());
    for (const panel of dialog.querySelectorAll('[data-audition]')) panel.hidden = !panel.childElementCount || panel.dataset.audition !== voiceId;
    $('[data-voice-rest]').hidden = true;
    if (lines.length) {
      const pending = current.beats.filter(b => needsLockedTake(b, readProduction(), voiceId));
      const ready = !!demo && current.canopySample?.beat === demo.id &&
        current.canopySample?.file === demo.take?.file && !pending.includes(demo);
      $('[data-quick-sample]').disabled = !caps.voice || !demo;
      $('[data-quick-cut]').disabled = !caps.voice || !ready;
      $('[data-voice-rest]').hidden = !caps.voice || !ready || !pending.length;
      $('[data-voice-rest]').textContent = `② Voice ${pending.length} remaining line${pending.length === 1 ? '' : 's'}`;
      $('[data-quick-summary]').textContent = !voiceId
        ? 'Choose, design or record a voice in Voice. No need to read every line.'
        : !demo ? 'Every narrated beat already has a take. Add a new line or re-voice a beat directly.'
          : `Sample beat: ${demo.label}. ${ready ? `${pending.length} line(s) still need this voice.`
            : 'Hear ① first. Locked recordings stay as they are.'}`;
    }
    dialog.querySelectorAll('[data-script]').forEach(el => { el.disabled = !caps.script ||
      el.dataset.script === 'storyboard' && current.beats.some(b => keepsRecording(b) || b.original?.original); });
    $('[data-weekly-brief]').disabled = !caps.weeklyBrief;
    dialog.querySelectorAll('.ads-beat[data-beat]').forEach(card => {
      const beat = current.beats.find(b => b.id === card.dataset.beat);
      if (!beat) return;
      card.querySelector('[data-voice-beat]').disabled = !caps.voice || !beat.line.trim() || keepsRecording(beat);
      card.querySelector('[data-split-beat]').disabled = !!(beat.take || beat.original);
      card.querySelector('[data-beat-up]').disabled = current.beats[0] === beat;
    });
    dialog.querySelectorAll('[data-record-beat]').forEach(el => { el.disabled = !caps.voice; });
    $('[data-voice-all]').disabled = !caps.voice;
    dialog.querySelectorAll('[data-paint-beat], [data-repaint-beat], [data-paint-missing], [data-animate]').forEach(el => { el.disabled ||= !caps.visuals; });
    dialog.querySelectorAll('[data-s="screen"]').forEach(el => {
      el.disabled = current.scenes[Number(el.closest('[data-index]').dataset.index)]?.uri === CANOPY_DEMO;
    });
    const plan = motionPlan(), cost = motionCost(plan);
    if (current.remix) {
      const whole = $('[data-whole]').value === 'whole';
      const seconds = Number($('[data-motion-seconds]').value);
      const { moves, missing, repaint, toFilm } = remixPath({ ...current, remix: { ...current.remix, whole } }, seconds);
      const art = morphArt(current).length;
      const credits = (missing.length + repaint.length) * inbox.costs.creditsPerStill + toFilm * moveCredits(seconds, moveRate());
      const start = motionOrigin(current.beats, whole);
      const blocked = !caps.visuals ? 'Runway is unavailable.' : !has.takes ? 'Finish the new lines in Storyboard or Voice first.' :
        !Number.isInteger(seconds) || seconds < 3 || seconds > 15 ? 'Use 3–15 seconds per move.' :
        current.videoJob ? 'Resume the saved video first.' : moves < 1 || moves >= inbox.maxMotionSeeds ? 'Use 1–8 moves.' :
          $('[data-extend]').checked && !current.music && !current.remix.bed ? 'Separate the background or turn it off.' :
            [...missing, ...repaint].some(id => current.sceneJobs?.[id]) ? 'Resolve the saved still on its beat first.' : '';
      $('[data-remix-plan]').textContent = `${start ? `Motion starts at ${start}s` : 'Full-length motion'} · ${missing.length} stills` +
        `${repaint.length ? ` + ${repaint.length} reshaped around your art` : ''} + ${toFilm} new moves × ${seconds}s · ${art} library images. ${blocked}`;
      $('[data-remix-render]').disabled = !!blocked;
      $('[data-remix-render]').textContent = `🎬 Paint, film & render · up to ${credits} Runway credits`;
    }
    dialog.querySelectorAll('[data-motion-add]').forEach(el => { el.disabled = plan.seeds.length >= (inbox.maxMotionSeeds || 9); });
    dialog.querySelectorAll('[data-motion-up]').forEach((el, n) => { el.disabled = n === 0; });
    dialog.querySelectorAll('[data-motion-redo], [data-animate]').forEach(el => { el.disabled = !caps.visuals || !!current.videoJob; });
    $('[data-motion-go]').disabled = !!current.videoJob || !caps.visuals || plan.seeds.length < 2 || (!cost.toFilm && !!current.motion?.file && !motionEdit);
    dialog.querySelectorAll('[data-motion-seconds],[data-motion-note],[data-motion-clear],[data-motion-remove],[data-motion-up],[data-motion-add]').forEach(el => {
      if (current.videoJob?.kind === 'motion') el.disabled = true;
      else if (!el.matches('[data-motion-up],[data-motion-add]')) el.disabled = false;
    });
    $('[data-motion-go]').title = caps.visuals ? '' : 'Runway is not connected on the worker';
    $('[data-motion-clear]').hidden = !current.motion && !motionEdit?.seeds.length;
    $('[data-submit-render]').disabled = !has.cut || dirty;
  };
  const busy = on => {
    busyNow = on;
    dialog.setAttribute('aria-busy', String(on));
    if (on) dialog.querySelectorAll('button:enabled, select:enabled, input:enabled, textarea:enabled').forEach(el => {
      if (!el.matches('[data-close]')) { el.disabled = true; el.dataset.busy = '1'; }
    });
    else dialog.querySelectorAll('[data-busy]').forEach(el => { el.disabled = false; delete el.dataset.busy; });
    if (!on) gate();
  };

  const run = async (command, message, { throwOnError = false } = {}) => {
    const version = walletVersion;
    clearTimeout(saveTimer);
    busy(true);
    say(message);
    if (command.action === 'save') {
      $('[data-save-status]').textContent = 'Saving…';
      $('[data-save-retry]').hidden = true;
    }
    let taskPollTimer = null, taskPollInFlight = false, refreshed = false;
    if (RUNWAY_ACTIONS.includes(command.action)) {
      const status = [...dialog.querySelectorAll('[data-runway-status]')].find(el => el.dataset.runwayStatus === command.beatId);
      if (status && command.action !== 'scene-batch') { status.hidden = false; status.textContent = 'Starting Runway task…'; }
      const refreshTask = async () => {
        if (taskPollInFlight || version !== walletVersion || !busyNow || !dialog.open) return;
        taskPollInFlight = true;
        try {
          const snapshot = await studioCommand({ action: 'inbox' }, true);
          if (!taskPollTimer || version !== walletVersion) return;
          const latest = snapshot.inbox.drafts.find(draft => draft.id === command.id);
          if (!latest) return;
          for (const node of dialog.querySelectorAll('[data-runway-status]')) {
            const job = latest.sceneJobs?.[node.dataset.runwayStatus];
            if (job) {
              node.hidden = false;
              node.textContent = `Runway task ${job.taskId || 'starting'} · ${job.status}${job.progress ? ` · ${Math.round(job.progress * 100)}%` : ''}`;
            } else if (latest.scenes.some(s => s.beat === node.dataset.runwayStatus && s.provider === 'runway')) {
              node.textContent = '✓ Painted';
            }
          }
          const { videoJob, sceneBatch } = latest;
          if (videoJob) {
            const text = `${videoJob.taskId} · ${videoJob.status} · ${Math.round(videoJob.progress * 100)}%`;
            $('[data-video-recovery]').hidden = false;
            $('[data-video-progress]').textContent = text;
            say(`${message} ${text}`);
          } else if (sceneBatch?.status === 'running') {
            const progress = Object.values(latest.sceneJobs).map(j => `${j.label}: ${j.status} ${Math.round(j.progress * 100)}%`);
            $('[data-scene-batch-status]').textContent = [paintedCount(sceneBatch), ...progress].join(' · ');
            say($('[data-scene-batch-status]').textContent);
          }
        } catch (error) {
          if (!taskPollTimer || version !== walletVersion) return;
          const node = [...dialog.querySelectorAll('[data-runway-status]')].find(el => el.dataset.runwayStatus === command.beatId);
          if (node) { node.hidden = false; node.textContent = `Runway progress unavailable: ${error.message}`; }
          else say(`${message} Progress unavailable: ${error.message}`);
        } finally { taskPollInFlight = false; }
      };
      taskPollTimer = setInterval(() => void refreshTask(), 3000);
    }
    let succeeded = false;
    try {
      if (saving) await saving;
      if (version !== walletVersion) return;
      if (command.collect) {
        delete command.collect;
        command.draft = collect();
        if (command.action === 'remix-path') delete command.draft.motion;
      }
      const result = await studioCommand(command);
      if (version !== walletVersion) return;
      inbox = result.inbox;
      if (result.draft && !result.draft.archived) current = result.draft;
      else if (current) current = inbox.drafts.find(d => d.id === current.id) || null;
      if (!current || current.archived) current = inbox.drafts.find(d => !d.archived) || null;
      say('');
      succeeded = true;
      return result;
    } catch (error) {
      if (version !== walletVersion) return;
      say(error.message);
      if (RUNWAY_ACTIONS.includes(command.action) || ['voice', 'voice-rest', 'cut', 'remix'].includes(command.action)) {
        try {
          const snapshot = await studioCommand({ action: 'inbox' }, true);
          if (version !== walletVersion) return;
          const latest = snapshot.inbox.drafts.find(d => command.action === 'remix'
            ? d.creationKey === command.requestId : d.id === command.id);
          if (latest && latest.updatedAt !== current?.updatedAt) {
            inbox = snapshot.inbox;
            current = latest;
            refreshed = true;
          }
        } catch (refreshError) {
          if (version === walletVersion) say(`${error.message} · Check saved work before retrying: ${refreshError.message}`);
        }
      }
      if (command.action === 'save') {
        $('[data-save-status]').textContent = 'Couldn’t save your changes.';
        $('[data-save-retry]').hidden = false;
      }
      if (throwOnError) throw error;
    } finally {
      clearInterval(taskPollTimer);
      taskPollTimer = null;
      if (version === walletVersion) {
        busy(false);
        if (succeeded || refreshed) {
          fill();
          savedStatus();
        } else if (command.action !== 'save' && dirty) markDirty();
      }
    }
  };
  const act = (action, message, extra = {}) => run({ action, id: current.id, collect: true, ...extra }, message);
  const savedStatus = () => {
    $('[data-save-status]').textContent = `Saved ✓ ${new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`;
    $('[data-save-retry]').hidden = true;
  };
  // Only reuse a live session. Background saves never sign, pin files, disable controls or replace focused inputs.
  const autoSave = async () => {
    const version = walletVersion, revision = edits;
    if (saving) await saving;
    if (version !== walletVersion || revision !== edits || !current || busyNow || !dirty) return;
    $('[data-save-status]').textContent = 'Saving…';
    try {
      const result = await studioCommand({ action: 'save', id: current.id, draft: collect() }, true);
      if (version !== walletVersion || revision !== edits || busyNow) return;
      inbox = result.inbox;
      current = result.draft;
      dirty = false;
      savedStatus();
      const option = $('[data-draft]').selectedOptions[0];
      if (option) option.textContent = `${current.title} · ${current.id.slice(-4)}`;
      for (const card of dialog.querySelectorAll('.ads-beat[data-beat]')) {
        const beat = current.beats.find(b => b.id === card.dataset.beat);
        if (beat && !beat.take) card.querySelector('[data-active-take]')?.remove();
      }
      gate();
    } catch (error) {
      if (version !== walletVersion || revision !== edits || busyNow) return;
      $('[data-save-status]').textContent = `Not saved · ${error.message}`;
      $('[data-save-retry]').hidden = false;
    }
  };
  const markDirty = () => {
    edits++;
    dirty = true;
    clearTimeout(saveTimer);
    $('[data-save-status]').textContent = 'Unsaved changes';
    $('[data-save-retry]').hidden = true;
    saveTimer = setTimeout(() => {
      const pending = autoSave();
      saving = pending;
      pending.finally(() => { if (saving === pending) saving = null; });
    }, 1400);
  };

  const loadVoices = async (silent = false) => {
    if (voicesLoading || voicesLoaded || !inbox?.capabilities?.voice) return;
    const version = walletVersion;
    voicesLoading = true;
    let result;
    try {
      result = await studioCommand({ action: 'voices' }, silent);
      if (!Array.isArray(result.voices)) throw new Error('The voice library is unavailable. Refresh voices to retry.');
    } catch (error) {
      if (version === walletVersion) say(error.message);
      return;
    } finally { if (version === walletVersion) voicesLoading = false; }
    if (version !== walletVersion || !current) return;
    voicesLoaded = true;
    voiceLibrary = result.voices;
    const saved = $('[data-voice]').value;
    $('[data-voice]').innerHTML = '<option value="">Choose a voice…</option>' + result.voices.map(v =>
      `<option value="${esc(v.voiceId)}">${esc(v.name)}${v.contributor ? ` · ${esc(v.contributor.name)}` : ''}</option>`).join('');
    if (saved) {
      if (!result.voices.some(v => v.voiceId === saved)) {
        $('[data-voice]').add(new Option(current.readingVoice?.id === saved ? current.readingVoice.name : 'Saved voice', saved));
      }
      $('[data-voice]').value = saved;
    }
    if (!result.voices.length && !saved) say('No saved voice yet. Record once or design a character here.');
    if (!busyNow) gate();
  };

  const open = async () => {
    openingWallet = window._wallet.address.toLowerCase();
    dialog ||= wire(studioDialog());
    dialog.showModal();
    if (!inbox && !busyNow) {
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
      return person.wallet && identity === person.wallet.toLowerCase() || person.ens && identity === person.ens.toLowerCase() ||
        row.querySelector('[data-person="name"]').value === person.name;
    });
    if (!row) {
      if (rows.length >= MAX_AD_COLLABORATORS) throw new Error('Remove an unused collaborator before adding another');
      $('[data-people]').insertAdjacentHTML('beforeend', personRow({ ...person, files: [] }));
      row = $('[data-people]').lastElementChild;
    }
    const identity = row.querySelector('[data-person="identity"]');
    if (person.wallet && /^0x/i.test(identity.value) && identity.value.toLowerCase() !== person.wallet.toLowerCase()) {
      throw new Error('That name already has a different wallet. Use distinct contributor names.');
    }
    if (!identity.value && person.wallet) identity.value = person.wallet;
    const role = row.querySelector('[data-person="role"]');
    if (!role.value && person.role) role.value = person.role;
    if (file && ![...row.querySelectorAll('[data-file="uri"]')].some(el => el.value === file.uri)) {
      if (row.querySelectorAll('.ads-file').length >= MAX_COLLABORATOR_FILES) throw new Error('This contributor has reached the file limit');
      row.querySelector('[data-files]').insertAdjacentHTML('beforeend', fileRow(file));
    }
    refreshPeopleSelects();
    updateCredits();
    return row.querySelector('[data-person="name"]').value;
  };

  const recordReading = beat => {
    const narrator = $('[data-cue="narratorBy"]').value;
    if (!narrator) { showStep('voice'); say('Choose yourself in Narrated by before recording.'); return; }
    const id = current.id, beatId = beat?.id || 'sample', version = walletVersion;
    const active = () => version === walletVersion && dialog?.open && current?.id === id;
    closeRecorder = openReadingRecorder({ label: beat?.label || 'Voice sample', line: beat?.line || VOICE_READING,
      narrator, sample: !beat, hasVoice: !!beat && !!$('[data-voice]').value && !keepsRecording(beat),
      send: async (action, clip, requestId) => {
        if (!active()) throw new Error('Reopen the original ad to record a reading.');
        const saved = await run({ action: 'save', id, collect: true }, 'Saving the script and narrator…', { throwOnError: true });
        if (!active() || !saved?.session) throw new Error('Reopen the original ad before sending the reading.');
        const response = await fetch(`${service()}/api/ad-studio/reading/${id}/${beatId}/${action}/${requestId}`, {
          method: 'POST', headers: { authorization: `Bearer ${saved.session}`, 'content-type': clip.type },
          body: clip, signal: AbortSignal.timeout(120_000),
        });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || `Reading request failed (${response.status})`);
        if (!active()) throw new Error('The reading was saved to the original ad. Reopen it to continue.');
        current = result.draft;
        inbox = result.inbox;
        if (action === 'lock-reading') voicesLoaded = false;
        fill();
        return action === 'lock-reading' ? { pending: current.readingVoice.verificationPending } :
          { url: `${service()}${current.beats.find(b => b.id === beatId).take.url}` };
      } });
  };

  const saveBeats = async (edit, message) => {
    try {
      const draft = collect();
      edit(draft.beats);
      if (!draft.beats.length || draft.beats.length > inbox.maxBeats) throw new Error(`Use 1–${inbox.maxBeats} beats per ad.`);
      if (draft.beats.reduce((total, b) => total + b.seconds, 0) > inbox.maxSeconds + 1e-8) {
        throw new Error(`Shorten another beat first. The ad must fit in ${inbox.maxSeconds} seconds.`);
      }
      return await run({ action: 'save', id: current.id, draft }, message);
    } catch (error) { say(error.message); }
  };
  const saveTimelineBoundary = async (rightIndex, delta) => {
    const source = current.preview?.timeline;
    if (!source || current.preview.stale || current.preview.beat) {
      say('Build a fresh whole-ad preview before adjusting its timing.');
      return;
    }
    try {
      const base = source.beats.map((beat, index) => ({ ...beat, ...current.beats[index],
        start: beat.start, seconds: beat.seconds, index, locked: beat.locked }));
      const adjusted = adjustBoundary(base, rightIndex, delta);
      let start = 0;
      timelineOverride = { duration: source.duration, beats: adjusted.map((beat, index) => {
        const row = { ...source.beats[index], seconds: beat.seconds, start };
        start += beat.seconds;
        return row;
      }) };
      drawCutTimeline();
      const changed = new Map([
        [base[rightIndex - 1].id, adjusted[rightIndex - 1].seconds],
        [base[rightIndex].id, adjusted[rightIndex].seconds],
      ]);
      const saved = await saveBeats(beats => beats.forEach(beat => {
        if (changed.has(beat.id)) beat.seconds = changed.get(beat.id);
      }), 'Saving the two beat timings…');
      if (!saved) { timelineOverride = null; drawCutTimeline(); }
    } catch (error) {
      timelineOverride = null;
      drawCutTimeline();
      say(error.message);
    }
  };
  const insertBeat = async at => {
    const result = await saveBeats(beats => beats.splice(at, 0,
      { id: '', label: 'New beat', seconds: 6, music: 'bed', line: '', visual: '' }), 'Adding a beat…');
    if (result) $(`[data-beat="${current.beats[at].id}"] [data-b="line"]`).focus();
  };

  function wire(el) {
    dialog = el;
    projectArtPanel = mountProjectArt(dialog, { people: readPeople, draft: () => current,
      libraries: () => inbox.drafts, upload: uploader, busy, say,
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
    // Locks and step badges follow typing; while a request runs, busy() owns the disabled state.
    dialog.addEventListener('input', event => {
      if (busyNow) return;
      if (event.target.matches('[data-field],[data-cue],[data-voice],[data-b],[data-s],[data-person],[data-file],[data-rolling],' +
          '[data-music-field],[data-link-url],[data-link-label],[data-link-icon],[data-weekly-note],[data-extend],[data-whole]') ||
          event.target.closest('.ads-sale')) markDirty();
      gate();
    });
    dialog.addEventListener('change', () => { if (!busyNow) gate(); });
    dialog.addEventListener('close', () => {
      for (const player of el.querySelectorAll('audio, video')) player.pause();
      if (dialog === el) { closeRecorder?.(); closeRecorder = null; }
    });
    for (const menu of dialog.querySelectorAll('.ads-weekly-menu')) menu.addEventListener('toggle', () => {
      if (menu.open) for (const other of el.querySelectorAll('.ads-weekly-menu')) if (other !== menu) other.open = false;
    });
    $('[data-prev]').onclick = () => showStep(STEPS[STEPS.findIndex(([key]) => key === step) - 1][0]);
    $('[data-next]').onclick = () => showStep(STEPS[STEPS.findIndex(([key]) => key === step) + 1][0]);
    dialog.addEventListener('click', event => {
      const jump = event.target.closest('[data-jump]');
      if (jump) {
        event.preventDefault();
        if (current) showStep(jump.dataset.jump);
        return;
      }
      if (!event.target.closest('.ads-weekly-menu')) for (const menu of el.querySelectorAll('.ads-weekly-menu')) menu.open = false;
      const help = event.target.closest('[data-help]');
      if (!help) return;
      event.preventDefault();
      const expanded = help.getAttribute('aria-expanded') !== 'true';
      help.setAttribute('aria-expanded', String(expanded));
      help.nextElementSibling.hidden = !expanded;
    });
    $('[data-close]').addEventListener('click', async () => {
      if (dirty && current && (busyNow || !await act('save', 'Saving before closing…'))) return;
      dialog.close();
    });
    $('[data-save-retry]').addEventListener('click', () =>
      void run({ action: 'save', id: current.id, collect: true }, 'Saving your changes…'));
    dialog.addEventListener('cancel', event => {
      if (!dirty || !current) return;
      event.preventDefault();
      $('[data-close]').click();
    });
    dialog.querySelectorAll('[data-new]').forEach(b => b.addEventListener('click', async () => {
      if (current && !await act('save', 'Saving this ad before starting another…')) return;
      await run({ action: 'new', template: 'blank', requestId: crypto.randomUUID() }, 'Starting a new ad…');
    }));
    const prepare = async dmtv => {
      const value = dmtv ? inbox.dmtv : $('[data-remix-cid]').value.trim() || $('[data-remix-select]').value;
      if (!value) { say('Choose a finished ad or paste a video CID.'); return; }
      const remix = value.startsWith('draft:') ? { draft: value.slice(6) } : { cid: cidOf(value) };
      if (remix.cid === inbox.dmtv) remix.endingDraft = $('[data-ending]').value;
      $('[data-remix-menu]').open = false;
      if (dirty && !await act('save', 'Keeping the current ad before preparing a remix…')) return;
      const key = `dvert-remix:${openingWallet}:${JSON.stringify(remix)}`;
      const requestId = sessionStorage.getItem(key) || crypto.randomUUID();
      sessionStorage.setItem(key, requestId);
      const result = await run({ action: 'remix', remix, requestId }, 'Reading the video, transcribing its speakers and separating the background…');
      if (!result && current?.creationKey !== requestId) return;
      sessionStorage.removeItem(key);
      $('[data-remix-cid]').value = '';
      showStep('board');
      say(current.remix.stemError || '✓ Original audio locked. Review the ending, then choose Scenes & motion to film.');
    };
    $('[data-remix-dmtv]').onclick = () => void prepare(true);
    $('[data-remix-go]').onclick = () => void prepare(false);
    $('[data-remix-select]').onchange = () => { $('[data-remix-cid]').value = ''; };
    $('[data-ending]').onchange = event => {
      $('[data-remix-dmtv]').textContent = `❄ Prepare DMTv #194${event.target.value ? '' : ' · sample ending'}`;
    };
    $('[data-archive]').addEventListener('click', async () => {
      if (current) await act('archive', 'Archiving without deleting…');
    });
    $('[data-copy]').addEventListener('click', async () => {
      if (!current || !await act('save', 'Saving this ad before copying it…')) return;
      await run({ action: 'copy', id: current.id }, 'Copying this ad as the start of the next one…');
      $('[data-field="title"]').focus();
    });
    $('[data-archive-list]').addEventListener('click', async event => {
      const gone = event.target.closest('[data-delete]')?.dataset.delete;
      if (gone) {
        const title = inbox.drafts.find(d => d.id === gone)?.title || 'this ad';
        if (confirm(`Delete “${title}” permanently? Its takes, renders and backdrop are removed unless another ad still uses them. This cannot be undone.`)) {
          await run({ action: 'delete', id: gone }, 'Deleting the archived ad…');
        }
        return;
      }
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
    $('[data-voice]').addEventListener('focus', () => void loadVoices(true));
    $('[data-refresh-voices]').addEventListener('click', () => { voicesLoaded = false; void loadVoices(); });
    $('[data-sample-mic]').onclick = () => recordReading();
    $('[data-voice-sample]').onclick = async () => {
      const demo = firstVoiceSampleBeat(current, readProduction(), $('[data-voice]').value);
      const result = await act(demo ? 'sample' : 'test-voice', demo ? `Voicing just “${demo.label}”…` : 'Voicing a short test line…');
      if (result) $('#ads-voice [data-audition]').scrollIntoView({ block: 'center' });
    };
    $('[data-voice-rest]').onclick = async () => {
      if (await act('voice-rest', 'Voicing the remaining lines and keeping locked takes…')) say('✓ New lines voiced. Review the storyboard or film the scenes.');
    };
    for (const keep of [true, false]) $(keep ? '[data-keep-all]' : '[data-revoice-all]').onclick = () => {
      void saveBeats(beats => beats.forEach((b, i) => {
        if (current.beats[i].original || current.beats[i].take?.uri) b.keep = keep;
      }), keep ? 'Restoring the original recordings…' : 'Marking lines to re-voice, keeping originals available…');
    };
    $('[data-design-go]').onclick = async () => {
      const traits = Object.fromEntries([...el.querySelectorAll('[data-trait]')].map(input => [input.dataset.trait, input.value]));
      if (await act('design-voice', 'Designing three original voices…', { design: { traits }, requestId: crypto.randomUUID() })) {
        $('[data-design-results]').scrollIntoView({ block: 'center' });
      }
    };
    $('[data-design-choices]').onclick = async event => {
      const choice = event.target.closest('[data-design-save]');
      if (!choice) return;
      const name = $('[data-design-name]').value.trim();
      if (!name) { say('Name your voice to save it.'); $('[data-design-name]').focus(); return; }
      const requestId = current.voiceDesign.requestId;
      if (await act('save-voice', `Saving “${name}” to your voices…`, { design: { name, choice: Number(choice.dataset.designSave) }, requestId })) {
        voicesLoaded = false;
        say(`✓ ${name} selected. Audition one line before voicing the others.`);
        $('[data-voice-sample]').focus();
      }
    };
    for (const input of el.querySelectorAll('[data-source-voice] input:not([data-grant-confirm]), [data-source-voice] select')) {
      input.addEventListener('input', () => { $('[data-grant-confirm]').checked = false; });
    }
    $('[data-match-speaker]').onclick = async () => {
      const permission = { confirmed: $('[data-grant-confirm]').checked, kind: $('[data-permission-kind]').value,
        grantor: $('[data-grantor]').value.trim(), date: $('[data-grant-date]').value, scope: $('[data-grant-scope]').value,
        document: $('[data-grant-link]').value.trim() };
      if (await act('match-speaker', 'Checking permission and preparing the selected speaker…',
        { permission, beatId: $('[data-source-speaker]').value, requestId: crypto.randomUUID() })) {
        voicesLoaded = false;
        $('[data-grant-confirm]').checked = false;
        gate();
        say('Permission recorded. Audition one beat against the source before voicing more lines.');
        $('[data-voice-sample]').focus();
      }
    };
    $('[data-add-link]').addEventListener('click', () => {
      try { appendLink(); } catch (error) { say(error.message); }
    });
    $('[data-ad-links]').addEventListener('click', event => {
      const remove = event.target.closest('[data-remove-link]');
      if (!remove) return;
      remove.closest('[data-ad-link]').remove();
      $('[data-add-link]').disabled = false;
      markDirty();
    });
    $('[data-ad-links]').addEventListener('change', event => {
      if (event.target.matches('[data-link-url], [data-link-icon]')) void checkLinkIcon(event.target.closest('[data-ad-link]'));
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
        showMeter(card.querySelector('[data-words]'), current.beats.find(b => b.id === card.dataset.beat), speed());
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
    $('[data-music-file]').addEventListener('change', async event => {
      const file = event.target.files[0], version = walletVersion;
      if (!file) return;
      event.target.value = '';
      busy(true);
      try {
        const uri = await pin(file);
        if (version !== walletVersion) return;
        $('[data-music-field="cid"]').value = cidOf(uri);
        $('[data-music-clear]').hidden = false;
        markDirty();
        say('Song pinned. Check its name, artist and credit.');
      } catch (error) { if (version === walletVersion) say(error.message); }
      finally { if (version === walletVersion) busy(false); }
    });
    $('[data-music-clear]').addEventListener('click', () => {
      const ownerName = $('[data-music-field="by"]').value;
      const music = current.music;
      const ownerRow = [...dialog.querySelectorAll('.ads-person')].find(row =>
        row.querySelector('[data-person="name"]').value === ownerName);
      if (ownerRow && music?.cid) {
        const uri = `ipfs://${music.cid}`;
        [...ownerRow.querySelectorAll('.ads-file')].forEach(file => {
          if (file.querySelector('[data-file="uri"]').value === uri &&
              file.querySelector('[data-file="role"]').value === `${music.name} (song)`.slice(0, 60)) file.remove();
        });
        const person = readPeople().find(entry => entry.name === ownerName);
        const usedElsewhere = current.beats.some(beat => beat.take?.by === ownerName) ||
          current.scenes.some(scene => scene.by === ownerName || scene.sourceBy === ownerName) ||
          $('[data-cue="narratorBy"]').value === ownerName || person?.files.length;
        if (!usedElsewhere && person?.role.trim().toLowerCase() === 'music') ownerRow.remove();
      }
      for (const field of ['name', 'artist', 'cid']) $(`[data-music-field="${field}"]`).value = '';
      $('[data-music-field="by"]').value = '';
      $('[data-platform-song]').value = '';
      $('[data-music-file]').value = '';
      const player = $('[data-music-player]');
      player.removeAttribute('src');
      player.load();
      player.hidden = true;
      $('[data-music-clear]').hidden = true;
      refreshPeopleSelects();
      markDirty();
      updateCredits();
      say('Song cleared. Other uses and contributor credits were kept.');
    });
    $('[data-cue="visualSeedUri"]').addEventListener('change', event => {
      const reference = $('[data-visual-reference]');
      reference.hidden = !event.target.value.trim();
      reference.src = `${GATEWAY}${cidOf(asUri(event.target.value))}`;
    });
    dialog.querySelectorAll('[data-cue-time]').forEach(b => b.addEventListener('click', () => {
      $(`[data-cue="${b.dataset.cueTime}"]`).value = $('[data-music-player]').currentTime.toFixed(1);
      markDirty();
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
        row.remove(); markDirty(); updateCredits(); refreshPeopleSelects();
      }
      else if (event.target.closest('[data-remove-file]')) { event.target.closest('.ads-file').remove(); markDirty(); }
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
        markDirty();
        say(`${file.name} pinned to this credit.`);
      } catch (error) { say(error.message); } finally { busy(false); }
    });
    $('[data-people]').addEventListener('input', event => {
      const row = event.target.closest('.ads-person');
      if (row && (event.target.matches('[data-person="name"], [data-person="identity"]'))) refreshWalletPreview(row);
      updateCredits();
      refreshPeopleSelects();
    });
    $('[data-rolling]').addEventListener('change', updateCredits);
    for (const field of ['creditText', 'creditStyle', 'robotLogos']) $(`[data-cue="${field}"]`).addEventListener('input', updateCredits);
    $('[data-field="title"]').addEventListener('input', updateCredits);

    $('[data-weekly-brief]').addEventListener('click', async () => {
      if (await act('weekly-brief', 'DBusker is checking this week’s public activity and drafting your ad…')) showStep('direct');
    });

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
        showMeter(card.querySelector('[data-words]'), beat, speed());
        card.querySelector('[data-voice-beat]').disabled = !beat.line.trim() || !inbox.capabilities?.voice;
        const splitButton = card.querySelector('[data-split-beat]');
        splitButton.hidden = sentences(beat.line).length < 2;
        splitButton.disabled = Boolean(beat.take || beat.original);
      }
      if (field === 'seconds' || field === 'label' || field === 'music') timeline();
    });
    $('[data-beats]').addEventListener('click', event => {
      const card = event.target.closest('[data-beat]');
      if (!card) return;
      const beatId = card.dataset.beat;
      const index = current.beats.findIndex(b => b.id === beatId);
      const beat = current.beats[index];
      if (event.target.closest('[data-insert]')) {
        void insertBeat(index + 1);
      } else if (event.target.closest('[data-original-scene]')) {
        void act('original-scene', 'Restoring the original footage…', { beatId });
      } else if (event.target.closest('[data-beat-remove]')) {
        if (current.beats.length === 1) { say('An ad needs at least one beat.'); return; }
        if ((beat.line || beat.take) && !confirm(`Remove beat ${index + 1}? Its pictures move to the first beat.`)) return;
        void saveBeats(beats => beats.splice(index, 1), 'Removing the beat…');
      } else if (event.target.closest('[data-beat-up]') && index > 0) {
        void saveBeats(beats => beats.splice(index - 1, 0, ...beats.splice(index, 1)), 'Reordering…');
      } else if (event.target.closest('[data-split-beat]')) {
        const parts = sentences(beat.line);
        if (parts.length < 2 || beat.take || beat.original) return;
        void saveBeats(beats => {
          const split = parts.map((line, part) => {
            const seconds = Math.max(2, Math.ceil((spoken(line) / (2.4 * speed()) + 1.2) * 10) / 10);
            if (seconds > 60 || line.length > 400) throw new Error('Add a sentence break to the longest line first (400 characters or 60 seconds).');
            return { ...beats[index], id: part ? '' : beat.id, label: part ? `${beat.label} ${part + 1}`.slice(0, 60) : beat.label, line, seconds };
          });
          beats.splice(index, 1, ...split);
        }, `Splitting this line into ${parts.length} beats…`);
      } else if (event.target.closest('[data-take-remove]')) {
        void saveBeats(beats => { beats[index].take = null; }, 'Removing the take…');
      } else if (event.target.closest('[data-record-beat]')) {
        if (!beat.line.trim()) {
          say('Type this beat’s line first.');
          card.querySelector('[data-b="line"]').focus();
          return;
        }
        recordReading(beat);
      } else if (event.target.closest('[data-voice-beat]')) {
        if (!beat.line.trim()) {
          say('Type this beat’s line first.');
          card.querySelector('[data-b="line"]').focus();
          return;
        }
        if (!$('[data-voice]').value) { showStep('voice'); say('Choose, record or design a voice first.'); return; }
        void act('voice', `Voicing line ${index + 1}…`, { beatId });
      } else if (event.target.closest('[data-paint-beat]')) {
        const resume = !!event.target.closest('[data-resume-scene]');
        void act(resume ? 'scene-resume' : 'scene', resume ? `Resuming Runway task for beat ${index + 1}…`
          : `Runway is painting a scene for beat ${index + 1}…`, { beatId });
      } else if (event.target.closest('[data-repaint-beat]')) {
        const sceneNote = card.querySelector('[data-scene-prompt]').value.trim();
        void act('scene-repaint', `Painting a replacement still for beat ${index + 1}; the current image stays until it succeeds…`,
          { beatId, sceneNote });
      } else if (event.target.closest('[data-preview-beat]')) {
        void act('preview', `Rendering a quick preview of beat ${index + 1}…`, { beatId })
          .then(r => { if (r) { showStep('cut'); $('[data-preview-video]').scrollIntoView({ block: 'center' }); } });
      }
    });
    $('[data-beats]').addEventListener('change', async event => {
      if (event.target.matches('[data-keep]')) {
        const id = event.target.closest('[data-beat]').dataset.beat;
        const keep = event.target.value === 'keep';
        const saved = await saveBeats(beats => { beats.find(b => b.id === id).keep = keep; },
          keep ? 'Restoring this recording…' : 'Keeping the original available and marking this line to re-voice…');
        if (!saved) event.target.value = keep ? 'replace' : 'keep';
        return;
      }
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
      const finale = current.beats.findIndex(b => ['finale', 'outro'].includes(b.music));
      void insertBeat(finale < 0 || current.remix ? current.beats.length : finale);
    });
    $('[data-save]').addEventListener('click', () => void act('save', 'Saving…'));
    $('[data-voice-all]').addEventListener('click', () => {
      if (!$('[data-voice]').value) { showStep('voice'); say('Choose, record or design a voice first.'); return; }
      void act('voice', 'Voicing every line without a take…', { beatId: 'all' });
    });

    // Scenes.
    $('[data-scenes]').addEventListener('input', event => {
      const tile = event.target.closest('[data-index]');
      const field = event.target.dataset.s;
      if (!tile || !field) return;
      current.scenes[Number(tile.dataset.index)][field] = field === 'from' ? Number(event.target.value) || 0
        : field === 'screen' ? event.target.checked : event.target.value;
    });
    $('[data-scenes]').addEventListener('change', event => {
      if (['beat', 'role', 'screen'].includes(event.target.dataset.s)) void act('save', 'Placing the scene…');
    });
    $('[data-scenes]').addEventListener('click', event => {
      const index = Number(event.target.closest('[data-index]')?.dataset.index);
      const scene = current.scenes[index];
      if (event.target.closest('[data-scene-remove]')) {
        if (scene.file && !confirm('Remove this studio scene? Its credits are already spent.')) return;
        current.scenes.splice(index, 1);
        void act('save', 'Removing the scene…');
      } else if (event.target.closest('[data-animate]')) {
        void act('animate', 'Runway is bringing the still to life…', { file: scene.file, seconds: animationSeconds(scene) });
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
    $('[data-paint-missing]').addEventListener('click', () => {
      void act('scene-batch', 'Checking the Runway budget, then painting missing scenes in parallel…');
    });
    $('[data-retry-stems]').onclick = () => void act('retry-stems', 'Separating the background without retranscribing…');
    $('[data-resume-video]').onclick = async () => {
      const job = current.videoJob;
      if (!job) return;
      const result = await act(job.kind, `Checking Runway task ${job.taskId} · no new generation…`,
        { mode: 'resume', requestId: job.taskId, file: job.file, seconds: job.seconds });
      if (result) say('✓ Video recovered. Completed moves will be reused.');
    };
    const film = async count => {
      const id = current.id;
      for (let k = 1; k <= Math.max(1, count); k++) {
        if (!dialog?.open || current?.id !== id) return false;
        if (!await act('motion', count ? `Runway is filming move ${k} of ${count}…` : 'Joining the saved moves…')) return false;
        if (current.motion?.file) return true;
      }
      say('Saved the completed moves. Check the camera path before continuing.');
      return false;
    };
    $('[data-remix-render]').onclick = async () => {
      const seconds = Number($('[data-motion-seconds]').value), sceneNote = $('[data-motion-note]').value;
      if (!await act('remix-path', '① Checking the whole budget, painting missing stills and lining up frames…', { seconds, sceneNote })) return;
      const remaining = current.motion.segments.filter(s => !s).length;
      if (!current.motion.file && !await film(remaining)) return;
      if (!dialog?.open || !await act('render', '③ Joining the footage, original sound and new takes…')) return;
      showStep('cut');
      $('[data-cut]').scrollIntoView({ block: 'center' });
      say('✓ Remix rendered. Nothing was submitted or published.');
    };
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

    // Moving backdrop.
    $('[data-motion-pick]').addEventListener('click', async event => {
      const choice = motionChoices[Number(event.target.closest('[data-motion-add]')?.dataset.motionAdd)];
      if (!choice) return;
      if (choice.file) {
        busy(true);
        try {
          const scene = current.scenes.find(item => item.file === choice.file);
          if (!scene || !scene.url) throw new Error('This painted still is no longer available. Refresh the scene list and try again.');
          const person = readPeople().find(item => item.name === scene.by);
          if (!person) throw new Error('Credit the still’s artist in People, art & music before pinning it.');
          const response = await fetch(`${service()}${scene.url}`, { signal: AbortSignal.timeout(30_000) });
          if (!response.ok) throw new Error(`Painted still unavailable (${response.status})`);
          const type = response.headers.get('content-type')?.split(';')[0] || 'image/png';
          if (!type.startsWith('image/')) throw new Error('The saved Runway scene is not an image');
          const blob = await response.blob();
          if (blob.size > 20 * 1024 * 1024) throw new Error('Painted stills must be no larger than 20 MB to pin as keyframes');
          const extension = { 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif' }[type] || 'png';
          const uri = await pin(new File([blob], `runway-${choice.file}.${extension}`, { type }));
          scene.uri = uri;
          addContributor(person, { uri, role: `${scene.label} (Runway still)`.slice(0, 60) });
          if (!await act('save', 'Pinning this still as a moving-backdrop keyframe and saving its credit…')) return;
          choice.uri = uri;
          delete choice.file;
          delete choice.url;
        } catch (error) {
          say(error.message);
          return;
        } finally { busy(false); }
      }
      editMotion(plan => { plan.seeds.push({ uri: choice.uri, label: choice.label }); });
    });
    $('[data-motion-seeds]').addEventListener('click', event => {
      const n = Number(event.target.closest('[data-motion-seed]')?.dataset.motionSeed);
      if (event.target.closest('[data-motion-up]') && n > 0) editMotion(plan => { plan.seeds.splice(n - 1, 0, ...plan.seeds.splice(n, 1)); });
      else if (event.target.closest('[data-motion-remove]')) editMotion(plan => { plan.seeds.splice(n, 1); });
    });
    $('[data-motion-seconds]').addEventListener('change', event => editMotion(plan => {
      plan.seconds = Math.min(15, Math.max(3, Math.round(Number(event.target.value)) || 8));
      event.target.value = plan.seconds;
    }));
    $('[data-motion-note]').addEventListener('change', event => editMotion(plan => { plan.note = event.target.value; }));
    $('[data-motion-go]').addEventListener('click', async () => {
      if (await film(motionCost(motionPlan()).toFilm)) {
        say('Backdrop ready. It plays behind beats without a picture and under screen recordings; render to see it in the ad.');
        $('[data-motion-video]').scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    });
    $('[data-motion-segments]').addEventListener('click', event => {
      const k = Number(event.target.closest('[data-motion-redo]')?.dataset.motionRedo);
      if (!Number.isInteger(k)) return;
      void act('motion', `Runway is filming move ${k + 1} again…`, { segment: k });
    });
    $('[data-motion-clear]').addEventListener('click', async () => {
      if (!current.motion) { motionEdit = null; motionKey = ''; drawMotion(); gate(); return; }
      if (!confirm('Remove the moving backdrop? Its filmed moves are deleted unless a copied ad still uses them, and filming again costs credits.')) return;
      motionEdit = null;
      const draft = await collect();
      await run({ action: 'save', id: current.id, draft: { ...draft, motion: null } }, 'Removing the backdrop…');
    });

    // Cut and mint.
    for (const [selector, action, player, message] of [
      ['[data-quick-sample]', 'sample', '#ads-cut [data-audition]', 'Auditioning one beat in the selected voice…'],
      ['[data-quick-cut]', 'cut', '[data-cut]', 'Voicing the remaining scripted lines and rendering the complete ad…'],
    ]) $(selector).addEventListener('click', async () => {
      const result = await act(action, message);
      if (result) $(player).scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
    $('[data-preview]').addEventListener('click', async () => {
      filmstripOwner = '';
      filmstrip = [];
      timelineOverride = null;
      const result = await act('preview', 'Rendering the free low-res picture and mixed-audio preview…');
      if (result) drawCutTimeline();
    });
    $('[data-timeline-zoom-out]').addEventListener('click', () => {
      timelineZoom = Math.max(1, timelineZoom - 0.5);
      drawCutTimeline();
    });
    $('[data-timeline-zoom-in]').addEventListener('click', () => {
      timelineZoom = Math.min(8, timelineZoom + 0.5);
      drawCutTimeline();
    });
    const timelineCanvas = $('[data-timeline-canvas]');
    const timelineVideo = $('[data-preview-video]');
    const timelinePosition = event => {
      const preview = current.preview?.timeline;
      const plan = timelineOverride || preview;
      if (!plan) return 0;
      const bounds = timelineCanvas.getBoundingClientRect();
      const scroll = $('[data-timeline-scroll]');
      return timelineSecondAt({ clientX: event.clientX, left: bounds.left, scrollLeft: scroll.scrollLeft,
        width: timelineCanvas.clientWidth, duration: plan.duration });
    };
    timelineCanvas.addEventListener('pointerdown', event => {
      if (event.button !== 0) return;
      const source = current.preview?.timeline;
      timelinePointer = { id: event.pointerId, x: event.clientX, y: event.clientY };
      timelineDrag = null;
      if (source && !current.preview.stale && !current.preview.beat) {
        const second = timelinePosition(event);
        const edge = (source.beats || []).slice(1).find((beat, index) =>
          Math.abs(beat.start - second) <= 12 * source.duration / timelineCanvas.clientWidth &&
          !source.beats[index].locked && !beat.locked);
        if (edge) timelineDrag = { rightIndex: edge.index, startX: event.clientX, source };
      }
      timelineCanvas.setPointerCapture(event.pointerId);
      event.preventDefault();
    });
    timelineCanvas.addEventListener('pointermove', event => {
      if (!timelineDrag || timelinePointer?.id !== event.pointerId) return;
      const delta = (event.clientX - timelineDrag.startX) / timelineCanvas.clientWidth * timelineDrag.source.duration;
      try {
        const base = timelineDrag.source.beats.map((beat, index) => ({ ...beat, ...current.beats[index],
          start: beat.start, seconds: beat.seconds, index, locked: beat.locked }));
        const adjusted = adjustBoundary(base, timelineDrag.rightIndex, delta);
        let start = 0;
        timelineOverride = { duration: timelineDrag.source.duration, beats: adjusted.map((beat, index) => {
          const row = { ...timelineDrag.source.beats[index], seconds: beat.seconds, start };
          start += beat.seconds;
          return row;
        }) };
        drawCutTimeline();
      } catch (error) {
        $('[data-timeline-status]').textContent = error.message;
      }
    });
    const finishTimelinePointer = event => {
      if (timelinePointer?.id !== event.pointerId) return;
      const drag = timelineDrag;
      const moved = Math.abs(event.clientX - timelinePointer.x) > 3;
      timelineDrag = null;
      timelinePointer = null;
      if (drag && moved) {
        const delta = (event.clientX - drag.startX) / timelineCanvas.clientWidth * drag.source.duration;
        if (Math.abs(delta) >= 0.05) void saveTimelineBoundary(drag.rightIndex, delta);
        else { timelineOverride = null; drawCutTimeline(); }
        return;
      }
      if (!drag && current.preview?.timeline) {
        timelineVideo.currentTime = timelinePosition(event);
      }
    };
    timelineCanvas.addEventListener('pointerup', finishTimelinePointer);
    timelineCanvas.addEventListener('pointercancel', event => {
      if (timelinePointer?.id !== event.pointerId) return;
      timelineDrag = null;
      timelinePointer = null;
      timelineOverride = null;
      drawCutTimeline();
    });
    timelineVideo.addEventListener('timeupdate', () => drawCutTimeline());
    $('[data-timeline-boundaries]').addEventListener('click', event => {
      const button = event.target.closest('[data-timeline-nudge]');
      if (button) void saveTimelineBoundary(Number(button.dataset.timelineNudge), Number(button.dataset.delta));
    });
    $('[data-timeline-quiet]').addEventListener('click', async event => {
      const button = event.target.closest('[data-timeline-listen]');
      if (!button) return;
      try {
        timelineVideo.currentTime = Number(button.dataset.timelineListen);
        await timelineVideo.play();
      } catch (error) {
        say(`Could not play this preview: ${error.message}`);
      }
    });
    $('[data-render]').addEventListener('click', async () => {
      const result = await act('render', 'Rendering the final cut (a few minutes)…');
      if (result) $('[data-cut]').scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
    $('[data-cut-history]').addEventListener('click', async event => {
      const file = event.target.closest('[data-restore-cut]')?.dataset.restoreCut;
      if (file) await act('restore-cut', 'Making that earlier cut the current one…', { file });
    });
    const creditedFiles = async (stemUri, external) => {
      const voiceGrants = !external && current.render?.restoredAt ? current.render.voiceGrants || [] : usedVoiceGrants(current);
      const people = normalizeAdCredits({ collaborators: current.collaborators, rolling: current.rollingCredits, voiceGrants });
      const give = (name, uri, role) => {
        const person = people.collaborators.find(p => p.name === name);
        if (!uri) return;
        if (!person) throw new Error(`Credit “${name || 'the source owner'}” in People, art & music before submitting`);
        person.files ||= [];
        if (!person.files.some(f => f.uri === uri)) {
          if (person.files.length >= MAX_COLLABORATOR_FILES) {
            throw new Error(`${person.name} would be credited for more than ${MAX_COLLABORATOR_FILES} source files. Remove unused scenes or takes, then submit again.`);
          }
          if (people.collaborators.reduce((sum, p) => sum + (p.files?.length || 0), 0) >= MAX_AD_SOURCE_FILES) {
            throw new Error(`This ad would credit more than ${MAX_AD_SOURCE_FILES} source files. Remove unused scenes or takes, then submit again.`);
          }
          person.files.push({ uri, role: role.slice(0, 60) });
        }
      };
      const narrators = new Set(current.beats.filter(b => b.take && !b.take.original).map(b => b.take.by));
      if (current.remix) give(current.remix.sourceBy, current.remix.cid ? `ipfs://${current.remix.cid}` :
        current.pins?.[current.remix.sourceFile], 'original ad');
      for (const beat of current.beats) {
        const take = beat.take;
        if (!take) continue;
        if (take.contributor && !people.collaborators.some(p => p.name === take.by)) people.collaborators.push({ ...take.contributor, files: [] });
        const owner = people.collaborators.find(p => p.name === take.by);
        if (take.contributor && (String(take.contributor.wallet || '').toLowerCase() !== String(owner?.wallet || '').toLowerCase() ||
            String(take.contributor.ens || '').toLowerCase() !== String(owner?.ens || '').toLowerCase())) {
          throw new Error(`The take on “${beat.label}” belongs to ${take.by}'s saved identity. Restore that wallet/ENS or replace the take before submitting.`);
        }
        const uri = take.uri || current.pins?.[take.file] || await uploader()(await fetchFile(take.url, `voice-${beat.id}.mp3`, 'audio/mpeg'));
        give(take.by, uri, `${take.original ? 'original recording' : 'narration'}: ${beat.label}`);
      }
      if (narrators.size === 1) give([...narrators][0], stemUri, 'narration mix');
      if (current.music) give(current.music.by, `ipfs://${current.music.cid}`, `${current.music.name} (song)`);
      for (const scene of current.scenes) {
        if (scene.uri) give(scene.by, scene.uri, scene.label || scene.kind);
        else if (scene.file && scene.by && people.collaborators.some(p => p.name === scene.by)) {
          const type = scene.kind === 'video' ? 'video/mp4' : /\.jpg$/.test(scene.file) ? 'image/jpeg' : 'image/png';
          give(scene.by, current.pins?.[scene.file] || await uploader()(await fetchFile(scene.url, scene.file, type)), scene.label || scene.kind);
        }
        if (scene.sourceUri && scene.sourceBy) give(scene.sourceBy, scene.sourceUri, 'Runway reference artwork');
        for (const icon of scene.icons || []) {
          if (!people.collaborators.some(p => p.name === icon.name)) {
            people.collaborators.push({ name: icon.name, role: 'project artwork', wallet: icon.wallet || '', ens: icon.ens || '' });
          }
          give(icon.name, icon.uri, icon.label || 'project artwork');
        }
      }
      return normalizeAdCredits(people);
    };
    // `file` is an MP4 made elsewhere; without it the Studio's own rendered cut is submitted. The worker pins its own
    // files under the Studio session, so the only wallet signature is the submission itself (plus one for an outside MP4).
    const submitCut = async (label, file = null) => {
      const adSale = checkedSale();
      if (adSale === undefined) { say('Finish the editions and sale figures above, or turn the sale off, then submit.'); return; }
      if (!await act('pin', 'Pinning the cut, narration and sources to IPFS (no signature needed)…')) return;
      busy(true);
      try {
        const cut = current.render, pins = current.pins || {};
        let uri = pins[cut?.file], stemUri = pins[cut?.stem] || '';
        const artworkCid = pins[`cover:${cut?.file}`] && !file ? cidOf(pins[`cover:${cut.file}`]) : '';
        const filename = file?.name || `${current.title.replace(/[^\w-]+/g, '_').slice(0, 50) || 'dvert'}.mp4`;
        if (file) { say('Pinning your MP4 (one signature)…'); uri = await uploader()(file); stemUri = ''; }
        say('Sign the submission in your wallet…');
        const adCredits = await creditedFiles(stemUri, !!file);
        const result = await submitMediaForApproval({ serviceUrl: service(), signer: window._wallet.signer,
          address: window._wallet.address, origin: location.origin,
          media: { title: current.title, artist: current.collaborators.map(p => p.name).join(' & ').slice(0, 80) || 'DVert Studio',
            ipfsCid: cidOf(uri), filename, mediaType: 'video/mp4', ...(artworkCid ? { artworkCid } : {}),
            recipient: window._wallet.address, isDevertAd: true, adCredits, adLinks: current.adLinks || [],
            ...(adSale ? { adSale } : {}) } });
        // Remember which file was submitted, so this ad knows when it has been minted and can open Promote.
        await run({ action: 'save', id: current.id, draft: { submission: { cid: cidOf(uri) } } }, 'Saving the submission…');
        say(`${label} submitted to the owner mint queue (${result.status}). Every collaborator’s files and credits travel with it.` +
          (adSale ? ` Sale: ${describeAdSale(adSale)}` : ''));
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
      const render = current.render;
      if (!render || (render.stale && !render.restoredAt)) { say('Render the latest cut first.'); return; }
      if (render.stale && !confirm('This is an earlier cut you chose; later edits are not in it. Credits come from the current People list, so check that everyone in this cut is still credited. Submit it?')) return;
      await submitCut('The rendered cut');
    });
    const weeksOf = () => Math.min(12, Math.max(1, Math.round(Number($('[data-promote-weeks]').value)) || 1));
    $('[data-promote-weeks]').addEventListener('input', () => {
      $('[data-promote-run]').textContent = `▶ Run on DVert radio · ${weeksOf() * 5} USDC`;
    });
    $('[data-promote-run]').addEventListener('click', async () => {
      const status = $('[data-promote-run-status]'), button = $('[data-promote-run]'), cfg = window.DecentConfig || {};
      if (!cfg.devertContractAddress) { status.textContent = 'The DVert campaign contract is not configured.'; return; }
      if (!window._wallet?.signer) { status.textContent = 'Connect your wallet in the page header first.'; return; }
      const weeks = weeksOf();
      if (!confirm(`Run “${current.title}” on DVert radio for ${weeks} week${weeks > 1 ? 's' : ''}? ${weeks * 5} USDC on Base.`)) return;
      button.disabled = true;
      try {
        const signer = window._wallet.signer;
        const hash = await purchaseDevertCampaign({ signer, weeks, title: current.title, audioURI: `ipfs://${current.submission.cid}`,
          contract: new window.ethers.Contract(cfg.devertContractAddress, DEVERT_BROWSER_ABI, signer),
          usdc: new window.ethers.Contract(DEVERT_USDC_ADDRESS, DEVERT_USDC_ABI, signer),
          contractVersion: cfg.devertContractVersion || '0.1', onStep: message => { status.textContent = message; },
          readCampaigns: async () => {
            const response = await fetch(`${service()}/api/devert`, { cache: 'no-store', signal: AbortSignal.timeout(12_000) });
            const state = await response.json();
            if (!response.ok) throw new Error(state.error || 'Campaign availability could not be verified');
            return state;
          } });
        status.textContent = `✅ Running on DVert radio for ${weeks} week${weeks > 1 ? 's' : ''}. Receipt: ${hash}`;
      } catch (error) { status.textContent = error.shortMessage || error.reason || error.message; }
      finally { button.disabled = false; }
    });
    $('[data-dreach-toggle]').addEventListener('click', () => {
      const panel = $('[data-dreach-panel]'), frame = $('[data-dreach-frame]'), open = panel.hidden;
      panel.hidden = !open;
      $('[data-dreach-toggle]').setAttribute('aria-expanded', String(open));
      if (open && !frame.hasAttribute('src')) { mountDReachHost(); offerAdvert(); frame.src = frame.dataset.src; }
    });
    $('[data-dreach-reload]').addEventListener('click', async () => {
      const button = $('[data-dreach-reload]'), frame = $('[data-dreach-frame]'), idle = button.textContent;
      button.disabled = true;
      button.textContent = '⏳ Loading the newest OutReach…';
      frame.addEventListener('load', () => { button.disabled = false; button.textContent = idle; }, { once: true });
      try { mountDReachHost(); offerAdvert(); await reloadDReach(frame); }
      catch (error) { button.disabled = false; button.textContent = idle; say(`OutReach could not reload: ${error.message}`); }
    });
    $('[data-adkit-copy]').addEventListener('click', async () => {
      try { await navigator.clipboard.writeText($('[data-adkit]').value); say('Ad opener copied. Paste it at the top of your OutReach message.'); }
      catch { $('[data-adkit]').select(); say('Select the opener text and copy it.'); }
    });
    // Changing the total keeps "half for sale" until the pool is edited by hand.
    let poolTouched = false;
    $('[data-sale-pool]').addEventListener('input', () => { poolTouched = true; });
    $('[data-sale-supply]').addEventListener('input', () => {
      if (!poolTouched) $('[data-sale-pool]').value = Math.max(1, Math.floor(Number($('[data-sale-supply]').value) / 2));
    });
    $('#ads-mint .ads-sale').addEventListener('input', () => { checkedSale(); });
    $('[data-submit]').addEventListener('click', async () => {
      const file = $('[data-final]').files[0];
      if (!file || !/\.mp4$/i.test(file.name) || file.size > MAX_UPLOAD) { say('Choose a finished MP4 no larger than 250 MB.'); return; }
      const saved = await act('save', 'Saving final credits…');
      if (saved) await submitCut('Your MP4', file);
    });
    return dialog;
  }

  const resetWallet = () => {
    const wallet = window._wallet?.address?.toLowerCase() || '';
    if (!openingWallet || wallet === openingWallet) return;
    walletVersion++;
    clearTimeout(saveTimer);
    closeRecorder?.();
    dialog?.close();
    dialog?.remove();
    openingWallet = displayedDraft = motionKey = '';
    dialog = current = inbox = projectArtPanel = motionEdit = closeRecorder = saving = null;
    dirty = busyNow = voicesLoaded = voicesLoading = false;
    voiceLibrary = [];
    motionChoices = [];
  };
  for (const name of ['wallet-connected', 'wallet-disconnected']) document.addEventListener(name, resetWallet);
  mountStudioPass(button, studioAccess, () => { resetWallet(); return open(); });
}

function initialize() {
  mountAdStudio(document.getElementById('devert-studio'));
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initialize, { once: true });
else initialize();
