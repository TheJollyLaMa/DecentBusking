import { workerEnsProvider } from './ens-client.mjs?v=20261016-ens-worker';
import { resolveCreatorENS, creatorImageURL, creatorPresentation } from './creator-profile-data.mjs?v=20261119-musician-care';
import { isAdminWallet } from './admin-access.mjs';
import { promotionRecordWallet } from './promotions.mjs';
import { rosterPeople } from './roster-people.mjs?v=20261215-roster-wallets';
export { rosterPeople };

const lower = value => String(value || '').toLowerCase();
const isWallet = value => /^0x[0-9a-f]{40}$/i.test(String(value || ''));
const short = wallet => `${wallet.slice(0, 6)}…${wallet.slice(-4)}`;
// "Not yet" only snoozes for this page visit: every member needs an inviter, so the card returns.
const snoozed = new Set();

let rosterRequest;
let stateRequest;
let stateAt = 0;
const labels = new Map();

export function loadRoster(fetchImpl = globalThis.fetch) {
  rosterRequest ||= fetchImpl(new URL('../contributor-accounts.json', import.meta.url), { cache: 'no-store' })
    .then(response => response.ok ? response.json() : {}).then(rosterPeople).catch(() => []);
  return rosterRequest;
}

function service() {
  return String(window.DecentConfig?.ipfsUploadServiceUrl || '').replace(/\/$/, '');
}

export function loadPromotionsState(fetchImpl = globalThis.fetch) {
  if (!service()) return Promise.resolve({});
  if (!stateRequest || Date.now() - stateAt > 60_000) {
    stateAt = Date.now();
    stateRequest = fetchImpl(`${service()}/api/promotions`, { cache: 'no-store', signal: AbortSignal.timeout(15000) })
      .then(response => response.ok ? response.json() : {}).catch(() => ({}));
  }
  return stateRequest;
}

// Roster entries list a person's current wallet plus any earlier ones.
const owns = (person, wallet) => (person.wallets || [person.wallet]).includes(wallet);

/** Journal records win over the founding roster; returns null when nobody is recorded. */
export function inviterFor(wallet, { inviters = [], roster = [], profileLinks } = {}) {
  const target = promotionRecordWallet({ profileLinks }, wallet);
  if (!isWallet(target)) return null;
  const record = inviters.find(item => item.wallet === target);
  if (record) return { wallet: record.referrer, name: '', source: 'journal', at: record.at };
  const entry = roster.find(item => owns(item, target) && item.referredBy);
  return entry ? { wallet: entry.referredBy, name: entry.referredByName, source: 'founding' } : null;
}

/** Everyone needs a recorded inviter except the root admin and founding roots; invitation links (`journalOnly`) ask anyone without a signed record, admin included, so the link can be previewed. */
// Invitation links need a signed journal record for campaign credit, so `journalOnly` ignores the founding roster.
export function needsInviter(wallet, { inviters = [], roster = [], profileLinks, admin = isAdminWallet, journalOnly = false } = {}) {
  const target = promotionRecordWallet({ profileLinks }, wallet);
  const link = profileLinks?.[lower(wallet)];
  if (!isWallet(target) || (link && link.currentWallet !== lower(wallet)) ||
      (!journalOnly && admin(lower(wallet))) || inviterFor(target, { inviters, roster: journalOnly ? [] : roster })) return false;
  const foundingRoot = roster.some(item => item.referredBy === target) && !roster.some(item => owns(item, target));
  return !foundingRoot;
}

/** Only the selected referrers from open campaigns; the roster supplies names, not extra choices.
 * `includeSelf` keeps a referrer's own chip (flagged `self`) so they can preview the card newcomers see. */
