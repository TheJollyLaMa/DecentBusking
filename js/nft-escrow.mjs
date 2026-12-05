// Shared RewardNftEscrow sidecar on Base: one contract escrows Supporter (ERC-1155) and ERC-721 rewards
// for every campaign, promotion or live booking, keyed by keccak256("decentbusking:<scope>:<id>").
export const NFT_ESCROW = Object.freeze({ chainId: 8453, address: '0x7a3C23dcAaa4cF3e87a41bEF113aCFb490E86b91', version: 'reward-nft-escrow-v1' });
export const NFT_ESCROW_ABI = Object.freeze([
  'function escrows(bytes32) view returns (address depositor,uint64 claimDeadline)',
  'function held(bytes32,address,uint256) view returns (uint256)',
  'function hasRole(bytes32 role,address account) view returns (bool)',
  'function DEPOSITOR_ROLE() view returns (bytes32)',
  'function RELEASER_ROLE() view returns (bytes32)',
  'function tokenKind(address) view returns (uint8)',
  'function usedWorkRefs(bytes32) view returns (bool)',
  'function release(bytes32 escrowId,address token,uint256 tokenId,address recipient,uint256 amount,bytes32 workRef)',
  'function reclaim(bytes32 escrowId,address token,uint256 tokenId,uint256 amount)',
  'function extendClaimDeadline(bytes32 escrowId,uint64 claimDeadline)',
  'event Deposited(bytes32 indexed escrowId,address indexed token,uint256 indexed tokenId,address depositor,uint256 amount,uint64 claimDeadline)',
  'event Released(bytes32 indexed escrowId,address indexed token,uint256 indexed tokenId,address recipient,uint256 amount,bytes32 workRef)',
  'event Reclaimed(bytes32 indexed escrowId,address indexed token,uint256 indexed tokenId,address depositor,uint256 amount)',
  'event ClaimDeadlineExtended(bytes32 indexed escrowId,uint64 claimDeadline)',
]);
const ERC1155_ABI = ['function balanceOf(address,uint256) view returns (uint256)',
  'function safeTransferFrom(address from,address to,uint256 id,uint256 value,bytes data)'];

export const nftEscrowLabel = (scope, id) => `decentbusking:${scope}:${id}`;
export const nftEscrowId = (ethers, scope, id) => ethers.id(nftEscrowLabel(scope, id));
export const supporterWorkLabel = (campaignId, wallet, tokenKey) =>
  `decentbusking:supporter:${campaignId}:${String(wallet).toLowerCase()}:${tokenKey}`;
// Escrow paths are used only when the address is deployed AND the worker advertises the matching verifier.
export const nftEscrowReady = features => Boolean(NFT_ESCROW.address) && features?.nftEscrow === NFT_ESCROW.version;

export async function readEscrowLot({ ethers, provider, scope = 'campaign', id, token }) {
  const escrow = new ethers.Contract(NFT_ESCROW.address, NFT_ESCROW_ABI, provider);
  const escrowId = nftEscrowId(ethers, scope, id);
  const [held, info, kind] = await Promise.all([escrow.held(escrowId, token.contract, token.tokenId), escrow.escrows(escrowId),
    escrow.tokenKind(token.contract)]);
  // Only allowlisted ERC-1155 collections (kind 1) can be deposited; others keep the admin-wallet path.
  return { escrowId, held: BigInt(held), depositor: info.depositor, claimDeadline: Number(info.claimDeadline) * 1000,
    accepted: Number(kind) === 1 };
}

// One wallet transaction: the token's safeTransferFrom into the escrow carries (escrowId, claimDeadline).
export async function depositEscrowLot({ w, scope = 'campaign', id, token, quantity, claimDeadline, onStep = () => {}, onStage = () => {}, onBroadcast = () => {} }) {
  const amount = BigInt(quantity);
  if (amount < 1n) throw new Error('Escrow at least one copy');
  const deadline = Math.floor(Date.parse(claimDeadline) / 1000);
  if (!(deadline * 1000 > Date.now())) throw new Error('Escrow needs a claim deadline in the future');
  const nft = new w.ethers.Contract(token.contract, ERC1155_ABI, w.signer);
  const owned = await nft.balanceOf(w.address, token.tokenId);
  if (owned < amount) throw new Error(`Admin wallet holds ${owned} of Supporter #${token.tokenId}; escrow needs ${amount}`);
  const data = w.ethers.AbiCoder.defaultAbiCoder().encode(['bytes32', 'uint64'], [nftEscrowId(w.ethers, scope, id), deadline]);
  const args = [w.address, NFT_ESCROW.address, token.tokenId, amount, data];
  await nft.safeTransferFrom.staticCall(...args);
  await w.check?.();
  onStep(`🦊 Confirm moving ${amount} × Supporter #${token.tokenId} into escrow`);
  onStage();
  const tx = await nft.safeTransferFrom(...args);
  onBroadcast(tx.hash);
  onStep('⏳ Locking in escrow on Base…');
  if ((await tx.wait())?.status !== 1) throw new Error('Escrow deposit did not confirm');
  return tx.hash;
}

export async function extendEscrowDeadline({ w, id, claimDeadline, onStep = () => {}, onStage = () => {}, onBroadcast = () => {} }) {
  const deadline = Math.floor(Date.parse(claimDeadline) / 1000);
  if (!Number.isSafeInteger(deadline) || deadline * 1000 <= Date.now()) throw new Error('Choose a future NFT claim deadline');
  const escrow = new w.ethers.Contract(NFT_ESCROW.address, NFT_ESCROW_ABI, w.signer);
  const args = [nftEscrowId(w.ethers, 'campaign', id), deadline];
  await escrow.extendClaimDeadline.staticCall(...args);
  await w.check();
  onStep('Confirm extending the existing NFT escrow claim deadline');
  onStage();
  const tx = await escrow.extendClaimDeadline(...args);
  onBroadcast(tx.hash);
  if ((await tx.wait())?.status !== 1) throw new Error('NFT claim deadline extension did not confirm');
  return tx.hash;
}

export async function reclaimEscrowLot({ w, scope = 'campaign', id, token, quantity, onStep = () => {} }) {
  const escrow = new w.ethers.Contract(NFT_ESCROW.address, NFT_ESCROW_ABI, w.signer);
  const args = [nftEscrowId(w.ethers, scope, id), token.contract, token.tokenId, BigInt(quantity)];
  await escrow.reclaim.staticCall(...args);
  await w.check?.();
  onStep(`🦊 Confirm returning ${quantity} × Supporter #${token.tokenId} from escrow`);
  const tx = await escrow.reclaim(...args);
  onStep('⏳ Returning from escrow…');
  if ((await tx.wait())?.status !== 1) throw new Error('Escrow reclaim did not confirm');
  return tx.hash;
}
