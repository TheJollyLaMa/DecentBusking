import { creatorImageURL, creatorPresentation, resolveCreatorENS } from './creator-profile-data.mjs?v=20261119-musician-care';
import { workerEnsProvider } from './ens-client.mjs?v=20261016-ens-worker';

const cache = new Map();
const gateway = () => globalThis.window?.DecentConfig?.ipfsGateway || 'https://gateway.pinata.cloud/ipfs/';
const service = () => String(globalThis.window?.DecentConfig?.ipfsUploadServiceUrl || '').replace(/\/$/, '');
const short = wallet => `${wallet.slice(0, 6)}…${wallet.slice(-4)}`;

/** Same ENS → uploaded → Discord preference as the creator profile, resolved to loadable URLs. */
export function stationIdentity(wallet, profile = {}, ens = null, ipfsGateway = gateway()) {
  const presentation = creatorPresentation(profile || {}, ens);
  const named = profile?.displayName || ens?.name || profile?.discord?.displayName;
  return {
    wallet,
    name: named || short(wallet),
    avatar: presentation.avatarCandidates.map(source => creatorImageURL(source, ipfsGateway)).filter(Boolean),
    banner: creatorImageURL(presentation.bannerURI, ipfsGateway),
  };
}

export function loadStationIdentity(wallet, { fetchImpl = fetch, ensProvider = workerEnsProvider } = {}) {
  const key = String(wallet || '').toLowerCase();
  if (!/^0x[0-9a-f]{40}$/.test(key)) return Promise.resolve(null);
  if (!cache.has(key)) {
    const base = service();
    const profile = base ? fetchImpl(`${base}/api/creator/profile?${new URLSearchParams({ address: key })}`, { signal: AbortSignal.timeout(8000) })
      .then(response => response.ok ? response.json() : null) : Promise.resolve(null);
    cache.set(key, Promise.allSettled([profile, resolveCreatorENS(key, ensProvider)]).then(([found, ens]) =>
      stationIdentity(key, found.value || {}, ens.value || null)));
  }
  return cache.get(key);
}

const IPFS_ICON = 'img/IPFS_Logo.png';

/** Avatar + banner header framed by IPFS marks so a node reads as an IPFS station, not a profile page. */
export function stationHeader(doc, wallet, { mine = false, health = '', fetchImpl } = {}) {
  const el = (tag, className, text) => {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const head = el('header', `pinner-station${mine ? ' is-mine' : ''}${health ? ` is-${health}` : ''}`);
  const banner = el('div', 'pinner-station-banner');
  const orbit = el('div', 'pinner-station-orbit');
  orbit.setAttribute('aria-hidden', 'true');
  for (let index = 0; index < 4; index++) {
    const mark = el('img', 'pinner-station-mark');
    mark.src = IPFS_ICON; mark.alt = ''; mark.style.setProperty('--i', String(index));
    orbit.append(mark);
  }
  const face = el('div', 'pinner-station-face');
  const avatar = el('img', 'pinner-station-avatar');
  avatar.alt = ''; avatar.hidden = true;
  const fallback = el('span', 'pinner-station-fallback', mine ? '✨' : '📡');
  const badge = el('img', 'pinner-station-badge');
  badge.src = IPFS_ICON; badge.alt = '';
  face.append(avatar, fallback, badge);
  const text = el('div', 'pinner-station-text');
  const name = el('strong', '', short(wallet));
  text.append(el('small', '', mine ? '📡 Your IPFS station' : '📡 IPFS station'), name);
  head.append(banner, orbit, face, text);
  void loadStationIdentity(wallet, { fetchImpl }).then(identity => {
    if (!identity) return;
    name.textContent = identity.name;
    avatar.alt = `${identity.name} station avatar`;
    if (identity.banner) {
      const art = el('img');
      art.src = identity.banner; art.alt = ''; art.loading = 'lazy';
      art.addEventListener('error', () => art.remove(), { once: true });
      banner.append(art);
    }
    const tryAvatar = index => {
      if (index >= identity.avatar.length) { avatar.hidden = true; fallback.hidden = false; return; }
      avatar.onerror = () => tryAvatar(index + 1);
      avatar.onload = () => { avatar.hidden = false; fallback.hidden = true; };
      avatar.src = identity.avatar[index];
    };
    tryAvatar(0);
  });
  return head;
}
