export function nftMarketUrl(nft, config = {}) {
  const url = new URL(config.marketUrl || 'https://thejollylama.github.io/DecentMarket/');
  if (config.chainId) url.searchParams.set('chainId', String(config.chainId));
  if (nft.contractAddress || config.contractAddress) url.searchParams.set('contract', nft.contractAddress || config.contractAddress);
  if (nft.tokenId != null) url.searchParams.set('tokenId', String(nft.tokenId));
  return url.toString();
}
