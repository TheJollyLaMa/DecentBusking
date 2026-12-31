import { Contract, Interface, id, isAddress, verifyMessage } from 'ethers';
import { createRequire } from 'node:module';

const Records = createRequire(import.meta.url)('../vendor/decent-canopy/e9fceef0/scripts/creator-records.js');

export const FIRST_PROJECT_VERSION = 'canopy-first-project-v1';
export const FIRST_PROJECT_FUND = 'decentcanopy-promotionals';
export const FIRST_PROJECT_USDC = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
const REPOSITORY = 'TheJollyLaMa/DecentCanopy';
// `updatedAt` comes from the creator's device clock; `publishedAt` is stamped by Canopy's publisher, which accepts
// signatures up to 10 minutes ahead of its clock (scripts/publishCreator.js). Allow the same drift here.
const SIGNING_CLOCK_SKEW_MS = 10 * 60 * 1000;
const transactionHash = /^0x[0-9a-f]{64}$/i;
const validAddress = value => isAddress(value) && !/^0x0{40}$/i.test(value);
const equal = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();
const MINTER_ABI = [
  'function collection() view returns(address)',
  'function productCreator(uint256) view returns(address)',
  'function productProject(uint256) view returns(bytes32)',
  'function isCreatorProjectApproved(address,bytes32) view returns(bool)',
  'function hasRole(bytes32,address) view returns(bool)',
  'event CreatorProjectLinked(uint256 indexed tokenId,address indexed creator,bytes32 indexed projectHash)',
];
const COLLECTION_ABI = [
  'function hasRole(bytes32,address) view returns(bool)',
  'function creatorOf(uint256) view returns(address)',
  'function maxSupply(uint256) view returns(uint256)',
  'function uri(uint256) view returns(string)',
  'function supportsInterface(bytes4) view returns(bool)',
  'event TransferSingle(address indexed operator,address indexed from,address indexed to,uint256 id,uint256 value)',
  'event TokenRegistered(uint256 indexed tokenId,address indexed creator,uint256 maxSupply,uint8 kind,string uri)',
];
const LISTINGS_ABI = [
  'function getListing(uint256) view returns(tuple(address seller,address creator,address collection,uint256 tokenId,address payToken,uint256 unitPrice,uint256 quantity,uint16 feeBps,uint16 royaltyBps,bool active))',
  'function allowedCollection(address) view returns(bool)',
  'function allowedPayToken(address) view returns(bool)',
  'function paused() view returns(bool)',
  'function feesConfigured() view returns(bool)',
  'function useProductCreator(address) view returns(bool)',
  'function creatorSource(address) view returns(address)',
];

export function validateFirstProjectCampaign(campaign) {
  if (campaign.application !== 'decentcanopy' || campaign.qualificationVersion !== FIRST_PROJECT_VERSION ||
      campaign.fund !== FIRST_PROJECT_FUND || campaign.asset !== 'usdc' ||
      campaign.rewardUnits !== '5000000' || campaign.maxAwards !== 12 || campaign.budgetUnits !== '60000000') {
    throw new Error('First Project requires the reviewed Canopy policy: 12 rewards of 5 Base USDC from its separate 60-USDC allocation');
  }
}

export function signedPublicProject(index, wallet, key) {
  if (!validAddress(wallet) || !/^[a-zA-Z0-9_-]{1,50}$/.test(key || '')) throw new Error('Valid creator wallet and Canopy project key required');
  const { entry, record } = signedPublicCreator(index, wallet);
  const projects = record.projects.filter(project => project.key === key);
  if (projects.length !== 1 || !projects[0].name?.trim()) throw new Error("Project is not in this wallet's published Canopy profile");
  return { entry, projectId: `decent-project:${wallet.toLowerCase()}:${key}` };
}

export function signedPublicCreator(index, wallet) {
  if (!validAddress(wallet)) throw new Error('Valid creator wallet required');
  if (index?.version !== 1 || !Array.isArray(index.creators)) throw new Error('Public Canopy creator index is unavailable');
  const entries = index.creators.filter(entry => equal(entry.record?.wallet, wallet));
  if (entries.length !== 1) throw new Error('Exactly one published creator profile is required; local drafts do not qualify');
  const entry = entries[0], record = Records.verify(entry, verifyMessage);
  if (Records.message(entry.record) !== entry.message ||
      !/^(Qm[1-9A-HJ-NP-Za-km-z]{44}|baf[a-z2-7]{20,100})$/.test(entry.cid || '') ||
      !Number.isFinite(Date.parse(entry.publishedAt))) throw new Error('Public Canopy profile signature or publication evidence is invalid');
  return { entry, record };
}

