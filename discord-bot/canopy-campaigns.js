import { Contract, id, isAddress } from 'ethers';
import { publicCanopyCreators, signedPublicCreator, verifyCreatorMintReceipt } from './first-project.js';
import { CANOPY_APPLICATION, CANOPY_REFERRAL_VERSION } from '../js/promotions.mjs';

const transactionHash = /^0x[0-9a-f]{64}$/i;
const validAddress = value => isAddress(value) && !/^0x0{40}$/i.test(value);
const equal = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();
const MINTER_ABI = [
  'function productCreator(uint256) view returns(address)',
  'function productProject(uint256) view returns(bytes32)',
  'function isCreatorProjectApproved(address,bytes32) view returns(bool)',
];

export const CANOPY_PINNER_LABELS = Object.freeze({ verifier: 'Canopy creator verifier', member: 'Canopy creator',
  identity: 'Canopy creator profile', content: 'Canopy data' });
export const canopyCreatorMemberHash = wallet => id(`decentcanopy-creator:${String(wallet).toLowerCase()}`);

// Canopy pinners are wallets with one signed, published Canopy creator profile; the owner still approves each node.
export function createCanopyCreatorVerifier({ fetchImpl = fetch } = {}) {
  return async wallet => {
    if (!validAddress(wallet)) throw new Error('Valid creator wallet required');
    const { index } = await publicCanopyCreators(fetchImpl);
    signedPublicCreator(index, wallet);
    return canopyCreatorMemberHash(wallet);
  };
}

// A referral converts when the referred creator mints their own approved Supporter series through the sidecar.
export function createSupporterReferralVerifier({ provider, collectionAddress, minterAddress }) {
  if (!collectionAddress && !minterAddress) return null;
  if (![collectionAddress, minterAddress].every(validAddress)) {
    throw new Error('Supporter referrals require valid nonzero Base collection and creator minter addresses');
  }
  const minter = new Contract(minterAddress, MINTER_ABI, provider);
  async function verifySupporterMint({ wallet, mintTxHash, campaign, joinedAt }) {
    if (campaign?.application !== CANOPY_APPLICATION || campaign.qualificationVersion !== CANOPY_REFERRAL_VERSION) {
      throw new Error('This is not a Canopy Supporter referral campaign');
    }
    if (!validAddress(wallet) || !transactionHash.test(mintTxHash || '')) {
      throw new Error('The referred creator wallet and their Supporter mint transaction are required');
    }
    if ((await provider.getNetwork()).chainId !== 8453n) throw new Error('Supporter referral evidence must be on Base');
    const { receipt, block, mintBlock, tokenId, projectHash } = await verifyCreatorMintReceipt({ provider,
      collectionAddress, minterAddress, wallet, mintTxHash, joinedAt, startsAt: campaign.startsAt, endsAt: campaign.endsAt });
    const overrides = { blockTag: block };
    const [creator, boundProject, approved] = await Promise.all([minter.productCreator(tokenId, overrides),
      minter.productProject(tokenId, overrides), minter.isCreatorProjectApproved(wallet, projectHash, overrides)]);
    if (!equal(creator, wallet) || boundProject !== projectHash || !approved) {
      throw new Error('Creator or project approval is missing or revoked');
    }
    return { version: CANOPY_REFERRAL_VERSION, wallet: wallet.toLowerCase(), mintTxHash: mintTxHash.toLowerCase(),
      tokenId: tokenId.toString(), projectHash, mintBlockNumber: receipt.blockNumber, mintBlockHash: receipt.blockHash,
      mintedAt: new Date(mintBlock.timestamp * 1000).toISOString(), collection: collectionAddress.toLowerCase(),
      minter: minterAddress.toLowerCase(), checkedBlock: block };
  }
  verifySupporterMint.deployment = { chainId: 8453, collectionAddress: collectionAddress.toLowerCase(),
    minterAddress: minterAddress.toLowerCase() };
  return verifySupporterMint;
}

const CID = /^(Qm[1-9A-HJ-NP-Za-km-z]{44}|baf[a-z2-7]{20,100})$/;
// The Canopy manifest is built by DecentCanopy's Actions workflow; Busking's catalogue is the fallback subset.
export function createCanopyManifestSource({ url = 'https://raw.githubusercontent.com/TheJollyLaMa/DecentCanopy/main/data/canopy-pin-manifest.json',
  fallback, fetchImpl = fetch, ttlMs = 600000, now = () => Date.now() } = {}) {
  let cached = null, fetchedAt = 0;
  return async () => {
    if (cached && now() - fetchedAt < ttlMs) return cached;
    try {
      const response = await fetchImpl(url, { cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(20000) });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const text = await response.text();
      if (Buffer.byteLength(text) > 10_000_000) throw new Error('manifest exceeds its size limit');
      const manifest = JSON.parse(text);
      if (manifest?.schema !== 'decentcanopy/pin-manifest/v1' || manifest.chainId !== 8453 ||
          !Array.isArray(manifest.entries) || !manifest.entries.length || manifest.entries.length > 50000 ||
          manifest.entries.some(entry => !CID.test(entry?.cid || ''))) throw new Error('manifest is invalid');
      cached = { ...manifest, source: 'decentcanopy' };
      fetchedAt = now();
      return cached;
    } catch (error) {
      if (cached) return cached;
      if (!fallback) throw new Error(`Canopy pin manifest unavailable: ${error.message}`);
      return { ...await fallback(), source: 'decentbusking-fallback', fallbackReason: error.message };
    }
  };
}
