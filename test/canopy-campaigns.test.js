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

function mintChain({ creator, projectHash, tokenId = 7n, mintedAt, approved = true, boundCreator = creator, to = minter }) {
  const mintLog = (iface, address, name, values) => ({ address, ...iface.encodeEventLog(name, values) });
  const receipt = { status: 1, to, blockNumber: 100, blockHash: id('block-100'), logs: [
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
  // A smart account (MetaMask DelegationManager) relays the mint; the minter's log still proves the creator.
  const relayed = await verifier(mintChain({ creator: referee, projectHash, mintedAt: '2026-11-12T00:00:00Z',
    to: '0xdb9b1e94b5b69df7e401ddbede43491141047db3' }))(input);
  assert.equal(relayed.tokenId, '7');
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

test('split verifier proves absence at join, signed CID ancestry and the first series (not the project approval count)', async () => {
  const { createSupporterReferralVerifier } = await load();
  const Records = require('../vendor/decent-canopy/e9fceef0/scripts/creator-records.js');
  const who = Wallet.createRandom(), wallet = who.address.toLowerCase(), projectHash = id(`decent-project:${wallet}:first`);
  const joinedAt = '2026-12-01T00:00:00Z', mintedAt = '2026-12-01T00:20:00Z', mintTxHash = id('first mint');
  const campaign = { application: 'decentcanopy', qualificationVersion: 'canopy-supporter-referral-v2',
    startsAt: joinedAt, endsAt: '2026-12-08T00:00:00Z' };
  const abi = new Interface([...minterAbi.fragments, 'function collection() view returns(address)',
    'function creatorProjectCount(address) view returns(uint64)', 'function nextTokenId() view returns(uint256)']);
  const multi = new Interface(['function aggregate3((address target,bool allowFailure,bytes callData)[]) view returns((bool success,bytes returnData)[])']);
  const chain = mintChain({ creator: wallet, projectHash, mintedAt });
  const receipt = { ...await chain.getTransactionReceipt(), hash: mintTxHash, from: wallet };
  let approved = true, earlier = false, complete = true, count = 0n, reorg = false;
  const provider = { ...chain, getBlockNumber: async () => 102,
    getTransactionReceipt: async () => receipt,
    getBlock: async n => n === 99 ? { hash: id(reorg ? 'changed' : 'join') } : chain.getBlock(n),
    call: async ({ data, blockTag, to }) => {
      if (to.toLowerCase().startsWith('0xca11')) {
        assert.equal(blockTag, 100);
        const [batch] = multi.decodeFunctionData('aggregate3', data);
        assert.deepEqual(batch.map(call => abi.decodeFunctionData('productCreator', call[2])[0]), [5n, 6n]);
        return multi.encodeFunctionResult('aggregate3', [batch.slice(0, complete ? 2 : 1).map((_, i) =>
          [true, abi.encodeFunctionResult('productCreator', [earlier && i === 1 ? wallet : '0x' + '00'.repeat(20)])])]);
      }
      const { name } = abi.parseTransaction({ data });
      if (['nextTokenId', 'creatorProjectCount', 'collection'].includes(name)) assert.equal(blockTag, 99);
      const result = { nextTokenId: 5n, creatorProjectCount: count, collection, productCreator: wallet,
        productProject: projectHash, isCreatorProjectApproved: approved };
      return abi.encodeFunctionResult(name, [result[name]]);
    } };
  let sha = 'a'.repeat(40), current = null, publications = [], unavailable = false;
  const revisions = new Map();
  const index = creator => ({ version: 1, creators: creator ? [creator] : [], publications });
  const fetchImpl = async url => {
    if (unavailable) return new Response('', { status: 503 });
    if (url.endsWith('/commits/main')) return Response.json({ sha });
    if (url.includes(`/commits?sha=${sha}&path=data/decent-creators.json`)) return Response.json([...revisions.keys()].reverse().map(sha => ({ sha })));
    const key = url.match(/\/([a-f0-9]{40})\/data\/decent-creators.json$/)?.[1];
    assert.ok(key, 'only the pinned Canopy repository is consulted');
    return Response.json(index(key === sha ? current : revisions.get(key)));
  };
  const verify = createSupporterReferralVerifier({ provider: { ...provider, getBlockNumber: async () => current ? 102 : 100 },
    collectionAddress: collection, minterAddress: minter, fetchImpl });
  count = 1n; await assert.rejects(verify.verifyNewcomer({ wallet }), /previous approved/); count = 0n;
  publications = [{ wallet, status: 'published' }];
  await assert.rejects(verify.verifyNewcomer({ wallet }), /already published/); publications = [];
  unavailable = true; await assert.rejects(verify.verifyNewcomer({ wallet }), /unavailable/);
  await assert.rejects(verify.verifyCreator({ wallet }), /unavailable/); unavailable = false;
  await assert.rejects(verify.verifyCreator({ wallet }), /not on the Canopy yet/);
  const newcomer = await verify.verifyNewcomer({ wallet });
  const evidence = () => verify({ wallet, mintTxHash, campaign, joinedAt, newcomer });
  await assert.rejects(evidence(), /published creator profile/);
  async function entry(revision, projects, previousCid, minute = revision, signer = who) {
    const updatedAt = `2026-12-01T00:${String(minute).padStart(2, '0')}:00.000Z`;
    const record = Records.validate({ format: 'decentcanopy-creator', version: 2, consent: true, wallet, name: 'Fixture creator',
      projects: projects.map(key => ({ key, name: key, status: 'active' })), revision, previousCid, updatedAt,
      journey: [], funding: [] });
    const message = Records.message(record);
    return { record, message, signature: await signer.signMessage(message), publishedAt: updatedAt,
      cid: `baf${'a'.repeat(48)}${String.fromCharCode(96 + revision)}` };
  }
  const first = await entry(1, [], null), second = await entry(2, ['first'], first.cid);
  revisions.set('b'.repeat(40), first); revisions.set('c'.repeat(40), second);
  sha = 'd'.repeat(40); current = await entry(3, ['first', 'next'], second.cid);
  await assert.rejects(verify.verifyNewcomer({ wallet }), /already published/);
  assert.deepEqual(await verify.verifyCreator({ wallet }), { sourceRevision: sha, profileCid: current.cid });
  const q = await evidence();
  assert.deepEqual([q.version, q.projectKey, q.firstProfileCid, q.firstProjectCid, q.firstProjectRevision, q.profileRevision],
    [campaign.qualificationVersion, 'first', first.cid, second.cid, 2, 3]);
  // An Ambire smart account paying gas in tokens is submitted by a bundler; the minter's msg.sender log still binds the creator.
  const bundler = Wallet.createRandom().address, linked = receipt.logs[0];
  receipt.from = bundler;
  assert.equal((await evidence()).projectKey, 'first');
  for (const [set, reset, message] of [
    [() => { receipt.logs[0] = { address: minter, ...minterAbi.encodeEventLog('CreatorProjectLinked', [7n, bundler, projectHash]) }; },
      () => { receipt.logs[0] = linked; }, /does not register and mint/],
    [() => { approved = false; }, () => { approved = true; }, /approval is missing/],
    [() => { earlier = true; }, () => { earlier = false; }, /earlier registered/],
    [() => { complete = false; }, () => { complete = true; }, /Incomplete first-mint/],
    [() => { receipt.status = 0; }, () => { receipt.status = 1; }, /confirmations/],
    [() => { receipt.hash = id('other'); }, () => { receipt.hash = mintTxHash; }, /receipt identity/],
    [() => { reorg = true; }, () => { reorg = false; }, /noncanonical pre-onboarding/],
    [() => { receipt.logs.push(receipt.logs[0]); }, () => { receipt.logs.pop(); }, /Ambiguous project registration/],
  ]) { set(); await assert.rejects(evidence(), message); reset(); }
  current = await entry(3, ['next', 'first'], second.cid); await assert.rejects(evidence(), /removed or reordered/);
  current = await entry(3, ['first'], first.cid); await assert.rejects(evidence(), /Broken first-project/);
  current = await entry(1, ['first', 'other'], null); await assert.rejects(evidence(), /Ambiguous first project/);
  current = await entry(1, ['first'], null); publications = [{ wallet, status: 'published', revision: 2, cid: second.cid }];
  await assert.rejects(evidence(), /Conflicting or unavailable/); publications = [];
  await assert.rejects(verify({ wallet, mintTxHash, campaign, joinedAt, newcomer: { ...newcomer, nextTokenId: '7' } }), /does not match Base at join/);
  current = await entry(1, ['first'], null, 0); await assert.rejects(evidence(), /after the attributed join/);
  // Canopy stamps publishedAt; a creator device clock up to 10 minutes fast still qualifies, beyond that it does not.
  current = await entry(1, ['first'], null, 3); current.publishedAt = '2026-12-01T00:01:00.000Z';
  assert.equal((await evidence()).projectKey, 'first');
  current = await entry(1, ['first'], null, 12); current.publishedAt = '2026-12-01T00:01:00.000Z';
  await assert.rejects(evidence(), /after the attributed join/);
  current = await entry(1, ['first'], null, 21); await assert.rejects(evidence(), /after first-project publication/);
  current = await entry(1, ['second'], null); await assert.rejects(evidence(), /does not register and mint/);
  current = await entry(1, ['first'], null, 1, Wallet.createRandom()); await assert.rejects(evidence(), /Signature/);
  current = await entry(1, ['first'], null); current.record.projects[0].name = 'not signed';
  await assert.rejects(evidence(), /signature or publication/);
});