export async function publicJson(url, fetchImpl) {
  const response = await fetchImpl(url, { cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(20000) });
  if (!response.ok) throw new Error(`Public Canopy evidence unavailable (HTTP ${response.status})`);
  const text = await response.text();
  if (Buffer.byteLength(text) > 5_000_000) throw new Error('Public Canopy evidence exceeds its response limit');
  return JSON.parse(text);
}

export async function publicCanopyRevision(fetchImpl) {
  const head = await publicJson(`https://api.github.com/repos/${REPOSITORY}/commits/main`, fetchImpl);
  if (!/^[0-9a-f]{40}$/.test(head.sha || '')) throw new Error('Public Canopy source revision unavailable');
  return head.sha;
}
// Reads the creator index at one pinned GitHub revision so evidence cannot change mid-check.
export async function publicCanopyCreators(fetchImpl = fetch) {
  const sha = await publicCanopyRevision(fetchImpl);
  return { sha, index: await creatorIndexAt(sha, fetchImpl) };
}

const indexPath = 'data/decent-creators.json';
const creatorIndexAt = (sha, fetchImpl) => publicJson(`https://raw.githubusercontent.com/${REPOSITORY}/${sha}/${indexPath}`, fetchImpl);

// The latest array order alone cannot prove a first project. Walk the published
// signed previous-CID chain at one repository revision, never a browser draft or
// an arbitrary IPFS gateway. A busy/truncated history is unavailable, not new.
export async function firstPublishedCanopyProject({ sha, index, wallet, joinedAt, fetchImpl }) {
  let current = signedPublicCreator(index, wallet);
  const latest = current, history = [current], limit = 16;
  if (current.record.revision > limit) throw new Error('First-project publication history exceeds verification limit');
  if (current.record.revision > 1) {
    const changes = await publicJson(`https://api.github.com/repos/${REPOSITORY}/commits?sha=${sha}&path=${indexPath}&per_page=${limit}`, fetchImpl);
    if (!Array.isArray(changes) || changes.length > limit) throw new Error('First-project publication history is unavailable');
    for (const row of changes) {
      if (!/^[0-9a-f]{40}$/.test(row?.sha || '')) throw new Error('Unknown Canopy publication revision');
      if (row.sha === sha) continue;
      const prior = signedPublicCreator(await creatorIndexAt(row.sha, fetchImpl), wallet);
      if (prior.entry.cid === current.entry.cid && prior.entry.message === current.entry.message) continue;
      if (prior.record.revision + 1 !== current.record.revision || prior.entry.cid !== current.record.previousCid) {
        throw new Error('Broken first-project publication history');
      }
      history.unshift(prior);
      current = prior;
      if (current.record.revision === 1) break;
    }
  }
  if (current.record.revision !== 1 || current.record.previousCid !== null) throw new Error('Cannot establish the original published profile');
  // The publication receipts do not contain signed projects; use them only as
  // contrary evidence (e.g. a reset/resumed index with a second revision one).
  if (!Array.isArray(index.publications) || index.publications.some(p => equal(p?.wallet, wallet) &&
      p.status === 'published' && !history.some(({ entry, record }) => p.cid === entry.cid && p.revision === record.revision))) {
    throw new Error('Conflicting or unavailable Canopy account publication history');
  }
  let first, lastPublished = Date.parse(joinedAt);
  for (const { entry, record } of history) {
    const signed = Date.parse(record.updatedAt), published = Date.parse(entry.publishedAt);
    if (!(signed > Date.parse(joinedAt) && published > lastPublished && signed <= published + SIGNING_CLOCK_SKEW_MS)) {
      throw new Error('Profile and first project must be newly signed and published after the attributed join');
    }
    lastPublished = published;
    if (!first && record.projects.length) {
      if (record.projects.length !== 1) throw new Error('Ambiguous first project in the original project publication');
      first = { key: record.projects[0].key, publishedAt: entry.publishedAt, cid: entry.cid, revision: record.revision };
    }
    if (first && record.projects[0]?.key !== first.key) throw new Error('Original first project was removed or reordered');
  }
  if (!first) throw new Error('A signed, published first project is required');
  return { projectKey: first.key, projectId: `decent-project:${wallet.toLowerCase()}:${first.key}`,
    sourceRevision: sha, profileCid: latest.entry.cid, profileRevision: latest.record.revision,
    firstProfileCid: current.entry.cid, firstProfilePublishedAt: current.entry.publishedAt,
    firstProjectCid: first.cid, firstProjectRevision: first.revision, firstProjectPublishedAt: first.publishedAt };
}

