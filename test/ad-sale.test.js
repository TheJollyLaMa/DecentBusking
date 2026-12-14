const test = require('node:test');
const assert = require('node:assert/strict');

const A = '0x807061DF657A7697c04045dA7d16D941861cAABc', B = `0x${'1'.repeat(40)}`, C = `0x${'2'.repeat(40)}`;
const figures = (extra = {}) => ({ supply: 8888, pool: 4444, priceUsdc: '10',
  shares: [{ name: 'Jolly', wallet: A, bps: 5000 }, { name: 'Vac', wallet: B, bps: 5000 }], ...extra });

test('each ad sets its own editions, pool, price and shares, and unfair or unset figures are refused', async () => {
  const { normalizeAdSale, adSalePlan, describeAdSale, mintedMatchesSale, usdcUnits, evenShares, POOLED_SALE } = await import('../js/ad-sale.mjs');
  const sale = normalizeAdSale(figures());
  assert.deepEqual(adSalePlan(sale).kept.map(row => row.amount), [2222, 2222]);
  assert.equal(adSalePlan(sale).priceUnits, 10_000_000n);
  assert.match(describeAdSale(sale), /^8,888 editions: 4,444 for sale together at 10 USDC each; Jolly keeps 2,222 and 50% of sales and royalties/);
  const uneven = normalizeAdSale(figures({ supply: 101, pool: 50, priceUsdc: '2.50',
    shares: [{ name: 'Jolly', wallet: A, bps: 6000 }, { name: 'Vac', wallet: B, bps: 3000 }, { name: 'Wren', wallet: C, bps: 1000 }] }));
  assert.deepEqual(adSalePlan(uneven).kept.map(row => row.amount), [31, 15, 5], 'the indivisible edition goes to the largest share');
  assert.equal(usdcUnits('2.50'), 2_500_000n);
  assert.deepEqual(evenShares(3), [3334, 3333, 3333]);
  for (const [change, error] of [[{ priceUsdc: '0' }, /price above zero/], [{ priceUsdc: '' }, /price in USDC/], [{ pool: 8888 }, /leave at least one/],
    [{ supply: 1 }, /Total editions/], [{ shares: [{ name: 'Jolly', wallet: A, bps: 6000 }, { name: 'Vac', wallet: B, bps: 3000 }] }, /add up to 100%/],
    [{ shares: [{ name: 'Jolly', wallet: A, bps: 5000 }, { name: 'Again', wallet: A.toLowerCase(), bps: 5000 }] }, /one share/],
    [{ shares: [{ name: 'Jolly', wallet: '', bps: 10000 }] }, /Base wallet for Jolly/],
    [{ supply: 3, pool: 2 }, /at least one/]]) assert.throws(() => normalizeAdSale(figures(change)), error);

  const minted = [{ recipient: B, amount: '2222' }, { recipient: POOLED_SALE.sale.toLowerCase(), amount: '4444' }, { recipient: A, amount: '2222' }];
  assert.equal(mintedMatchesSale(sale, minted), true);
  assert.equal(mintedMatchesSale(sale, [{ recipient: A, amount: '8888' }]), false, 'a mint that skips the pool or a collaborator is not accepted');
});

test('the owner mint takes two confirmations and a retry never registers or mints twice', async () => {
  const { mintPooledAd } = await import('../js/ad-sale-mint.mjs');
  const { normalizeAdSale, POOLED_SALE } = await import('../js/ad-sale.mjs');
  const sent = [], chain = { nextTokenId: 250n, minted: 0n, saleOpen: false, splitCode: '0x', pending: 0, failOpen: true };
  const iface = { encodeFunctionData: (name, args) => ({ name, args }),
    parseLog: log => log };
  class Contract {
    constructor(address) { this.address = address; this.interface = iface; }
    async predictSplit() { return '0xSplit'; }
    async nextTokenId() { return chain.nextTokenId; }
    async totalMinted() { return chain.minted; }
    async saleIdPlusOne() { return chain.saleOpen ? 8n : 0n; }
    async multicall(calls) {
      sent.push({ to: this.address, calls: calls.map(call => call.name) });
      if (calls[0].name === 'registerToken') {
        chain.minted = calls.slice(1).reduce((sum, call) => sum + BigInt(call.args[2]), 0n);
        return { wait: async () => ({ hash: '0xmint', logs: [{ name: 'TokenRegistered', args: { tokenId: 250n } }] }) };
      }
      if (chain.failOpen) { chain.failOpen = false; throw new Error('user rejected'); }
      chain.saleOpen = true; chain.splitCode = '0x1';
      return { wait: async () => ({ hash: '0xsale' }) };
    }
  }
  const store = new Map(), storage = { getItem: key => store.get(key) ?? null, setItem: (key, value) => store.set(key, value), removeItem: key => store.delete(key) };
  const signer = { provider: { getTransactionCount: async (_, tag) => tag === 'pending' ? chain.pending : 0, getCode: async () => chain.splitCode } };
  const track = { trackId: 'site:a:cid', title: 'Canopy', adSale: normalizeAdSale(figures()) };
  const uploads = [];
  const run = () => mintPooledAd({ ethers: { Contract, id: text => `id(${text})` }, signer, admin: A, nftAddress: '0xNft', track, storage,
    uploadMetadata: async extra => { uploads.push(extra); return 'ipfs://meta'; } });

  chain.pending = 1;
  await assert.rejects(run(), /still pending/);
  chain.pending = 0;
  await assert.rejects(run(), /user rejected/);
  assert.deepEqual(sent[0], { to: '0xNft', calls: ['registerToken', 'mintProduct', 'mintProduct', 'mintProduct'] });
  assert.equal(uploads[0].adSale.split, '0xSplit');
  assert.equal(uploads[0].adSale.saleContract, POOLED_SALE.sale);
  const result = await run();
  assert.deepEqual(sent.map(tx => tx.calls[0]), ['registerToken', 'createSplit', 'createSplit'], 'the retry only repeats the unopened sale');
  assert.deepEqual([result.tokenId, result.txHash, result.saleId, uploads.length], ['250', '0xmint', '7', 1]);
  assert.deepEqual((await run()).tokenId, '250', 'a later sync retry sends nothing');
  assert.equal(sent.length, 3);
  result.done();
  assert.equal(store.size, 0);
});

