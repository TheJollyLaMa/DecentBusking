const BASESCAN_ADDRESS = 'https://basescan.org/address/';

export const DMTV_ESCROW_ADDRESS = '0x82a21D2039C239d141a26Fa82999bFC2b295aba6';
// The $3 long-form surcharge reaches funds from these add-ons, not from DJuke itself.
export const DJUKE_LONG_FORM_ADDRESSES = Object.freeze([
  '0x3465Fd98C2572febdc0c4EAF9Ad0f9878349A2D1',
  '0xA4C397A308C52F8746e4EE8Ad4626DeA8C4fB48e',
]);

const ADDRESS_BOOK = [
  { address: '0x8ecca903e2a6Daa8CCbB933700e4F2C58C44A4B5', label: 'ArtFi settlement router', kind: 'contract' },
  { address: '0x333Aa353d6fc70aE79Cf91CE090645CD740FEf59', label: '🜡🎰 DJuke v0.2🎶', kind: 'contract' },
  { address: '0x5d07489163feBCdB39C9F579CCC36dff5A067FF9', label: '🜡🎰 DJuke v0.3🎶', kind: 'contract' },
  { address: '0xBBCb7F7369978cbdc32C6719B1d24B07f3d55619', label: '🜡🎰 DJuke v0.4🎶', kind: 'contract' },
  { address: '0xf51D2F7892cF9D49e14DF4afDf227a59ee170A51', label: '🜡🎰 DJuke v0.5🎶', kind: 'contract' },
  { address: DJUKE_LONG_FORM_ADDRESSES[0], label: '🜡🎰 DJuke long-form escrow🎶', kind: 'contract' },
  { address: DJUKE_LONG_FORM_ADDRESSES[1], label: '🜡🎰 DJuke long-form v1 (retired)🎶', kind: 'contract' },
  { address: '0x135Cbc573F87637158eb3186C87c584fb0B34CD9', label: '☿📜 DeVert v0.1🔊', kind: 'contract' },
  { address: '0x9ebf98367319E6c8b15b5517d808CCfEb3dddA61', label: '☿📜 DVert paid queue v0.1🔊', kind: 'contract' },
  { address: '0xc73c9623C6E8E9c43872b1883ae4A290F2BAdD6F', label: '☿📜 DeVert v0.2🔊', kind: 'contract' },
  { address: '0x3A771295af7F15B68c53251683916b65440eD8d3', label: '☿📜 DVert paid queue v0.2🔊 (sponsored campaigns)', kind: 'contract' },
  { address: '0xe54609f022A8D760417E7cc0Eea6360b6E1D11Bb', label: '☿📜 DVert paid queue v0.2🔊', kind: 'contract' },
  { address: DMTV_ESCROW_ADDRESS, label: '⚸ 📺DMTv 0.1✨', kind: 'contract' },
  { address: '0x64D5aDc50E5513975EfF7e9ba366B7eE58586fa3', label: 'DecentNFT v0.3', kind: 'contract' },
  { address: '0xe63EC9f8228720bAAC2fD528C0A6d06B3Dc5439B', label: 'DecentNFT v0.2', kind: 'contract' },
  { address: '0x31b07b83e99A9bdF379bf40225b8A80d3804C89d', label: 'DecentMarket escrow', kind: 'contract' },
  { address: '0x3E62Ef3E204799fFD658B37b32Ff8A359c0AF4aD', label: 'Creator Supporter sidecar', kind: 'contract' },
  { address: '0x77a4D39E1926dB9870De6172aB8079c2CfA68946', label: 'Creator Supporter listings', kind: 'contract' },
  { address: '0xAa0207731e9F836273634F7B08cE87FfAA125183', label: 'Busking tip router v0.1', kind: 'contract' },
  { address: '0xf774E24cda0732Fa57B167A57D30204842df30DD', label: 'Busking tip split router v0.2', kind: 'contract' },
  { address: '0x20C08F2e877389D68cFbcF49664211E8CE9554Ec', label: 'Live Performance escrow', kind: 'contract' },
  { address: '0x64A5CE57c5dA4C35688b72366Ec505E020ec9Ce8', label: 'Live Performance asset escrow', kind: 'contract' },
  { address: '0x05D1151d75b4369343f983F5F0233bdcEc5ba84A', label: 'Song split wallet factory', kind: 'contract' },
  { address: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', label: 'USDC', kind: 'token' },
];

export function isDmtvEscrow(address) {
  const configured = globalThis.window?.DecentConfig?.dmtvEscrowAddress || DMTV_ESCROW_ADDRESS;
  return Boolean(address) && normalizeKnownAddress(address) === normalizeKnownAddress(configured);
}

export function isDjukeLongForm(address) {
  const normalized = normalizeKnownAddress(address);
  const configured = globalThis.window?.DecentConfig?.djukeLongFormCheckoutAddress;
  return Boolean(address) && [...DJUKE_LONG_FORM_ADDRESSES, configured].some(entry => entry && normalizeKnownAddress(entry) === normalized);
}

const ADDRESS_MAP = new Map(ADDRESS_BOOK.map(entry => [entry.address.toLowerCase(), entry]));

export function normalizeKnownAddress(address) {
  return String(address || '').toLowerCase();
}

export function knownAddressEntry(address) {
  return ADDRESS_MAP.get(normalizeKnownAddress(address)) || null;
}

export function basescanAddressUrl(address) {
  return `${BASESCAN_ADDRESS}${address}`;
}

export function labelKnownAddress(address) {
  const entry = knownAddressEntry(address);
  if (!entry) return null;
  return {
    address: entry.address,
    label: entry.label,
    kind: entry.kind,
    href: entry.kind === 'contract' ? `${basescanAddressUrl(entry.address)}#code` : basescanAddressUrl(entry.address),
  };
}