const minterEvents = new Interface(MINTER_ABI);
const collectionEvents = new Interface(COLLECTION_ABI);
// Proves one canonical sidecar mint by `wallet` inside [max(joinedAt, startsAt), endsAt); projectHash is optional.
export async function verifyCreatorMintReceipt({ provider, collectionAddress, minterAddress, wallet, projectHash,
  mintTxHash, joinedAt, startsAt, endsAt, strict = false }) {
  const receipt = await provider.getTransactionReceipt(mintTxHash);
  const block = await provider.getBlockNumber();
  // Smart accounts relay the call: MetaMask's DelegationManager changes receipt.to, and an ERC-4337 bundler
  // (e.g. Ambire paying gas in tokens) changes receipt.from. The minter's own CreatorProjectLinked log
  // (creator = msg.sender, no forwarder) and the TransferSingle to the wallet prove the creator below.
  if (!receipt || Number(receipt.status) !== 1 || block - receipt.blockNumber + 1 < 2 ||
      !receipt.logs?.some(log => equal(log.address, minterAddress))) throw new Error('Mint needs two successful Base confirmations on the configured creator minter');
  const mintBlock = await provider.getBlock(receipt.blockNumber);
  if (strict && (!equal(receipt.hash, mintTxHash) ||
      !Number.isSafeInteger(receipt.blockNumber) || receipt.blockNumber < 1 || !Number.isSafeInteger(block) ||
      !transactionHash.test(receipt.blockHash || '') || !Number.isSafeInteger(mintBlock?.timestamp))) {
    throw new Error('Missing canonical creator mint receipt identity');
  }
  if (!Number.isFinite(Date.parse(joinedAt)) || mintBlock?.hash !== receipt.blockHash ||
      mintBlock.timestamp * 1000 < Math.max(Date.parse(joinedAt), Date.parse(startsAt)) ||
      mintBlock.timestamp * 1000 >= Date.parse(endsAt)) throw new Error('Mint must be canonical and occur after joining, inside this campaign');
  const minterLogs = receipt.logs.filter(log => equal(log.address, minterAddress))
    .map(log => minterEvents.parseLog(log)).filter(Boolean);
  const collectionLogs = receipt.logs.filter(log => equal(log.address, collectionAddress))
    .map(log => collectionEvents.parseLog(log)).filter(Boolean);
  if (strict && (minterLogs.filter(e => e.name === 'CreatorProjectLinked').length !== 1 ||
      collectionLogs.filter(e => e.name === 'TokenRegistered').length !== 1)) throw new Error('Ambiguous project registration in mint receipt');
  const linked = minterLogs.find(event => event.name === 'CreatorProjectLinked' &&
    equal(event.args.creator, wallet) && (projectHash === undefined || event.args.projectHash === projectHash));
  const tokenId = linked?.args.tokenId;
  const registered = collectionLogs.find(event => event.name === 'TokenRegistered' &&
    event.args.tokenId === tokenId && equal(event.args.creator, minterAddress) && event.args.kind === 0n);
  if (tokenId === undefined || !registered || !collectionLogs.some(event => event.name === 'TransferSingle' &&
      equal(event.args.operator, minterAddress) &&
      equal(event.args.from, '0x0000000000000000000000000000000000000000') &&
      equal(event.args.to, wallet) && event.args.id === tokenId && event.args.value > 0n)) {
    throw new Error("Mint receipt does not register and mint this creator's approved Canopy project");
  }
  return { receipt, block, mintBlock, tokenId, registered, projectHash: linked.args.projectHash };
}

