// Pilot-booking Supporter success gifts live in the shared RewardNftEscrow under lot "decentbusking:live:<bookingId>".
// The USDC fee escrow is untouched; fixed-asset bookings already hold their gift in the booking escrow itself.
import { NFT_ESCROW, NFT_ESCROW_ABI, readEscrowLot } from './nft-escrow.mjs?v=20261201-nft-escrow';
import { LIVE_PILOT_POLICY } from './live-bookings.mjs?v=20261108-live-audio-pilot';

export const LIVE_GIFT_SCOPE = 'live';
export const LIVE_GIFT_CLAIM_DAYS = 14;
const DAY = 86_400_000;

export function pilotGiftToken(b) {
  if (b?.payoutPolicy !== LIVE_PILOT_POLICY || b.gift) return null;
  const match = /DecentNFT\s+(0x[0-9a-fA-F]{40}),\s*token\s+(\d+)/.exec(b.additionalOffer || '');
  return match ? { contract: match[1].toLowerCase(), tokenId: match[2], quantity: 1n } : null;
}
export const liveGiftDeadline = b => new Date(Date.parse(b.endUtc) + LIVE_GIFT_CLAIM_DAYS * DAY).toISOString();
export const liveGiftWorkLabel = (b, token) =>
  `decentbusking:live-gift:${b.id}:${String(b.wallet).toLowerCase()}:${token.contract}:${token.tokenId}`;

export function liveGiftEscrowView({ b, lot, now = Date.now() }) {
  const token = pilotGiftToken(b);
  if (!token || !NFT_ESCROW.address) return null;
  const name = `Supporter #${token.tokenId}`;
  if (!lot) return { text: `🎖 ${name} success gift · reading escrow…`, actions: [] };
  if (lot.error) return { text: `🎖 ${name} success gift · escrow unreadable (${lot.error}). Refresh before acting.`, actions: [] };
  if (lot.released) return { text: `🎁 ${name} released from escrow to the performer.`, actions: [] };
  const held = BigInt(lot.held || 0n);
  if (lot.accepted === false && !held) return { text: `🎖 ${name} · collection not allowlisted for escrow; send it from the admin wallet after steward review.`, actions: [] };
  const ended = now >= Date.parse(b.endUtc);
  const deadline = lot.claimDeadline || Date.parse(liveGiftDeadline(b));
  const closed = now >= deadline;
  const until = new Date(deadline).toLocaleDateString();
  if (held >= token.quantity) {
    const actions = [];
    if (ended && !b.cancelled && !closed) actions.push(['giftEscrowRelease', `🎁 Release ${name} to performer`]);
    if (closed) actions.push(['giftEscrowReclaim', `↩ Reclaim ${held}`]);
    return { text: `🔒 ${held} × ${name} locked in the shared NFT escrow until ${until}.${b.cancelled ? ' Booking canceled: reclaim after the claim window.'
      : ended ? '' : ' Release opens after the performance and steward review.'}`, actions };
  }
  if (b.cancelled || closed) return { text: `🎖 ${name} success gift · not escrowed.`, actions: held > 0n && closed ? [['giftEscrowReclaim', `↩ Reclaim ${held}`]] : [] };
  return { text: `🎖 ${name} success gift · still in the admin wallet. Lock it so the performer can see it is reserved.`, actions: [['giftEscrowDeposit', `🔒 Escrow ${name}`]] };
}

export async function readLiveGiftLot({ ethers, provider, b }) {
  const token = pilotGiftToken(b);
  const lot = await readEscrowLot({ ethers, provider, scope: LIVE_GIFT_SCOPE, id: b.id, token });
  const escrow = new ethers.Contract(NFT_ESCROW.address, NFT_ESCROW_ABI, provider);
  return { ...lot, released: await escrow.usedWorkRefs(ethers.id(liveGiftWorkLabel(b, token))) };
}

export async function releaseLiveGift({ w, b }) {
  const token = pilotGiftToken(b);
  const escrow = new w.ethers.Contract(NFT_ESCROW.address, NFT_ESCROW_ABI, w.signer);
  const args = [w.ethers.id(`decentbusking:${LIVE_GIFT_SCOPE}:${b.id}`), token.contract, token.tokenId, b.wallet, token.quantity,
    w.ethers.id(liveGiftWorkLabel(b, token))];
  await escrow.release.staticCall(...args);
  await w.check();
  const tx = await escrow.release(...args);
  if ((await tx.wait(2))?.status !== 1) throw new Error('Gift release did not confirm');
  return tx.hash;
}
