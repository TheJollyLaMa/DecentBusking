import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createSupporterBasket, readSupporterShelf } from '../js/supporter-basket.mjs';
import { SUPPORTER_TOKENS } from '../js/supporter-tokens.mjs';

const { ethers } = createRequire(import.meta.url)('../discord-bot/node_modules/ethers');
const terms = { contract: '0xe63EC9f8228720bAAC2fD528C0A6d06B3Dc5439B', escrowAddress: '0x31b07b83e99A9bdF379bf40225b8A80d3804C89d',
  paymentToken: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913' };
const buyer = '0x00000000000000000000000000000000dece2700';
const artist = '0x405Bb3Cdf23833bb27BAD6629b7cd4f01688235f';
const creator = '0x77a4D39E1926dB9870De6172aB8079c2CfA68946';
const minter = '0x3E62Ef3E204799fFD658B37b32Ff8A359c0AF4aD';
const mints = {
  85: [artist, 'c3ca1e7b-28e0-4a72-be70-10e04a5354ec'],
  86: ['0xe4fa0660aa101c000afd65fec97aa7ec7a544533', '2a3501b7-4f19-4b34-8442-73dfd1e952ee'],
  87: ['0x476e2651bf97de8a26e4a05a9c8e00a6efa1390c', 'aebefcea-6bfd-41b1-8d8e-6c0a033f0c23'],
  88: ['0xacd59e854adf632d2322404198624f757c868c97', '56212490-7750-4e24-b4e2-183b2eff4541'],
  89: ['0xacd59e854adf632d2322404198624f757c868c97', '4e9fc44a-4d12-4149-ab78-9da01d8d7f63'],
  90: ['0x807061df657a7697c04045da7d16d941861caabc', '606f2aed-eb5b-40bb-841f-1abadca8f811'],
};
const issuerReads = new ethers.Interface([
  'function sellerListingIds(address)',
  'function collection()', 'function productCreator(uint256)', 'function productProject(uint256)',
  'function hasRole(bytes32,address)', 'function isCreatorProjectApproved(address,bytes32)',
  'function getListing(uint256)', 'function quote(uint256,uint256)', 'function custodied(address,uint256)',
  'function allowedCollection(address)', 'function allowedPayToken(address)', 'function useProductCreator(address)',
  'function feesConfigured()', 'function creatorSource(address)', 'function creatorSaleFeeBps()', 'function feeRecipient()',
]);
const pool = '0x01718253239f2C94913da8Ace63CbA0B64668791';
const ad = '0x64D5aDc50E5513975EfF7e9ba366B7eE58586fa3';
const split = '0x56dc806791bD8b2970b6942115fBEdC444e81FC2';
const featured = new ethers.Interface([
  'function purchaseWithToken(uint256,uint256,uint256)', 'function buy(uint256,uint256,uint256)',
  'event Purchased(uint256 indexed listingId,address indexed buyer,address indexed seller,uint256 quantity,address payToken,uint256 totalPaid)',
  'event Purchased(uint256 indexed saleId,address indexed buyer,uint256 quantity,uint256 total)',
]);
const coder = ethers.AbiCoder.defaultAbiCoder();
const escrow = new ethers.Interface(['function nextListingId() view returns(uint256)', 'function paused() view returns(bool)',
  'function getListing(uint256) view returns(tuple(address nftContract,uint256 tokenId,uint256 priceETH,address priceToken,uint256 priceAmount,uint256 available,bool active,string note))',
  'function purchaseWithToken(uint256 listingId,uint256 amount)',
  'event Purchased(uint256 indexed listingId,address indexed buyer,uint256 amount,address indexed paymentToken,uint256 totalPaid)']);
const erc = new ethers.Interface(['function uri(uint256) view returns(string)', 'function balanceOf(address,uint256) view returns(uint256)', 'function balanceOf(address) view returns(uint256)',
  'function allowance(address,address) view returns(uint256)', 'function approve(address,uint256) returns(bool)']);
const multicall = new ethers.Interface(['function aggregate3((address target,bool allowFailure,bytes callData)[] calls) view returns((bool success,bytes returnData)[])']);
const usd = amount => BigInt(amount) * 1_000_000n;
const listing = (tokenId, price, available = 9, extra = {}) => ({ nftContract: terms.contract, tokenId, priceETH: 0n, priceToken: terms.paymentToken,
  priceAmount: usd(price), available, active: true, note: '', ...extra });

// A pretend Base: three sale contracts behind Multicall3, a USDC balance and Purchased logs.
function fakeBase(listings, { usdc = 1000, stock = {}, paused = false, guest = null } = {}) {
  const base = { listings, logs: [], paused };
  const one = (to, data) => {
    const target = ethers.getAddress(to);
    if (target === minter) {
      const { name, args } = issuerReads.parseTransaction({ data });
      if (name === 'collection') return coder.encode(['address'], [terms.contract]);
      if (name === 'hasRole') return coder.encode(['bool'], [args[0] === ethers.id('CREATOR_ROLE')]);
      if (name === 'isCreatorProjectApproved') return coder.encode(['bool'], [guest?.approved ?? true]);
      const [wallet, project] = mints[args[0]];
      if (name === 'productCreator') return coder.encode(['address'], [guest?.issuer || wallet]);
      return coder.encode(['bytes32'], [guest?.project || ethers.id(`decent-project:${wallet.toLowerCase()}:${project}`)]);
    }
    if (target === creator || target === pool) {
      if (data.startsWith(escrow.getFunction('paused').selector)) return coder.encode(['bool'], [!guest]);
      if (target === pool) {
        return coder.encode(['address','uint256','address','uint256','uint256','address','bool'],
          [ad, 250, terms.paymentToken, usd(10), 20, guest?.split || split, true]);
      }
      const { name, args } = issuerReads.parseTransaction({ data });
      if (name === 'sellerListingIds') return coder.encode(['uint256[]'], [guest?.offers || []]);
      if (name === 'creatorSource') return coder.encode(['address'], [guest?.source || minter]);
      if (name === 'creatorSaleFeeBps') return coder.encode(['uint16'], [1000]);
      if (name === 'feeRecipient') return coder.encode(['address'], [creator]);
      if (name === 'custodied') return coder.encode(['uint256'], [guest?.custody ?? 12]);
      if (name === 'getListing' || name === 'quote') {
        const id = { 0: 85, 3: 86, 4: 87, 5: 88, 6: 89, 12: 90 }[args[0]];
        const [wallet] = mints[id];
        const price = usd(id === 87 ? 1 : 10);
        if (name === 'quote') return coder.encode(['uint256','uint256','address','uint256','uint256'],
          [guest?.quote ?? price * args[1], price * 9n / 10n, wallet, 0, price / 10n]);
        return coder.encode(['address','address','address','uint256','address','uint256','uint256','uint16','uint16','bool'],
          [guest?.seller || wallet, wallet, terms.contract, id, terms.paymentToken, price, 12, 1000, 500, guest?.active ?? true]);
      }
      return coder.encode(['bool'], [true]);
    }
    if (target === terms.escrowAddress) {
      const call = escrow.parseTransaction({ data });
      if (call.name === 'nextListingId') return coder.encode(['uint256'], [base.listings.length]);
      if (call.name === 'paused') return coder.encode(['bool'], [base.paused]);
      const l = base.listings[Number(call.args[0])];
      return escrow.encodeFunctionResult('getListing', [[l.nftContract, l.tokenId, l.priceETH, l.priceToken, l.priceAmount, l.available, l.active, l.note]]);
    }
    const call = erc.parseTransaction({ data });
    if (call.name === 'uri') {
      const id = Number(call.args[0]);
      assert.equal(target, id === 250 ? ad : terms.contract);
      return coder.encode(['string'], [id === guest?.changedCover ? 'ipfs://replacement' : SUPPORTER_TOKENS.find(entry => entry.id === id).metadataUri]);
    }
    return coder.encode(['uint256'], [[terms.contract, ad].includes(target) ? stock[Number(call.args[1])] ?? 1000 : usd(usdc)]);
  };
  base.provider = { async call({ to, data }) {
    if (!/ca11bde0/i.test(to)) return one(to, data);
    return multicall.encodeFunctionResult('aggregate3', [multicall.parseTransaction({ data }).args[0].map(c => [true, one(c.target, c.callData)])]);
  }, async resolveName(name) { return name; }, async getBlockNumber() { return 500; }, async getLogs() { return base.logs; } };
  return base;
}
const purchased = (listingId, amount, price, transactionHash = `0x${'ab'.repeat(32)}`) => ({ address: terms.escrowAddress, transactionHash,
  ...escrow.encodeEventLog('Purchased', [listingId, buyer, amount, terms.paymentToken, usd(price)]) });

function fakeWallet({ batch = true, onSend = () => ({ id: '0x1' }), status = () => ({ status: 200, receipts: [{ transactionHash: `0x${'cd'.repeat(32)}` }] }), onTx } = {}) {
  const wallet = { address: buyer, batches: [], sent: [] };
  wallet.rawProvider = { async request({ method, params }) {
    if (method === 'eth_accounts') return [buyer];
    if (method === 'eth_chainId') return '0x2105';
    if (method === 'eth_blockNumber') return '0x64';
    if (method === 'wallet_getCapabilities') return batch ? { '0x2105': { atomic: { status: 'ready' } } } : {};
    if (method === 'wallet_sendCalls') { wallet.batches.push(params[0]); return onSend(params[0]); }
    if (method === 'wallet_getCallsStatus') return status(params[0]);
    if (method === 'eth_call') return coder.encode(['uint256'], [0]);
    if (method === 'eth_sendTransaction') { wallet.sent.push(params[0]); return onTx(params[0], wallet.sent.length); }
    if (method === 'eth_getTransactionReceipt') return wallet.receipts[params[0]];
    throw new Error(`Unexpected ${method}`);
  } };
  return wallet;
}
const memory = () => { const map = new Map(); return { getItem: key => map.get(key) ?? null, setItem: (key, value) => map.set(key, value) }; };
const open = (base, wallet, extra = {}) => createSupporterBasket({ storage: memory(), terms: () => terms, ethers: () => ethers, provider: () => base.provider,
  wallet: () => wallet, ensureBase: async () => {}, celebrate: () => {}, sleep: async () => {}, ...extra });
const decode = call => (ethers.getAddress(call.to) === terms.escrowAddress ? escrow :
  ethers.getAddress(call.to) === terms.paymentToken ? erc : featured).parseTransaction({ data: call.data }).args.map(String);

test('the shelf shows only live USDC listings of our own tokens, at the cheapest price and true stock', async () => {
  const base = fakeBase([
    listing(72, 10, 9, { active: false }), listing(72, 12), listing(72, 10, 99), // relisted cheaper
    listing(73, 10, 5, { nftContract: buyer }), listing(74, 10, 5, { priceToken: buyer }), listing(75, 100, 0),
    listing(76, 10, 50), listing(12, 1),
  ], { stock: { 76: 3 } });
  const shelf = await readSupporterShelf({ ethers, provider: base.provider, terms });
  assert.deepEqual([...shelf].map(([id, item]) => [id, item.listingId, item.price, item.available]), [[72, 2, '$10', 99], [76, 6, '$10', 3]]);
  base.paused = true;
  assert.equal((await readSupporterShelf({ ethers, provider: base.provider, terms })).size, 0);
});

test('a basket is one confirmation: the exact USDC approval and every purchase, all or nothing', async () => {
  const wallet = fakeWallet();
  const basket = open(fakeBase([listing(72, 10), listing(75, 100)]), wallet);
  await basket.load();
  basket.setQuantity(72, 2);
  basket.toggle(75);
  assert.equal(basket.snapshot().totalLabel, '$120');
  await basket.checkout();
  assert.equal(wallet.batches.length, 1);
  assert.equal(wallet.batches[0].atomicRequired, true);
  assert.deepEqual(wallet.batches[0].calls.map(decode), [[terms.escrowAddress, '120000000'], ['0', '2'], ['1', '1']]);
  assert.equal(basket.snapshot().phase, 'done');
  assert.deepEqual(basket.snapshot().receipt.names, ['DJuke ×2', 'DecentBusking']);
  assert.equal(basket.snapshot().count, 0);
});

test('the spotlight excludes resellers, a different split, missing stock and lookalikes in the Agency escrow', async () => {
  const base = fakeBase([listing(85, 1), listing(86, 1), listing(87, 1), listing(250, 1)], { guest: { seller: buyer, split: buyer } });
  assert.equal((await readSupporterShelf({ ethers, provider: base.provider, terms })).size, 0);
  const low = fakeBase([], { guest: {}, stock: { 85: 11, 86: 0, 87: 1, 88: 0, 89: 11, 250: 0 } });
  assert.equal((await readSupporterShelf({ ethers, provider: low.provider, terms })).size, 0);
});

test('a changed Canopy issuer, project, approval, quote or custody hides the creator offers alone', async () => {
  for (const guest of [{ source: buyer }, { issuer: buyer }, { project: ethers.ZeroHash }, { approved: false },
    { active: false }, { quote: usd(2) }, { custody: 11 }, { custody: 1001 }]) {
    const base = fakeBase([listing(79, 10)], { guest });
    const shelf = await readSupporterShelf({ ethers, provider: base.provider, terms });
    assert.deepEqual([...shelf.keys()].sort((a, b) => a - b), [79, 250], Object.keys(guest)[0]);
  }
});

test('qArt-code has no price until a matching creator offer exists, even with other listings', async () => {
  for (const [guest, expected] of [[{offers:[6]},undefined], [{offers:[6,12]},12],
    [{offers:[12],changedCover:90},undefined], [{offers:[12],seller:buyer},undefined]]) {
    const {provider} = fakeBase([], {guest});
    assert.equal((await readSupporterShelf({ethers,provider,terms})).get(90)?.listingId,expected);
  }
});

test('a changed creator or collab metadata URI stops the order before any approval', async () => {
  for (const changedCover of [85, 250]) {
    const guest = {};
    const wallet = fakeWallet();
    const basket = open(fakeBase([], { guest }), wallet);
    await basket.load();
    basket.prefill([85, 250]);
    guest.changedCover = changedCover;
    await basket.checkout();
    assert.equal(wallet.batches.length + wallet.sent.length, 0);
    assert.deepEqual(basket.snapshot().lines.map(line => line.id), [changedCover === 85 ? 250 : 85]);
    assert.match(basket.snapshot().message, /changed/);
  }
});

test('a New Year order shares one exact creator allowance and settles only against each original seller', async () => {
  let clock = 0;
  const base = fakeBase([listing(79, 10)], { guest: {} });
  const wallet = fakeWallet({ status: () => null });
  const basket = open(base, wallet, { now: () => clock, sleep: async ms => { clock += ms; } });
  await basket.load();
  basket.prefill([86, 87, 88, 89, 79]);
  basket.setQuantity(87, 2);
  await basket.checkout();
  assert.deepEqual(wallet.batches[0].calls.map(decode), [
    [creator, '32000000'], [terms.escrowAddress, '10000000'],
    ['3', '1', '10000000'], ['4', '2', '2000000'], ['5', '1', '10000000'], ['6', '1', '10000000'], ['0', '1'],
  ]);
  const agency = purchased(0, 1, 10);
  const sold = (id, seller, amount, total) => ({ address: creator, transactionHash: agency.transactionHash,
    ...featured.encodeEventLog('Purchased(uint256,address,address,uint256,address,uint256)', [id, buyer, seller, amount, terms.paymentToken, usd(total)]) });
  base.logs = [agency, sold(3, mints[86][0], 1, 10), sold(4, mints[87][0], 2, 2), sold(5, mints[88][0], 1, 10)];
  await basket.checkout();
  assert.equal(basket.snapshot().phase, 'unsure', 'one Coi sale cannot settle both listings');
  base.logs.push(sold(6, artist, 1, 10));
  await basket.checkout();
  assert.equal(basket.snapshot().phase, 'unsure', 'a different seller cannot settle the second listing');
  base.logs[4] = sold(6, mints[89][0], 1, 10);
  await basket.checkout();
  assert.equal(basket.snapshot().phase, 'done');
  assert.deepEqual(basket.snapshot().receipt.names, ['Impact Concerts', 'Good Name Service ×2', 'growecosystems', 'GreenPill Brasil', 'DecentCanopy']);
  assert.equal(wallet.batches.length, 1);
});

test('a mixed batch caps each sale separately and counts all three approvals toward MetaMask’s limit', async () => {
  const wallet = fakeWallet();
  const basket = open(fakeBase([70,71,72,73,74,75].map(id => listing(id, 10)), { guest: {} }), wallet);
  await basket.load();
  basket.setQuantity(85, 2);
  basket.prefill([250,70,71,72,73,74,75]);
  await basket.checkout();
  const [first, second] = wallet.batches;
  assert.deepEqual(first.calls.slice(0, 5).map(decode), [
    [creator, '20000000'], [pool, '10000000'], [terms.escrowAddress, '50000000'],
    ['0','2','20000000'], ['0','1','10000000'],
  ]);
  assert.deepEqual(first.calls.slice(3, 5).map(call => call.to), [creator, pool]);
  assert.equal(first.calls.length, 10);
  assert.deepEqual(second.calls.map(decode), [[terms.escrowAddress, '10000000'], ['5','1']]);
  assert.equal(basket.snapshot().phase, 'done');
});

test('listing zero on one contract cannot settle another sale, or a different atomic transaction', async () => {
  let clock = 0;
  const base = fakeBase([listing(72, 10)], { guest: {} });
  const wallet = fakeWallet({ status: () => null });
  const basket = open(base, wallet, { now: () => clock, sleep: async ms => { clock += ms; } });
  await basket.load();
  basket.prefill([72,85,250]);
  await basket.checkout();
  const agency = purchased(0, 1, 10);
  base.logs = [agency, { address: creator, transactionHash: agency.transactionHash,
    ...featured.encodeEventLog('Purchased(uint256,address,address,uint256,address,uint256)', [0, buyer, artist, 1, terms.paymentToken, usd(10)]) }];
  await basket.checkout();
  assert.equal(basket.snapshot().phase, 'unsure');
  base.logs.push({ address: pool, transactionHash: `0x${'ef'.repeat(32)}`,
    ...featured.encodeEventLog('Purchased(uint256,address,uint256,uint256)', [0, buyer, 1, usd(10)]) });
  await basket.checkout();
  assert.equal(basket.snapshot().phase, 'unsure');
  base.logs.at(-1).transactionHash = agency.transactionHash;
  await basket.checkout();
  assert.equal(basket.snapshot().phase, 'done');
  assert.equal(wallet.batches.length, 1);
});

test('more tokens than MetaMask takes at once become two confirmations, each approving only its own share', async () => {
  const wallet = fakeWallet();
  const ids = Array.from({ length: 12 }, (_, i) => 70 + i);
  const basket = open(fakeBase(ids.map(id => listing(id, 10))), wallet);
  await basket.load();
  ids.forEach(basket.toggle);
  await basket.checkout();
  assert.deepEqual(wallet.batches.map(({ calls }) => [calls.length, decode(calls[0])[1]]), [[10, '90000000'], [4, '30000000']]);
});

test('without batching it goes one by one, and stopping halfway keeps what was not bought', async () => {
  const wallet = fakeWallet({ batch: false, onTx(call, n) {
    if (n === 3) throw Object.assign(new Error('User rejected'), { code: 4001 });
    const hash = `0x${String(n).repeat(64)}`;
    (wallet.receipts ||= {})[hash] = { status: '0x1', logs: n === 2 ? [purchased(0, 1, 10)] : [] };
    return hash;
  } });
  const basket = open(fakeBase([listing(72, 10), listing(75, 100)]), wallet);
  await basket.load();
  basket.toggle(72);
  basket.toggle(75);
  await basket.checkout();
  assert.deepEqual(wallet.sent.map(decode), [[terms.escrowAddress, '110000000'], ['0', '1'], ['1', '1']]);
  const { phase, lines, message } = basket.snapshot();
  assert.equal(phase, 'idle');
  assert.deepEqual(lines.map(line => line.id), [75]);
  assert.match(message, /DJuke is yours.*nothing was charged for it/);
});

test('a price that moved, or too little USDC, stops before the wallet is asked for anything', async () => {
  const base = fakeBase([listing(72, 10)]);
  const wallet = fakeWallet();
  const basket = open(base, wallet);
  await basket.load();
  basket.toggle(72);
  base.listings = [listing(72, 15)];
  await basket.checkout();
  assert.match(basket.snapshot().message, /DJuke changed/);
  assert.equal(basket.snapshot().totalLabel, '$15');
  const poor = open(fakeBase([listing(72, 10)], { usdc: 4 }), wallet);
  await poor.load();
  poor.toggle(72);
  await poor.checkout();
  assert.match(poor.snapshot().message, /\$10 and your wallet holds \$4 USDC/);
  assert.equal(wallet.batches.length + wallet.sent.length, 0);
});

test('an uncertain payment survives a reload and is settled from Base before another can be made', async () => {
  let clock = 0;
  const base = fakeBase([listing(72, 10)]);
  const wallet = fakeWallet({ status: () => { throw new Error('unknown bundle id'); } });
  const storage = memory();
  const first = open(base, wallet, { storage, now: () => clock, sleep: async ms => { clock += ms; } });
  await first.load();
  first.toggle(72);
  await first.checkout();
  assert.equal(first.snapshot().phase, 'unsure');

  const reloaded = open(base, wallet, { storage, now: () => clock });
  assert.equal(reloaded.snapshot().phase, 'unsure');
  await reloaded.checkout();
  assert.equal(reloaded.snapshot().phase, 'unsure', 'still in flight');
  assert.equal(wallet.batches.length, 1, 'never paid twice');
  base.logs = [purchased(0, 1, 10)];
  await reloaded.checkout();
  assert.equal(reloaded.snapshot().phase, 'done');
  assert.deepEqual(reloaded.snapshot().receipt.names, ['DJuke']);
  assert.equal(wallet.batches.length, 1);
});

test('a payment that never reached Base lets the buyer try again', async () => {
  let clock = 0;
  const storage = memory();
  const wallet = fakeWallet({ status: () => null });
  const basket = open(fakeBase([listing(72, 10)]), wallet, { storage, now: () => clock, sleep: async ms => { clock += ms; } });
  await basket.load();
  basket.toggle(72);
  await basket.checkout();
  clock += 11 * 60_000;
  await basket.checkout();
  assert.equal(basket.snapshot().phase, 'idle');
  assert.match(basket.snapshot().message, /nothing was bought/);
  assert.equal(basket.snapshot().count, 1);
});
