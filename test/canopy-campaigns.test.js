const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { Interface, Wallet, id } = require('../discord-bot/node_modules/ethers');

const load = () => import(pathToFileURL(path.join(__dirname, '..', 'discord-bot', 'canopy-campaigns.js')).href);
const cid = 'bafybeidxx4rufx7xrn5lmt3npyaej6doupxajyh53ibb4fp43whdvgfm2u';
const collection = '0xe63EC9f8228720bAAC2fD528C0A6d06B3Dc5439B';
const minter = '0x3E62Ef3E204799fFD658B37b32Ff8A359c0AF4aD';
const minterAbi = new Interface([
  'function productCreator(uint256) view returns(address)',
  'function productProject(uint256) view returns(bytes32)',
  'function isCreatorProjectApproved(address,bytes32) view returns(bool)',
  'event CreatorProjectLinked(uint256 indexed tokenId,address indexed creator,bytes32 indexed projectHash)',
]);
const collectionAbi = new Interface([
  'event TransferSingle(address indexed operator,address indexed from,address indexed to,uint256 id,uint256 value)',
  'event TokenRegistered(uint256 indexed tokenId,address indexed creator,uint256 maxSupply,uint8 kind,string uri)',
]);

test('Canopy pin manifests are validated, cached and fall back to the Busking catalogue only when unavailable', async () => {
  const { createCanopyManifestSource } = await load();
  let clock = 0, fetches = 0, body = { schema: 'decentcanopy/pin-manifest/v1', schemaVersion: 1, chainId: 8453, entries: [{ cid }] };
  const source = createCanopyManifestSource({ now: () => clock, fallback: async () => ({ schemaVersion: 1, entries: [{ cid }] }),
    fetchImpl: async () => { fetches++; return new Response(JSON.stringify(body)); } });
  assert.equal((await source()).source, 'decentcanopy');
  await source();
  assert.equal(fetches, 1);
  body = { ...body, entries: [{ cid: 'not-a-cid' }] };
  clock = 600001;
  assert.equal((await source()).source, 'decentcanopy', 'a bad refresh keeps the last valid Canopy manifest');
  const fresh = createCanopyManifestSource({ fallback: async () => ({ entries: [{ cid }] }),
    fetchImpl: async () => new Response(JSON.stringify(body)) });
  const fallback = await fresh();
  assert.equal(fallback.source, 'decentbusking-fallback');
  assert.match(fallback.fallbackReason, /invalid/);
  await assert.rejects(createCanopyManifestSource({ fetchImpl: async () => new Response('', { status: 404 }) })(), /HTTP 404/);
});

function mintChain({ creator, projectHash, tokenId = 7n, mintedAt, approved = true, boundCreator = creator }) {
  const mintLog = (iface, address, name, values) => ({ address, ...iface.encodeEventLog(name, values) });
  const receipt = { status: 1, to: minter, blockNumber: 100, blockHash: id('block-100'), logs: [
    mintLog(minterAbi, minter, 'CreatorProjectLinked', [tokenId, creator, projectHash]),
    mintLog(collectionAbi, collection, 'TokenRegistered', [tokenId, minter, 10n, 0, `ipfs://${cid}`]),
    mintLog(collectionAbi, collection, 'TransferSingle', [minter, '0x0000000000000000000000000000000000000000', creator, tokenId, 1n]),
  ] };
  const results = { productCreator: [boundCreator], productProject: [projectHash], isCreatorProjectApproved: [approved] };
  return { getNetwork: async () => ({ chainId: 8453n }), getTransactionReceipt: async () => receipt,
    getBlockNumber: async () => 102, getBlock: async () => ({ hash: receipt.blockHash, timestamp: Date.parse(mintedAt) / 1000 }),
    call: async ({ data }) => {
      const fragment = minterAbi.parseTransaction({ data });
      return minterAbi.encodeFunctionResult(fragment.name, results[fragment.name]);
    } };
}

test('Supporter referrals qualify only for the referee minting their own still-approved Canopy series', async () => {
  const { createSupporterReferralVerifier } = await load();
  const { CANOPY_REFERRAL_VERSION } = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'promotions.mjs')).href);
  const referee = Wallet.createRandom().address, projectHash = id('decent-project:referee:bean');
  const campaign = { application: 'decentcanopy', qualificationVersion: CANOPY_REFERRAL_VERSION,
    startsAt: '2026-11-01T00:00:00Z', endsAt: '2026-12-01T00:00:00Z' };
  const input = { wallet: referee, mintTxHash: id('mint'), campaign, joinedAt: '2026-11-10T00:00:00Z' };
  const verifier = chain => createSupporterReferralVerifier({ provider: chain, collectionAddress: collection, minterAddress: minter });
  const qualified = await verifier(mintChain({ creator: referee, projectHash, mintedAt: '2026-11-12T00:00:00Z' }))(input);
  assert.equal(qualified.version, CANOPY_REFERRAL_VERSION);
  assert.equal(qualified.wallet, referee.toLowerCase());
  assert.equal(qualified.tokenId, '7');
  assert.equal(qualified.projectHash, projectHash);
  assert.equal(qualified.checkedBlock, 102);
  await assert.rejects(verifier(mintChain({ creator: referee, projectHash, mintedAt: '2026-11-09T00:00:00Z' }))(input), /after joining/);
  await assert.rejects(verifier(mintChain({ creator: Wallet.createRandom().address, projectHash,
    mintedAt: '2026-11-12T00:00:00Z' }))(input), /does not register and mint/);
  await assert.rejects(verifier(mintChain({ creator: referee, projectHash, approved: false,
    mintedAt: '2026-11-12T00:00:00Z' }))(input), /approval is missing or revoked/);
  await assert.rejects(verifier(mintChain({ creator: referee, projectHash, boundCreator: Wallet.createRandom().address,
    mintedAt: '2026-11-12T00:00:00Z' }))(input), /approval is missing or revoked/);
  await assert.rejects(verifier(mintChain({ creator: referee, projectHash, mintedAt: '2026-11-12T00:00:00Z' }))({
    ...input, campaign: { ...campaign, application: 'decentbusking' } }), /not a Canopy Supporter referral/);
  assert.equal(createSupporterReferralVerifier({}), null);
});
