import { normalizeAdLinks } from './ad-links.mjs';
import { nftMarketUrl } from './nft-market-link.mjs';

const mediaKey = value => {
  const uri = String(value || '');
  return uri.match(/^(?:ipfs:\/\/(?:ipfs\/)?)([^?#]+)/i)?.[1] ||
    uri.match(/^https?:\/\/[^/]+\/ipfs\/([^?#]+)/i)?.[1] || '';
};

export function playingAdNft(detail, catalog = []) {
  if (!detail) return null;
  const key = detail.ipfsCid || mediaKey(detail.videoUrl || detail.audioURI || detail.audioUrl);
  const matches = detail.nft ? [detail.nft] : catalog.filter(nft => detail.nftId
    ? nft.nftId === detail.nftId
    : key && [nft.videoUrl, nft.audioUrl, nft.animation_url, nft.mediaUri].some(uri => mediaKey(uri) === key));
  if (!matches.some(nft => nft.isDevertAd) && !detail.isDevert && detail.kind !== 'ad') return null;
  if (matches.length > 1) throw new Error('This advert matches more than one minted token; its purchase link cannot be identified safely.');
  return matches[0] || null;
}

function imageUrl(value, config) {
  if (typeof value !== 'string' || !value) return '';
  const gateway = String(config.ipfsGateway || 'https://gateway.pinata.cloud/ipfs/').replace(/\/+$/, '');
  const url = value.startsWith('ipfs://') ? `${gateway}/${value.slice(7)}` : value;
  return /^https:\/\//.test(url) ? url : '';
}

export function renderAdPlaybackLinks(container, nft, config = {}) {
  if (!container) return;
  if (!nft) {
    container.replaceChildren();
    delete container.dataset.adLinkKey;
    container.hidden = true;
    return;
  }
  if (Number(nft.chainId) !== 8453 || !/^0x[0-9a-fA-F]{40}$/.test(nft.contractAddress || '') ||
      !/^(0|[1-9]\d*)$/.test(String(nft.tokenId))) throw new Error('The advert needs a verified Base token reference.');
  const links = normalizeAdLinks(nft.adLinks || []);
  const image = imageUrl(nft.image || nft.imageUrl, config);
  const key = JSON.stringify([nft.contractAddress, nft.tokenId, image, links]);
  if (container.dataset.adLinkKey === key) return;
  const doc = container.ownerDocument;
  const icon = ({ url, label, image, fallback }) => {
    const anchor = doc.createElement('a');
    anchor.href = url;
    anchor.target = '_blank';
    anchor.rel = 'noopener noreferrer';
    anchor.title = label;
    anchor.setAttribute('aria-label', label);
    const text = doc.createElement('span');
    text.textContent = fallback;
    text.setAttribute('aria-hidden', 'true');
    anchor.append(text);
    if (image) {
      const img = doc.createElement('img');
      img.alt = '';
      img.referrerPolicy = 'no-referrer';
      img.addEventListener('error', () => { img.remove(); anchor.title = `${label} (icon unavailable)`; }, { once: true });
      img.src = image;
      anchor.append(img);
    }
    return anchor;
  };
  container.replaceChildren(icon({
    url: nftMarketUrl(nft, { ...config, chainId: 8453 }),
    label: 'View this DVert in DecentMarket; purchase when listed', image, fallback: 'D',
  }), ...links.map(link => icon({ url: link.url, label: `Visit ${link.label}`,
    image: link.icon || new URL('/favicon.ico', link.url).href, fallback: link.label.slice(0, 1).toUpperCase() })));
  container.dataset.adLinkKey = key;
  container.hidden = false;
}

export function initRadioAdLinks({ document: doc = document, config = window.DecentConfig || {},
  fetchPage = async options => (await import('./nft-loader.js')).fetchNftCatalogPage(options) } = {}) {
  const container = doc.createElement('nav');
  container.id = 'radio-ad-links';
  container.className = 'ad-playback-links';
  container.setAttribute('aria-label', 'Current advert links');
  container.hidden = true;
  doc.body.append(container);
  let generation = 0, cachedAt = 0, cached = null;
  const catalog = () => {
    if (cached && Date.now() - cachedAt < 60000) return cached;
    cachedAt = Date.now();
    cached = (async () => {
      const nfts = [];
      let offset = 0;
      do {
        const page = await fetchPage({ config, offset });
        nfts.push(...page.nfts);
        offset = page.nextOffset;
      } while (offset !== null);
      return nfts;
    })().catch(error => { cached = null; throw error; });
    return cached;
  };
  const clear = () => { generation++; renderAdPlaybackLinks(container, null); };
  let player, ad;
  const stopped = event => {
    clear();
    if (event?.detail?.reason === 'paused') return;
    player?.removeEventListener('playing', show);
    player?.removeEventListener('pause', clear);
    player = ad = null;
  };
  async function show() {
    if (!player || player.paused || player.ended) return;
    const detail = ad;
    const current = generation;
    try {
      const records = detail.nft ? [] : await catalog();
      if (current !== generation) return;
      renderAdPlaybackLinks(container, playingAdNft(detail, records), config);
    } catch (error) {
      if (current !== generation) return;
      console.warn('[DVert] Playback links unavailable:', error.message);
      container.textContent = 'Ad links unavailable';
      container.hidden = false;
    }
  }
  const playing = ({ detail }) => {
    stopped();
    if (!detail?.isDevert && !detail?.nft?.isDevertAd) return;
    // Now-playing metadata can arrive before autoplay is allowed or the listener tunes in.
    player = doc.getElementById(detail.mediaType === 'video/mp4' ? 'radio-video-player' : 'audio-player');
    if (!player) {
      console.warn('[DVert] Playback links unavailable: missing radio player.');
      return;
    }
    ad = detail;
    player.addEventListener('playing', show);
    player.addEventListener('pause', clear);
    void show();
  };
  doc.addEventListener('dbusk-now-playing', playing);
  doc.addEventListener('dbusk-now-playing-stopped', stopped);
  return () => {
    stopped();
    doc.removeEventListener('dbusk-now-playing', playing);
    doc.removeEventListener('dbusk-now-playing-stopped', stopped);
    container.remove();
  };
}