export function inviterChoices(wallet, { roster = [], campaigns = [], profileLinks, campaignId = '', now = Date.now(), includeSelf = false } = {}) {
  const self = promotionRecordWallet({ profileLinks }, wallet);
  const choices = new Map();
  for (const campaign of campaigns) {
    if (campaignId && campaign.id !== campaignId || campaign.template !== 'musician-referral' ||
        campaign.status !== 'published' ||
        !(Date.parse(campaign.startsAt) <= now && now < Date.parse(campaign.endsAt))) continue;
    for (const curated of campaign.curatedReferrers || []) {
      if (isWallet(curated) && (includeSelf || lower(curated) !== self)) choices.set(lower(curated),
        { wallet: lower(curated), ...(lower(curated) === self && { self: true }), name: campaign.curatedReferrerNames?.[lower(curated)] ||
          roster.find(person => owns(person, lower(curated)))?.name || '' });
    }
  }
  return [...choices.values()];
}

const CANOPY_CREATORS = 'https://thejollylama.github.io/DecentCanopy/data/decent-creators.json';
let canopyRequest;

/** Avatars creators published (with consent) on their DecentCanopy profile, by wallet. Failures retry on the next lookup. */
function canopyAvatars() {
  canopyRequest ||= fetch(CANOPY_CREATORS, { signal: AbortSignal.timeout(10000) }).then(response => {
    if (!response.ok) throw new Error(`Canopy creators returned ${response.status}`);
    return response.json();
  }).then(data => new Map((Array.isArray(data?.creators) ? data.creators : []).map(item => item?.record)
    .filter(record => record?.consent === true && isWallet(record.wallet) && record.avatar)
    .map(record => [lower(record.wallet), record.avatar])))
    .catch(error => { canopyRequest = null; console.warn('[inviter] Canopy avatars unavailable:', error); return new Map(); });
  return canopyRequest;
}

/** Prefer the artist's own releases, oldest first, then songs that credit them. */
async function releaseArtwork(identity, owners) {
  const read = async offset => {
    const response = await fetch(`${service()}/api/nfts?${new URLSearchParams({ wallet: identity, limit: '25', offset: String(offset) })}`,
      { signal: AbortSignal.timeout(10000) });
    if (!response.ok) throw new Error(`Song catalog returned ${response.status}`);
    return response.json();
  };
  const page = await read(0);
  const oldest = page.total > 25 ? await read(page.total - 25) : null;
  const own = [], credited = [];
  for (const nft of [...page.nfts, ...(oldest?.nfts || [])].reverse()) {
    if (!nft?.image) continue;
    const images = [nft.artist, nft.creator].some(value => owners.includes(lower(value))) ? own : credited;
    images.push(nft.image);
  }
  return own.concat(credited);
}

