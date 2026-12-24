import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createSupporterBasket, readSupporterShelf } from '../js/supporter-basket.mjs';

const { ethers } = createRequire(import.meta.url)('../discord-bot/node_modules/ethers');
const terms = { contract: '0xe63EC9f8228720bAAC2fD528C0A6d06B3Dc5439B', escrowAddress: '0x31b07b83e99A9bdF379bf40225b8A80d3804C89d',
  paymentToken: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913' };
const buyer = '0x00000000000000000000000000000000dece2700';
const coder = ethers.AbiCoder.defaultAbiCoder();
const escrow = new ethers.Interface(['function nextListingId() view returns(uint256)', 'function paused() view returns(bool)',
  'function getListing(uint256) view returns(tuple(address nftContract,uint256 tokenId,uint256 priceETH,address priceToken,uint256 priceAmount,uint256 available,bool active,string note))',
  'function purchaseWithToken(uint256 listingId,uint256 amount)',
  'event Purchased(uint256 indexed listingId,address indexed buyer,uint256 amount,address indexed paymentToken,uint256 totalPaid)']);
const erc = new ethers.Interface(['function balanceOf(address,uint256) view returns(uint256)', 'function balanceOf(address) view returns(uint256)',
  'function allowance(address,address) view returns(uint256)', 'function approve(address,uint256) returns(bool)']);
const multicall = new ethers.Interface(['function aggregate3((address target,bool allowFailure,bytes callData)[] calls) view returns((bool success,bytes returnData)[])']);
const usd = amount => BigInt(amount) * 1_000_000n;
const listing = (tokenId, price, available = 9, extra = {}) => ({ nftContract: terms.contract, tokenId, priceETH: 0n, priceToken: terms.paymentToken,
  priceAmount: usd(price), available, active: true, note: '', ...extra });

// A pretend Base: the Agency escrow's listings behind Multicall3, a USDC balance and Purchased logs.
function fakeBase(listings, { usdc = 1000, stock = {}, paused = false } = {}) {
  const base = { listings, logs: [], paused };
  const one = (to, data) => {
    if (ethers.getAddress(to) === terms.escrowAddress) {
      const call = escrow.parseTransaction({ data });
      if (call.name === 'nextListingId') return coder.encode(['uint256'], [base.listings.length]);
      if (call.name === 'paused') return coder.encode(['bool'], [base.paused]);
      const l = base.listings[Number(call.args[0])];
      return escrow.encodeFunctionResult('getListing', [[l.nftContract, l.tokenId, l.priceETH, l.priceToken, l.priceAmount, l.available, l.active, l.note]]);
    }
    const call = erc.parseTransaction({ data });
    return coder.encode(['uint256'], [ethers.getAddress(to) === terms.contract ? stock[Number(call.args[1])] ?? 1000 : usd(usdc)]);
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
const decode = call => (ethers.getAddress(call.to) === terms.escrowAddress ? escrow : erc).parseTransaction({ data: call.data }).args.map(String);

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
