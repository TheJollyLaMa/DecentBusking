export const LONG_FORM_FEE_UNITS = 3_000_000n;
export const LONG_FORM_SLOT_SECONDS = 1200;
export const LONG_FORM_FADE_SECONDS = 15;
export const LONG_FORM_CHECKOUT_ABI = [
  'function djuke() view returns(address)',
  'function paused() view returns(bool)',
  'function paymentToken() view returns(address)',
  'function fundRouter() view returns(address)',
  'function SURCHARGE() view returns(uint256)',
  'function requestOwners(uint256) view returns(address)',
  'function requestPlay(bytes32,uint256,uint256,uint256,bytes,bytes) returns(uint256)',
  'function replaceRequest(uint256,bytes32,uint256,uint256,bytes)',
  'function REFUND_DELAY() view returns(uint256)',
  'function heldRequests() view returns(uint256[])',
  'function escrows(uint256) view returns(address listener,uint64 createdAt,uint8 status)',
  'function releaseSurcharge(uint256)',
  'function refundSurcharge(uint256)',
];
export const LONG_FORM_REFUND_AFTER_FAILURES = 3;
export const LONG_FORM_TYPES = { LongFormCheckout: [
  { name: 'listener', type: 'address' }, { name: 'songId', type: 'bytes32' },
  { name: 'maxPrice', type: 'uint256' }, { name: 'nonce', type: 'uint256' }, { name: 'deadline', type: 'uint256' },
] };
export const LONG_FORM_REPLACEMENT_TYPES = { LongFormReplacement: [
  { name: 'listener', type: 'address' }, { name: 'requestId', type: 'uint256' },
  { name: 'songId', type: 'bytes32' }, { name: 'revision', type: 'uint256' }, { name: 'deadline', type: 'uint256' },
] };
export const longFormDomain = address => ({
  name: 'DJukeLongFormCheckout', version: '1', chainId: 8453, verifyingContract: address,
});
export function djukeSongLabel(track) {
  return `${track.title}${track.artist ? ` - ${track.artist}` : ''}${track.longForm ? ' (long-form, $3 extra; 20 min max)' : ''}`;
}