export function createFirstProjectVerifier({ provider, collectionAddress, minterAddress, listingsAddress, fetchImpl = fetch }) {
  if (!collectionAddress && !minterAddress && !listingsAddress) return null;
  if (![collectionAddress, minterAddress, listingsAddress].every(validAddress)) {
    throw new Error('First Project requires valid nonzero Base collection, creator minter and listings addresses');
  }
  const collection = new Contract(collectionAddress, COLLECTION_ABI, provider);
  const minter = new Contract(minterAddress, MINTER_ABI, provider);
  const listings = new Contract(listingsAddress, LISTINGS_ABI, provider);
  async function verifyFirstProject({ wallet, projectKey, mintTxHash, listingId, campaign, joinedAt }) {
    validateFirstProjectCampaign(campaign);
    if (!transactionHash.test(mintTxHash || '') || !/^(0|[1-9]\d{0,77})$/.test(String(listingId)) ||
        BigInt(listingId) >= 2n ** 256n) throw new Error('Mint receipt and a valid listing ID are required');
    if ((await provider.getNetwork()).chainId !== 8453n) throw new Error('First Project evidence must be on Base');
    const { sha, index } = await publicCanopyCreators(fetchImpl);
    const head = { sha };
    const { entry, projectId } = signedPublicProject(index, wallet, projectKey);
    const projectHash = id(projectId);
    const { receipt, block, tokenId, registered } = await verifyCreatorMintReceipt({ provider, collectionAddress,
      minterAddress, wallet, projectHash, mintTxHash, joinedAt, startsAt: campaign.startsAt, endsAt: campaign.endsAt });
    const overrides = { blockTag: block };
    const [creator, collectionMinter, collectionCreator, maxSupply, boundProject, approved, authorized, listing, allowed, paused, metadataURI] = await Promise.all([
      minter.productCreator(tokenId, overrides), minter.collection(),
      collection.creatorOf(tokenId, overrides), collection.maxSupply(tokenId, overrides),
      minter.productProject(tokenId, overrides),
      minter.isCreatorProjectApproved(wallet, projectHash, overrides), minter.hasRole(id('CREATOR_ROLE'), wallet, overrides),
      listings.getListing(listingId, overrides), listings.allowedCollection(collectionAddress, overrides),
      listings.paused(overrides), collection.uri(tokenId, overrides),
    ]);
    if (!equal(collectionMinter, collectionAddress) || !equal(collectionCreator, minterAddress) ||
        !equal(creator, wallet) || maxSupply !== registered.args.maxSupply ||
        boundProject !== projectHash || !approved || !authorized) {
      throw new Error('Creator or project approval is missing or revoked');
    }
    if (!allowed || paused || !listing.active || listing.quantity < 1n || listing.unitPrice < 1n ||
        !equal(listing.seller, wallet) || !equal(listing.creator, wallet) ||
        !equal(listing.collection, collectionAddress) || listing.tokenId !== tokenId ||
        !equal(await listings.creatorSource(collectionAddress, overrides), minterAddress) ||
        !await listings.allowedPayToken(listing.payToken, overrides)) throw new Error("A currently active, approved sale listing for this creator's minted series is required");
    const latestHead = await publicJson(`https://api.github.com/repos/${REPOSITORY}/commits/main`, fetchImpl);
    if (latestHead.sha !== head.sha) throw new Error('Public Canopy source changed during verification; retry with its current publication');
    return {
      version: FIRST_PROJECT_VERSION, wallet: wallet.toLowerCase(), projectKey, projectId, projectHash,
      sourceRevision: head.sha, profileCid: entry.cid, profileRevision: entry.record.revision,
      mintTxHash: mintTxHash.toLowerCase(), mintBlockNumber: receipt.blockNumber, mintBlockHash: receipt.blockHash,
      collection: collectionAddress.toLowerCase(), minter: minterAddress.toLowerCase(),
      tokenId: tokenId.toString(), listings: listingsAddress.toLowerCase(),
      listingId: String(listingId), metadataURI, checkedBlock: block,
    };
  }
  verifyFirstProject.ready = async () => {
    if ((await provider.getNetwork()).chainId !== 8453n ||
        await provider.getCode(collectionAddress) === '0x' || await provider.getCode(minterAddress) === '0x' ||
        await provider.getCode(listingsAddress) === '0x' ||
        !await collection.supportsInterface('0xd9b67a26') ||
        !equal(await minter.collection(), collectionAddress) ||
        !await collection.hasRole('0x' + '0'.repeat(64), minterAddress) ||
        !await listings.allowedCollection(collectionAddress) || !await listings.useProductCreator(collectionAddress) ||
        !equal(await listings.creatorSource(collectionAddress), minterAddress) ||
        !await listings.feesConfigured() || await listings.paused()) {
      throw new Error('First Project requires the sidecar role on the Base v0.2 collection and configured, unpaused seller listings');
    }
  };
  verifyFirstProject.deployment = { chainId: 8453, collectionAddress: collectionAddress.toLowerCase(),
    minterAddress: minterAddress.toLowerCase(), listingsAddress: listingsAddress.toLowerCase() };
  return verifyFirstProject;
}
