import { Contract, Interface, id, isAddress } from 'ethers';
import { firstPublishedCanopyProject, publicCanopyCreators, publicCanopyRevision, signedPublicCreator, verifyCreatorMintReceipt } from './first-project.js';
import { CANOPY_APPLICATION, CANOPY_REFERRAL_VERSION } from '../js/promotions.mjs';
import { CANOPY_REFERRAL_SPLIT, CANOPY_REFERRAL_GIFT } from '../js/canopy-referral-split.mjs';

const transactionHash = /^0x[0-9a-f]{64}$/i;
const validAddress = value => isAddress(value) && !/^0x0{40}$/i.test(value);
const equal = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();
const MINTER_ABI = [
  'function productCreator(uint256) view returns(address)',
  'function productProject(uint256) view returns(bytes32)',
  'function isCreatorProjectApproved(address,bytes32) view returns(bool)',
  'function creatorProjectCount(address) view returns(uint64)',
  'function collection() view returns(address)',
];
// DecentMarket a617442: deployments/creator-supporter-base.json and
// CreatorSupporterMinter_v0.1.sol. The count is lifetime approved PROJECTS,
// not series; repeated registration of one project creates fresh token IDs.
export const CANOPY_CREATOR_MINTER = '0x3e62ef3e204799ffd658b37b32ff8a359c0af4ad';
const aggregateABI = ['function aggregate3((address target,bool allowFailure,bytes callData)[]) view returns((bool success,bytes returnData)[])'];
const minterCalls = new Interface(MINTER_ABI);
const tokenNumber = value => typeof value === 'string' && /^(?:0|[1-9]\d{0,77})$/.test(value) && BigInt(value) < 2n ** 256n;
export function validNewcomerWitness(witness, wallet) {
  return witness?.wallet === wallet && /^[0-9a-f]{40}$/.test(witness.sourceRevision || '') &&
    Number.isSafeInteger(witness.blockNumber) && witness.blockNumber > 0 &&
    transactionHash.test(witness.blockHash || '') && tokenNumber(witness.nextTokenId) && witness.creatorProjectCount === '0';
}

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
export function createSupporterReferralVerifier({ provider, collectionAddress, minterAddress, fetchImpl = fetch }) {
  if (!collectionAddress && !minterAddress) return null;
  if (![collectionAddress, minterAddress].every(validAddress)) {
    throw new Error('Supporter referrals require valid nonzero Base collection and creator minter addresses');
  }
  const minter = new Contract(minterAddress, MINTER_ABI, provider);
  const splitReady = equal(minterAddress, CANOPY_CREATOR_MINTER) && equal(collectionAddress, CANOPY_REFERRAL_GIFT.contract);
  const collection = new Contract(collectionAddress, ['function nextTokenId() view returns(uint256)'], provider);
  async function verifyNewcomer({ wallet }) {
    if (!validAddress(wallet) || (await provider.getNetwork()).chainId !== 8453n) throw new Error('New creator evidence requires a Base wallet');
    const { sha, index } = await publicCanopyCreators(fetchImpl);
    if (index?.version !== 1 || !Array.isArray(index.creators) || index.creators.some(e => !validAddress(e?.record?.wallet)) ||
        !Array.isArray(index.publications) || index.publications.some(e => !validAddress(e?.wallet) ||
          !['published', 'error'].includes(e.status))) throw new Error('Canopy account history unavailable');
    if (index.creators.some(e => equal(e.record.wallet, wallet)) ||
        index.publications.some(e => e.status === 'published' && equal(e.wallet, wallet))) throw new Error('Creator has already published on Canopy');
    const blockNumber = (await provider.getBlockNumber()) - 1;
    const block = await provider.getBlock(blockNumber);
    const overrides = { blockTag: blockNumber };
    const [count, nextId, bound] = await Promise.all([minter.creatorProjectCount(wallet, overrides),
      collection.nextTokenId(overrides), minter.collection(overrides)]);
    if (count !== 0n || !equal(bound, collectionAddress)) throw new Error('Expected a new creator with no previous approved Canopy projects');
    const witness = { wallet: wallet.toLowerCase(), sourceRevision: sha, blockNumber, blockHash: block?.hash,
      nextTokenId: String(nextId), creatorProjectCount: String(count) };
    if (!validNewcomerWitness(witness, witness.wallet) || (await provider.getBlock(blockNumber))?.hash !== witness.blockHash ||
        await publicCanopyRevision(fetchImpl) !== sha) {
      throw new Error('Canopy account history unavailable');
    }
    return witness;
  }
  async function verifySupporterMint({ wallet, mintTxHash, campaign, joinedAt, newcomer }) {
    const split = campaign?.qualificationVersion === CANOPY_REFERRAL_SPLIT && splitReady;
    if (campaign?.application !== CANOPY_APPLICATION || !split && campaign.qualificationVersion !== CANOPY_REFERRAL_VERSION) {
      throw new Error('This is not a Canopy Supporter referral campaign');
    }
    if (!validAddress(wallet) || !transactionHash.test(mintTxHash || '')) {
      throw new Error('The referred creator wallet and their Supporter mint transaction are required');
    }
    if ((await provider.getNetwork()).chainId !== 8453n) throw new Error('Supporter referral evidence must be on Base');
    let publication;
    if (split) {
      if (!validNewcomerWitness(newcomer, wallet.toLowerCase()) ||
          (await provider.getBlock(newcomer.blockNumber))?.hash !== newcomer.blockHash) throw new Error('Missing or noncanonical pre-onboarding witness');
      const atJoin = { blockTag: newcomer.blockNumber };
      const [count, nextId] = await Promise.all([minter.creatorProjectCount(wallet, atJoin), collection.nextTokenId(atJoin)]);
      if (count !== 0n || String(nextId) !== newcomer.nextTokenId) throw new Error('Recorded new-creator history does not match Base at join');
      publication = await firstPublishedCanopyProject({ ...await publicCanopyCreators(fetchImpl), wallet, joinedAt, fetchImpl });
    }
    const { receipt, block, mintBlock, tokenId, projectHash } = await verifyCreatorMintReceipt({ provider,
      collectionAddress, minterAddress, wallet, mintTxHash, joinedAt, startsAt: campaign.startsAt, endsAt: campaign.endsAt,
      strict: split, projectHash: split ? id(publication.projectId) : undefined });
    const overrides = { blockTag: block };
    const [creator, boundProject, approved] = await Promise.all([minter.productCreator(tokenId, overrides),
      minter.productProject(tokenId, overrides), minter.isCreatorProjectApproved(wallet, projectHash, overrides)]);
    if (!equal(creator, wallet) || boundProject !== projectHash || !approved) {
      throw new Error('Creator or project approval is missing or revoked');
    }
    if (split) {
      const start = BigInt(newcomer.nextTokenId);
      if (receipt.blockNumber <= newcomer.blockNumber || Date.parse(publication.firstProjectPublishedAt) >= mintBlock.timestamp * 1000 ||
          tokenId < start || tokenId - start > 512n) throw new Error('Cannot establish first mint after first-project publication within verification bounds');
      // All prior sidecar series require a lifetime approval. The confirmed zero
      // at join excludes IDs before start. Check EVERY intervening sequential
      // ID, including earlier transactions in the same block; no log lookback.
      const aggregate = new Contract('0xcA11bde05977b3631167028862bE2a173976CA11', aggregateABI, provider);
      for (let n = start; n < tokenId;) {
        const batch = [];
        while (n < tokenId && batch.length < 64) batch.push([minterAddress, false, minterCalls.encodeFunctionData('productCreator', [n++])]);
        const rows = await aggregate.aggregate3(batch, { blockTag: receipt.blockNumber });
        if (rows.length !== batch.length || rows.some(row => !row.success)) throw new Error('Incomplete first-mint history');
        if (rows.some(row => equal(minterCalls.decodeFunctionResult('productCreator', row.returnData)[0], wallet))) {
          throw new Error('Creator has an earlier registered Supporter series');
        }
      }
      if ((await provider.getBlock(receipt.blockNumber))?.hash !== receipt.blockHash) throw new Error('Mint no longer canonical; retry');
      if (await publicCanopyRevision(fetchImpl) !== publication.sourceRevision) throw new Error('Canopy publication changed during verification; retry');
    }
    return { version: campaign.qualificationVersion, ...publication, wallet: wallet.toLowerCase(), mintTxHash: mintTxHash.toLowerCase(),
      tokenId: tokenId.toString(), projectHash, mintBlockNumber: receipt.blockNumber, mintBlockHash: receipt.blockHash,
      mintedAt: new Date(mintBlock.timestamp * 1000).toISOString(), collection: collectionAddress.toLowerCase(),
      minter: minterAddress.toLowerCase(), checkedBlock: block };
  }
  // A canopyReferrers offer enrols a referrer who has one signed, published Canopy creator profile (the pinner rule).
  async function verifyCreator({ wallet }) {
    const { sha, index } = await publicCanopyCreators(fetchImpl);
    try {
      const { entry } = signedPublicCreator(index, wallet);
      return { sourceRevision: sha, profileCid: entry.cid };
    } catch (error) {
      if (/unavailable/.test(error.message)) throw error;
      throw new Error('Your inviter is not on the Canopy yet: referring needs their published Canopy creator profile');
    }
  }
  if (splitReady) Object.assign(verifySupporterMint, { verifyNewcomer, verifyCreator });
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