test('For You shows each collaborator their own share and withdraws only theirs', async () => {
  const { readCollabClaims, withdrawCollabShare, renderCollabClaimCard, usdcText } = await import('../js/ad-sale-claims.mjs');
  const { POOLED_SALE } = await import('../js/ad-sale.mjs');
  const USDC = POOLED_SALE.usdc, SPLIT = `0x${'5'.repeat(40)}`, PLAIN = `0x${'7'.repeat(40)}`, NFT = `0x${'8'.repeat(40)}`;
  const state = { ready: 15_000_000n, released: [] };
  class Contract {
    constructor(address) { this.address = address; }
    async saleCount() { return 3n; }
    async getSale(id) {
      return [{ proceeds: PLAIN, collection: NFT, tokenId: 1n, payToken: USDC, remaining: 1n, open: true, unitPrice: 1n },
        { proceeds: SPLIT, collection: NFT, tokenId: 250n, payToken: USDC, remaining: 4441n, open: true, unitPrice: 10_000_000n },
        { proceeds: SPLIT, collection: NFT, tokenId: 251n, payToken: USDC, remaining: 0n, open: false, unitPrice: 1n }][id];
    }
    async shareBps(account) { if (this.address === PLAIN) throw new Error('not a contract'); return account === A ? 5000 : 0; }
    async releasable() { return state.ready; }
    async released() { return 30_000_000n; }
    async uri() { return 'ipfs://meta'; }
    async release(token, account) { state.released.push([token, account]); state.ready = 0n; return { wait: async () => ({ status: 1, hash: '0xclaim' }) }; }
  }
  const ethers = { Contract };
  const claims = await readCollabClaims({ ethers, provider: {}, wallet: A, fetchName: async () => 'Canopy invite' });
  assert.deepEqual(claims.map(c => [c.saleId, c.name, c.bps, c.ready, c.withdrawn]), [['2', 'Canopy invite', 5000, 15_000_000n, 30_000_000n]],
    'one card per collaboration wallet; a sale paying a plain address is skipped');
  assert.deepEqual(await readCollabClaims({ ethers, provider: {}, wallet: B }), [], 'someone without a share sees nothing');
  assert.deepEqual([usdcText(15_000_000n), usdcText(2_500_000n), usdcText(0n)], ['15', '2.50', '0']);

  const node = tag => ({ tag, children: [], dataset: {}, listeners: {}, append(...items) { this.children.push(...items); },
    setAttribute() {}, addEventListener(name, run) { this.listeners[name] = run; }, dispatchEvent() {} });
  const walk = n => [n, ...(n.children || []).flatMap(walk)];
  const card = renderCollabClaimCard(claims[0], { doc: { createElement: node },
    onWithdraw: claim => withdrawCollabShare({ ethers, signer: {}, claim, wallet: A }) });
  const nodes = walk(card), button = nodes.find(n => n.tag === 'button');
  assert.equal(button.textContent, '⬇ Withdraw 15 USDC');
  assert.ok(nodes.some(n => n.textContent === '50% yours'));
  assert.match(nodes.find(n => n.tag === 'a').href, /chainId=8453&contract=0x8{40}&tokenId=251$/);
  await button.listeners.click();
  assert.deepEqual(state.released, [[USDC, A]], 'the withdrawal pays this wallet only');
  assert.ok(nodes.some(n => n.textContent === '✅ 15 USDC sent to your wallet'));
  assert.equal(button.hidden, true);
  await assert.rejects(withdrawCollabShare({ ethers, signer: {}, claim: claims[0], wallet: A }), /Nothing to withdraw/);
});
