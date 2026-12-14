import { CANOPY_REFERRAL_GIFT } from './canopy-referral-split.mjs';
import { normalizeAdLinks } from './ad-links.mjs';
import { projectArtUrl } from './project-art.mjs';

// DecentMarket's Supporter arrival route accepts only this Base ERC-1155 collection.
export function supporterAdLink(token, project, artwork) {
  const id = String(token.tokenId ?? '');
  if (token.chainId !== 8453 || typeof token.contract !== 'string' || token.contract.toLowerCase() !== CANOPY_REFERRAL_GIFT.contract ||
      !/^(0|[1-9]\d{0,77})$/.test(id) || BigInt(id) >= 2n ** 256n) return null;
  const url = new URL('https://thejollylama.github.io/DecentMarket/');
  url.search = new URLSearchParams({ supporters: 1, chainId: 8453, nftContract: CANOPY_REFERRAL_GIFT.contract, tokenId: id });
  try {
    return normalizeAdLinks([{ url: url.href, label: `${project} Supporter #${id}`.slice(0, 80), icon: projectArtUrl(artwork) }])[0];
  } catch { return null; } // A malformed catalog entry cannot supply a playback destination.
}