// Public gateways retire (ipfs.io now serves only a service worker), so `/ipfs/` links try the site's gateway first.
function imageSources(source) {
  const gateway = window.DecentConfig?.ipfsGateway;
  const path = String(source || '').trim().match(/^https:\/\/[^/]+\/ipfs\/([a-zA-Z0-9]+(?:\/[^\s?#]*)?)$/)?.[1];
  return [path && creatorImageURL(`ipfs://${path}`, gateway), creatorImageURL(source, gateway)].filter(Boolean);
}

// Don't query the song catalog for everyone. Advance only if a source is missing or its images fail to load.
async function avatarChoices(load, ...remaining) {
  const avatars = [...new Set((await load()).flatMap(imageSources))];
  if (!remaining.length) return { avatars };
  let request;
  const more = () => request ||= avatarChoices(...remaining);
  return avatars.length ? { avatars, more } : more();
}

/** Name and avatars come from the referrer's current wallet; `wallet` stays the (possibly older) record key. */
export function referrerLabel(wallet, { name = '', roster = [] } = {}) {
  const target = lower(wallet);
  if (!labels.has(target)) {
    labels.set(target, loadPromotionsState().then(state => {
      const current = lower(state?.profileLinks?.[target]?.currentWallet);
      return isWallet(current) ? current : target;
    }, () => target).then(identity => resolveCreatorENS(identity, workerEnsProvider).catch(() => null).then(async ens => {
      let profile = {};
      const profileImages = async () => {
        if (!service()) return [];
        profile = await fetch(`${service()}/api/creator/profile?${new URLSearchParams({ address: identity })}`,
          { signal: AbortSignal.timeout(10000) }).then(response => {
            if (!response.ok) throw new Error(`Profile lookup failed (${response.status})`);
            return response.json();
          })
          .catch(error => { console.warn('[inviter] Profile avatar unavailable:', error); return {}; });
        return creatorPresentation(profile).avatarCandidates;
      };
      const pictures = await avatarChoices(
        () => [ens?.avatarURI],
        profileImages,
        async () => [(await canopyAvatars()).get(identity)],
        () => service() ? releaseArtwork(identity, [identity, target, ...(profile?.linkedWallets || []).map(lower)])
          .catch(error => { console.warn('[inviter] Release artwork unavailable:', error); return []; }) : [],
      );
      return {
        wallet: target,
        label: ens?.name || profile?.discord?.displayName || name || roster.find(item => owns(item, target))?.name || short(target),
        avatar: pictures.avatars[0] || '',
        ...pictures,
      };
    })));
  }
  return labels.get(target);
}

/** Leave the fallback visible until an image has actually loaded. */
export function showAvatar(doc, holder, found, onLoad) {
  if (!found.avatars.length) return;
  const img = doc.createElement('img');
  img.alt = '';
  img.hidden = true;
  img.onload = () => { img.hidden = false; holder.replaceChildren(img); onLoad?.(img); };
  let index = 0;
  img.onerror = async () => {
    if (++index < found.avatars.length) {
      img.src = found.avatars[index];
      return;
    }
    img.remove();
    if (found.more) showAvatar(doc, holder, await found.more(), onLoad);
  };
  holder.append(img);
  img.src = found.avatars[0];
}

async function resolveInput(value) {
  const input = String(value || '').trim();
  if (isWallet(input)) return lower(input);
  if (!input.includes('.')) throw new Error('Enter an ENS name or 0x wallet');
  const resolved = await workerEnsProvider.resolveName(input).catch(() => '');
  if (!isWallet(resolved)) throw new Error('That name did not resolve');
  return lower(resolved);
}

export async function prefillInviterInput(input, value, lookupName = workerEnsProvider.lookupAddress) {
  input.value = value;
  if (!isWallet(value)) return;
  const name = await lookupName(lower(value));
  if (name && input.value === value) input.value = name;
}

function avatarNode(doc, person, name, onLoad) {
  const node = doc.createElement('span');
  node.className = 'inviter-avatar';
  node.setAttribute('aria-hidden', 'true');
  node.textContent = name ? Array.from(name)[0].toUpperCase() : '♪';
  void person.then(found => {
    if (!found.label.startsWith('0x')) node.textContent = Array.from(found.label)[0].toUpperCase();
    showAvatar(doc, node, found, onLoad);
  });
  return node;
}

let promptRequest = null;
let nextStepsDialog = null;

/** "What happens next": the musician's live referral checklist, with the bunny tour one tap away. */
export async function openReferralNextSteps({ doc = document, referrer = '', welcomed = false } = {}) {
  const wallet = lower(window._wallet?.address);
  if (!isWallet(wallet) || nextStepsDialog) return;
  const dialog = doc.createElement('dialog');
  nextStepsDialog = dialog;
  dialog.className = 'inviter-prompt referral-next-steps';
  dialog.setAttribute('aria-labelledby', 'referral-next-steps-title');
  dialog.innerHTML = `
    <form method="dialog" class="inviter-card">
      <span class="inviter-ufo" aria-hidden="true">🛸</span>
      <h2 id="referral-next-steps-title">${welcomed ? 'You’re in! Here’s what happens next' : 'Your referral steps'}</h2>
      <p class="inviter-guide-note referral-next-steps-via"></p>
      <div class="referral-next-steps-list" role="status" aria-live="polite">…</div>
      <div class="inviter-actions">
        <button type="button" class="inviter-skip referral-next-steps-tour">🐇 Walk me through it</button>
        <button type="submit" class="inviter-confirm">Got it</button>
      </div>
    </form>`;
  const close = (tour = false) => {
    if (dialog.open) dialog.close();
    dialog.remove();
    if (nextStepsDialog === dialog) nextStepsDialog = null;
    if (tour) doc.dispatchEvent(new CustomEvent('dbusk:tutorial:start', { detail: { card: 'referrals' } }));
  };
  dialog.querySelector('.referral-next-steps-tour').addEventListener('click', () => close(true));
  dialog.querySelector('form').addEventListener('submit', event => { event.preventDefault(); close(); });
  dialog.addEventListener('cancel', event => { event.preventDefault(); close(); });
  doc.body.append(dialog);
  dialog.showModal();
  const list = dialog.querySelector('.referral-next-steps-list');
  try {
    stateRequest = null;
    const [roster, state, { referralJourney, renderReferralJourney }] = await Promise.all([loadRoster(), loadPromotionsState(),
      import('./referral-journey.mjs?v=20261202-referral-next-steps')]);
    const journey = referralJourney(state, wallet, { referrer });
    if (!journey) {
      list.textContent = 'No inviter is saved for this wallet yet.';
      return;
    }
    void referrerLabel(journey.inviter, { roster }).then(found => {
      dialog.querySelector('.referral-next-steps-via').textContent = `Invited by ${found.label}.`;
    }).catch(() => {});
    if (!journey.campaign) {
      list.textContent = 'No referral campaign is open right now. Your inviter is on record, so you’re ready for the next one.';
      return;
    }
    const title = doc.createElement('p');
    title.className = 'referral-next-steps-campaign';
    title.textContent = journey.campaign.title || 'Referral campaign';
    list.replaceChildren(title, renderReferralJourney(journey, { doc }));
  } catch (error) {
    console.warn('[inviter] Referral steps unavailable:', error);
    list.textContent = 'Your inviter is saved. Steps could not load right now; check Profile → For you.';
  }
}

/**
 * Shows the "who brought you here?" card. Resolves with the chosen wallet, or '' when skipped/closed.
 * `record` signs `set-inviter` (default); pass `record: false` when the caller records it another way.
 * `connect` opens the card before a wallet is connected; confirming then connects first.
 */
export function openInviterPrompt(options = {}) {
  if (!options.connect && !isWallet(window._wallet?.address)) return Promise.resolve('');
  promptRequest ||= showInviterPrompt(options).finally(() => { promptRequest = null; });
  return promptRequest;
}

async function showInviterPrompt({ source = 'profile', record = true, doc = document } = {}) {
  let wallet = lower(window._wallet?.address);
  const [roster, loaded] = await Promise.all([loadRoster(), loadPromotionsState()]);
  let state = loaded;
  const choices = inviterChoices(wallet, { roster, campaigns: state.campaigns || [], profileLinks: state.profileLinks, includeSelf: true,
    campaignId: new URLSearchParams(location.search).get('promotion') || '' });
  const dialog = doc.createElement('dialog');
  dialog.className = 'inviter-prompt';
  dialog.innerHTML = `
    <form method="dialog" class="inviter-card">
      <span class="inviter-ufo" aria-hidden="true">🛸</span>
      <h2>Who brought you here?</h2>
      <button type="button" class="inviter-info" aria-label="About invitations" title="Saved once, publicly. Your inviter may earn from open referral campaigns.">i</button>
      <p class="inviter-info-text" hidden>Saved once, publicly. Your inviter may earn from open referral campaigns.</p>
      <p class="inviter-guide-note">Bring your music, vote on the radio, and follow your campaign in DCal and Profile → For you. Rewards need review; an invitation alone is not a payout.</p>
      <button type="button" class="inviter-guide">🐇 Show me the referral steps</button>
      <div class="inviter-chips" role="radiogroup" aria-label="Inviter"></div>
      <label class="inviter-other"><span aria-hidden="true">🔎</span><input name="other" placeholder="name.eth / 0x…" autocomplete="off" spellcheck="false" aria-label="Inviter ENS or wallet"></label>
      <p class="inviter-status" role="status" aria-live="polite"></p>
      <div class="inviter-actions">
        <button type="button" class="inviter-skip" value="skip">Not yet</button>
        <button type="submit" class="inviter-confirm" value="confirm" disabled>That’s them</button>
      </div>
    </form>`;
  const chipBox = dialog.querySelector('.inviter-chips');
  const other = dialog.querySelector('[name="other"]');
  const confirm = dialog.querySelector('.inviter-confirm');
  const status = dialog.querySelector('.inviter-status');
  const infoText = dialog.querySelector('.inviter-info-text');
  let chosen = '';
  const confirmLabel = confirm.textContent;
  const updateConfirm = image => {
    confirm.textContent = confirmLabel;
    if (image) confirm.prepend(image.cloneNode());
  };
  const select = (value, image) => {
    chosen = value;
    for (const chip of chipBox.children) chip.setAttribute('aria-checked', String(chip.dataset.wallet === value));
    updateConfirm(image);
    confirm.disabled = !chosen && !other.value.trim();
  };
  const picks = new Map();
  for (const choice of choices) {
    const chip = doc.createElement('button');
    chip.type = 'button';
    chip.className = 'inviter-chip';
    chip.dataset.wallet = choice.wallet;
    chip.setAttribute('role', 'radio');
    chip.setAttribute('aria-checked', 'false');
    const lookup = referrerLabel(choice.wallet, { name: choice.name, roster });
    const label = doc.createElement('span');
    label.className = 'inviter-chip-name';
    label.textContent = choice.name || short(choice.wallet);
    void lookup.then(found => {
      label.textContent = found.label;
      chip.title = choice.self ? `${found.label} (you; newcomers tap this)` : found.label;
      if (chosen === choice.wallet) other.value = found.label;
    });
    let picture;
    chip.append(avatarNode(doc, lookup, choice.name, image => {
      picture = image;
      if (chosen === choice.wallet) updateConfirm(image);
    }), label);
    const pick = () => {
      other.value = label.textContent;
      select(choice.wallet, picture);
      if (choice.self) status.textContent = 'That’s you 🙂 Newcomers tap this avatar to choose you.';
    };
    picks.set(choice.wallet, pick);
    chip.addEventListener('click', pick);
    chipBox.append(chip);
  }
  chipBox.hidden = !choices.length;
  const ref = new URLSearchParams(location.search).get('ref');
  const initial = ref || inviterFor(wallet, { ...state, roster })?.wallet;
  // A link naming one of the chips (by any of that person's wallets) arrives with it picked, so one press confirms.
  const linked = isWallet(initial) && choices.find(choice => promotionRecordWallet(state, choice.wallet) === promotionRecordWallet(state, initial));
  if (linked) picks.get(linked.wallet)();
  else if (initial) {
    void prefillInviterInput(other, initial).catch(error => {
      console.warn('[inviter] ENS prefill unavailable:', error);
      if (other.value === initial) status.textContent = 'ENS lookup unavailable. You can still confirm the wallet address.';
    });
    select('');
  }
  other.addEventListener('input', () => select(''));
  dialog.querySelector('.inviter-info').addEventListener('click', () => { infoText.hidden = !infoText.hidden; });
  doc.body.append(dialog);
  const result = new Promise(resolve => {
    let finished = false;
    const finish = (value, guide = false, nextSteps = false) => {
      if (finished) return;
      finished = true;
      dialog.classList.add('is-leaving');
      setTimeout(() => {
        dialog.close();
        dialog.remove();
        if (guide) doc.dispatchEvent(new CustomEvent('dbusk:tutorial:start', { detail: { card: 'referrals' } }));
        if (nextSteps) void openReferralNextSteps({ doc, referrer: value, welcomed: true });
      }, value ? 650 : 180);
      resolve(value);
    };
    dialog.querySelector('.inviter-skip').addEventListener('click', () => {
      snoozed.add(wallet);
      finish('');
    });
    dialog.querySelector('.inviter-guide').addEventListener('click', () => finish('', true));
    dialog.addEventListener('cancel', event => { event.preventDefault(); finish(''); });
    dialog.querySelector('form').addEventListener('submit', async event => {
      event.preventDefault();
      confirm.disabled = true;
      status.textContent = '…';
      try {
        const referrer = chosen || await resolveInput(other.value);
        if (!isWallet(wallet)) {
          if (!isWallet(window._wallet?.address)) {
            status.textContent = '🔗';
            await window._wallet?.connect?.();
          }
          if (!isWallet(window._wallet?.address)) throw new Error('🔗 Connect a wallet to save your inviter');
          wallet = lower(window._wallet.address);
          stateRequest = null;
          state = await loadPromotionsState();
          if (!needsInviter(wallet, { ...state, roster })) {
            status.textContent = '';
            finish('');
            void openReferralNextSteps({ doc });
            return;
          }
        }
        if (promotionRecordWallet(state, referrer) === promotionRecordWallet(state, wallet)) throw new Error('That’s you 🙂');
        if (record) {
          status.textContent = '✍️';
          const { signedPromotionCommand } = await import('./promotions-ui.mjs?v=20261126-eth-gifts');
          await signedPromotionCommand({ action: 'set-inviter', referrer, source });
          stateRequest = null;
        }
        status.textContent = '';
        dialog.classList.add('is-welcomed');
        doc.dispatchEvent(new CustomEvent('dbusk-inviter-recorded', { detail: { wallet, referrer } }));
        // Upload callers record the inviter inside their own signature and continue that flow instead.
        finish(referrer, false, record);
      } catch (error) {
        status.textContent = error.message || 'Could not save';
        confirm.disabled = false;
      }
    });
  });
  dialog.showModal();
  return result;
}

/** Asks until an inviter is recorded; "Not yet" waits for the next visit, wallet connection or finished tour. */
export async function maybePromptInviter(options = {}, { ignoreSnooze = false, journalOnly = false } = {}) {
  try {
    const wallet = lower(window._wallet?.address);
    if (!isWallet(wallet) || (!ignoreSnooze && snoozed.has(wallet))) return '';
    if (document.body?.classList?.contains('decentbusking-tutorial-open')) return '';
    const [roster, state] = await Promise.all([loadRoster(), loadPromotionsState()]);
    if (!needsInviter(wallet, { ...state, roster, journalOnly })) return '';
    return await openInviterPrompt(options);
  } catch {
    return '';
  }
}

/** Subtle "via …" pill near the profile banner; on your own profile with nobody recorded, a faint ask. */
export async function renderReferredBadge(element, { wallet, own = false, state = null } = {}) {
  if (!element) return;
  const target = lower(wallet);
  const token = String((Number(element.dataset.render) || 0) + 1);
  element.dataset.render = token;
  if (element.dataset.for !== target) { element.hidden = true; element.replaceChildren(); element.dataset.for = target; }
  const current = () => element.dataset.render === token;
  const [roster, promotions] = await Promise.all([loadRoster(), state ? Promise.resolve(state) : loadPromotionsState()]);
  if (!current()) return;
  const inviter = inviterFor(target, { ...promotions, roster });
  const doc = element.ownerDocument;
  if (!inviter) {
    if (!own) { element.hidden = true; element.replaceChildren(); return; }
    const ask = doc.createElement('button');
    ask.type = 'button';
    ask.className = 'referred-badge is-ask';
    ask.textContent = '👽 who invited you?';
    ask.addEventListener('click', async () => {
      const chosen = await openInviterPrompt({ source: 'profile' });
      if (chosen) await renderReferredBadge(element, { wallet: target, own });
    });
    element.replaceChildren(ask);
    element.hidden = false;
    return;
  }
  const found = await referrerLabel(inviter.wallet, { name: inviter.name, roster });
  if (!current()) return;
  const link = doc.createElement('button');
  link.type = 'button';
  link.className = 'referred-badge';
  link.title = `Invited by ${found.label}`;
  link.setAttribute('aria-label', `Invited by ${found.label}`);
  const icon = doc.createElement('span');
  icon.className = 'referred-badge-icon';
  icon.setAttribute('aria-hidden', 'true');
  icon.textContent = '🛸';
  showAvatar(doc, icon, found);
  const text = doc.createElement('span');
  text.textContent = `via ${found.label}`;
  link.append(icon, text);
  link.addEventListener('click', () => doc.dispatchEvent(new CustomEvent('open-creator-profile', { detail: { address: inviter.wallet } })));
  element.replaceChildren(link);
  element.hidden = false;
}

/** DBusker's Discord nudge links to `?inviter=1`; ask once the wallet is connected. */
export function watchInviterLink({ doc = document, search = globalThis.location?.search || '' } = {}) {
  if (new URLSearchParams(search).get('inviter') !== '1') return;
  const guide = doc.createElement('button');
  guide.type = 'button';
  guide.className = 'inviter-guide-launch';
  guide.textContent = '🐇 My referral steps';
  guide.addEventListener('click', async () => {
    guide.disabled = true;
    try {
      const wallet = lower(window._wallet?.address);
      if (isWallet(wallet)) {
        const state = await loadPromotionsState();
        if (!inviterFor(wallet, state)) {
          await openInviterPrompt({ source: 'discord', doc });
          return;
        }
        await openReferralNextSteps({ doc });
        return;
      }
      doc.dispatchEvent(new CustomEvent('dbusk:tutorial:start', { detail: { card: 'referrals' } }));
    } catch (error) {
      console.warn('[inviter] Could not open referral steps:', error);
      guide.textContent = `Retry referral steps: ${error.message}`;
    } finally {
      guide.disabled = false;
    }
  });
  doc.body.append(guide);
  const ask = ignoreSnooze => maybePromptInviter({ source: 'discord', doc }, { ignoreSnooze, journalOnly: true });
  doc.addEventListener('wallet-connected', () => { snoozed.clear(); void ask(); });
  doc.addEventListener('dbusk:tutorial:ended', () => { void ask(true); });
  void ask();
}

const referralLanding = search => {
  const params = new URLSearchParams(search);
  return params.get('promotion') && params.get('ref') ? params.get('promotion') : '';
};

/** Campaign referral links (`?promotion=<id>&ref=<referrer>`) land on "Who brought you here?" with that referrer picked.
 * Wallets that need no inviter (already invited, admin), and closed campaigns before a wallet connects, see the campaign in DCal instead. */
export async function watchReferralLanding({ doc = document, search = globalThis.location?.search || '' } = {}) {
  const campaignId = referralLanding(search);
  if (!campaignId) return;
  const showCampaign = async () => {
    const calendar = doc.getElementById?.('dbusk-public-calendar');
    if (calendar && !calendar.dataset.mounted) await new Promise(resolve => doc.addEventListener('DOMContentLoaded', resolve, { once: true }));
    doc.dispatchEvent(new CustomEvent('open-radio-schedule', { detail: { campaignId } }));
  };
  const ask = ignoreSnooze => isWallet(window._wallet?.address)
    ? maybePromptInviter({ source: 'link', doc }, { ignoreSnooze })
    : openInviterPrompt({ source: 'link', doc, connect: true });
  doc.addEventListener('wallet-connected', () => { snoozed.clear(); if (!promptRequest) void ask(); });
  doc.addEventListener('dbusk:tutorial:ended', () => { if (!promptRequest) void ask(true); });
  try {
    const [roster, state] = await Promise.all([loadRoster(), loadPromotionsState()]);
    const wallet = lower(window._wallet?.address);
    const open = inviterChoices('', { campaigns: state.campaigns || [], campaignId, includeSelf: true }).length > 0;
    if (isWallet(wallet) ? !needsInviter(wallet, { ...state, roster }) : !open) return await showCampaign();
    return await ask(false);
  } catch (error) {
    console.warn('[inviter] Referral link landing unavailable:', error);
    return showCampaign();
  }
}

export function watchInviterNeeded({ doc = document, search = globalThis.location?.search || '' } = {}) {
  if (new URLSearchParams(search).get('inviter') === '1' || referralLanding(search)) return;
  const ask = ignoreSnooze => maybePromptInviter({ source: 'profile', doc }, { ignoreSnooze });
  doc.addEventListener('wallet-connected', () => { snoozed.clear(); void ask(); });
  doc.addEventListener('dbusk:tutorial:ended', () => { void ask(true); });
  void ask();
}
if (typeof document !== 'undefined') {
  watchInviterLink();
  watchInviterNeeded();
  void watchReferralLanding();
}
