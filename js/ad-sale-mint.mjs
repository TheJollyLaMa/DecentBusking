// Owner mint for a collaborative DVert with sale figures: two wallet confirmations.
//   1. One DecentNFT multicall registers the capped token (royalties to the collaboration wallet) and mints each
//      collaborator's kept editions plus the pool, which goes straight to the pooled sale contract.
//   2. One pooled-sale multicall creates the collaboration wallet and opens the sale at the agreed price.
// Progress is kept per queue item, so a retry after confirmation 1 never registers or mints twice.
import { adSalePlan, POOLED_SALE } from './ad-sale.mjs?v=20261217-agency';

export const POOLED_NFT_ABI = [
  'function nextTokenId() view returns (uint256)',
  'function totalMinted(uint256 tokenId) view returns (uint256)',
  'function registerToken(uint256 maxSupply_, string tokenURI_, uint8 kind_, address royaltyReceiver, uint96 royaltyFeeBps) returns (uint256 tokenId)',
  'function mintProduct(address to, uint256 tokenId, uint256 amount)',
  'function multicall(bytes[] data) returns (bytes[] results)',
  'event TokenRegistered(uint256 indexed tokenId, address indexed creator, uint256 maxSupply, uint8 kind, string uri)',
];
export const POOLED_SALE_ABI = [
  'function predictSplit(address creator, bytes32 salt) view returns (address)',
  'function createSplit(address[] payees, uint16[] sharesBps, bytes32 salt) returns (address split)',
  'function openSale(address collection, uint256 tokenId, uint256 quantity, address payToken, uint256 unitPrice, address proceeds) returns (uint256 saleId)',
  'function saleIdPlusOne(address collection, uint256 tokenId) view returns (uint256)',
  'function getSale(uint256 saleId) view returns ((address collection, uint256 tokenId, address payToken, uint256 unitPrice, uint256 remaining, address proceeds, bool open))',
  'function buy(uint256 saleId, uint256 quantity, uint256 maxTotal)',
  'function multicall(bytes[] data) returns (bytes[] results)',
];

/** Public sale record stored in the token metadata. */
export const adSaleMetadata = (sale, split) => ({ ...sale, ...(sale.agencyBps ? { agencyWallet: POOLED_SALE.agency } : {}), chainId: POOLED_SALE.chainId, saleContract: POOLED_SALE.sale,
  payToken: POOLED_SALE.usdc, royaltyBps: POOLED_SALE.royaltyBps, split, buyerRights: POOLED_SALE.buyerRights });

export async function mintPooledAd({ ethers, signer, admin, nftAddress, track, uploadMetadata, say = () => {}, storage = globalThis.localStorage }) {
  const sale = track.adSale, plan = adSalePlan(sale);
  const provider = signer.provider;
  const nft = new ethers.Contract(nftAddress, POOLED_NFT_ABI, signer);
  const pool = new ethers.Contract(POOLED_SALE.sale, POOLED_SALE_ABI, signer);
  const salt = ethers.id(`dvert:${track.trackId}`);
  const split = await pool.predictSplit(admin, salt);
  const key = `dvert-pooled-mint:${track.trackId}`;
  let progress = JSON.parse(storage.getItem(key) || 'null');

  if (!progress) {
    // A registration still waiting in the wallet would take the token ID read below.
    if (await provider.getTransactionCount(admin, 'pending') !== await provider.getTransactionCount(admin, 'latest')) {
      throw new Error('Another transaction from this wallet is still pending. Wait for it to confirm, then mint again.');
    }
    const metadataUrl = await uploadMetadata({ adSale: adSaleMetadata(sale, split) });
    const tokenId = await nft.nextTokenId();
    const calls = [
      nft.interface.encodeFunctionData('registerToken', [sale.supply, metadataUrl, 0, split, POOLED_SALE.royaltyBps]),
      ...plan.kept.map(row => nft.interface.encodeFunctionData('mintProduct', [row.wallet, tokenId, row.amount])),
      ...(plan.donation ? [nft.interface.encodeFunctionData('mintProduct', [plan.donation.wallet, tokenId, plan.donation.amount])] : []),
      nft.interface.encodeFunctionData('mintProduct', [POOLED_SALE.sale, tokenId, plan.pool]),
    ];
    say(`Minting ${sale.supply.toLocaleString('en-US')} editions of ${track.title} — confirm 1 of 2…`);
    const receipt = await (await nft.multicall(calls)).wait();
    const registered = receipt.logs.map(log => { try { return nft.interface.parseLog(log); } catch { return null; } })
      .find(event => event?.name === 'TokenRegistered');
    if (registered?.args.tokenId !== tokenId) throw new Error(`The mint did not register token #${tokenId} as expected. Check the transaction before retrying.`);
    progress = { tokenId: tokenId.toString(), txHash: receipt.hash, metadataUrl };
    storage.setItem(key, JSON.stringify(progress));
  } else if (await nft.totalMinted(progress.tokenId) !== BigInt(sale.supply)) {
    throw new Error(`Saved progress for ${track.title} does not match token #${progress.tokenId}. Do not mint it again; ask for a review.`);
  }

  const tokenId = BigInt(progress.tokenId);
  let saleIdPlusOne = await pool.saleIdPlusOne(nftAddress, tokenId);
  if (saleIdPlusOne === 0n) {
    const calls = [
      ...(await provider.getCode(split) === '0x' ? [pool.interface.encodeFunctionData('createSplit', [plan.payees, plan.bps, salt])] : []),
      pool.interface.encodeFunctionData('openSale', [nftAddress, tokenId, plan.pool, POOLED_SALE.usdc, plan.priceUnits, split]),
    ];
    say(`Opening the sale of ${plan.pool.toLocaleString('en-US')} editions at ${sale.priceUsdc} USDC — confirm 2 of 2…`);
    await (await pool.multicall(calls)).wait();
    saleIdPlusOne = await pool.saleIdPlusOne(nftAddress, tokenId);
    if (saleIdPlusOne === 0n) throw new Error('The sale did not open. Retry to finish; nothing will be minted twice.');
  }
  return { tokenId: progress.tokenId, txHash: progress.txHash, metadataUrl: progress.metadataUrl, split, saleId: (saleIdPlusOne - 1n).toString(),
    done: () => storage.removeItem(key) };
}
