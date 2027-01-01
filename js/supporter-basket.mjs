// A basket of Base editions from the Agency escrow, creator listings and the DVert pool.
//
// Each sale takes one exact USDC approval per contract plus one purchase per
// token. Wallets that can batch (EIP-5792, MetaMask on Base) confirm all of it once, all or nothing;
// other wallets are walked through it one confirmation at a time. Prices and stock are always read live.
import { CREATOR_OFFERS, SUPPORTER_TOKENS, canopyEntity } from './supporter-tokens.mjs?v=20270101-qart';
import { BASE_CHAIN_HEX, BASE_CHAIN_ID, ensureBaseNetwork, getBaseReadProvider } from './base-chain.mjs';
import { announcePaymentCelebration } from './payment-celebration.mjs';
import { POOLED_SALE } from './ad-sale.mjs';
import { POOLED_SALE_ABI } from './ad-sale-mint.mjs';

const STORE_KEY = 'dbusk:supporter-basket:v1';
const MULTICALL3 = '0xcA11bde05977b3631167028862bE2a173976CA11';
const MULTICALL_ABI = ['function aggregate3((address target,bool allowFailure,bytes callData)[] calls) view returns((bool success,bytes returnData)[])'];
const ESCROW_ABI = [
  'function nextListingId() view returns(uint256)',
  'function paused() view returns(bool)',
  'function getListing(uint256) view returns(tuple(address nftContract,uint256 tokenId,uint256 priceETH,address priceToken,uint256 priceAmount,uint256 available,bool active,string note))',
  'function purchaseWithToken(uint256 listingId,uint256 amount)',
  'event Purchased(uint256 indexed listingId,address indexed buyer,uint256 amount,address indexed paymentToken,uint256 totalPaid)',
];
const TOKEN_ABI = [
  'function balanceOf(address,uint256) view returns(uint256)',
  'function uri(uint256) view returns(string)',
];
const CREATOR_ABI = [
  'function sellerListingIds(address) view returns(uint256[])',
  'function getListing(uint256) view returns(tuple(address seller,address creator,address collection,uint256 tokenId,address payToken,uint256 unitPrice,uint256 quantity,uint16 feeBps,uint16 royaltyBps,bool active))',
  'function allowedCollection(address) view returns(bool)',
  'function allowedPayToken(address) view returns(bool)',
  'function useProductCreator(address) view returns(bool)',
  'function feesConfigured() view returns(bool)',
  'function creatorSaleFeeBps() view returns(uint16)',
  'function feeRecipient() view returns(address)',
  'function creatorSource(address) view returns(address)',
  'function custodied(address,uint256) view returns(uint256)',
  'function quote(uint256,uint256) view returns(uint256 total,uint256 sellerProceeds,address royaltyReceiver,uint256 royaltyAmount,uint256 platformFee)',
  'function paused() view returns(bool)',
  'function purchaseWithToken(uint256,uint256,uint256)',
  'event Purchased(uint256 indexed listingId,address indexed buyer,address indexed seller,uint256 amount,address paymentToken,uint256 totalPaid)',
];
const MINTER = '0x3E62Ef3E204799fFD658B37b32Ff8A359c0AF4aD';
const MINTER_ABI = [
  'function collection() view returns(address)',
  'function productCreator(uint256) view returns(address)',
  'function productProject(uint256) view returns(bytes32)',
  'function hasRole(bytes32,address) view returns(bool)',
  'function isCreatorProjectApproved(address,bytes32) view returns(bool)',
];
const POOL_ABI = [...POOLED_SALE_ABI, 'function paused() view returns(bool)',
  'event Purchased(uint256 indexed listingId,address indexed buyer,uint256 amount,uint256 totalPaid)'];
const FEATURED = new Map([
  ...Object.entries(CREATOR_OFFERS).map(([id, offer]) => [Number(id), { ...offer,
    address: '0x77a4D39E1926dB9870De6172aB8079c2CfA68946', abi: CREATOR_ABI, read: 'getListing', buy: 'purchaseWithToken' }]),
  [250, { address: POOLED_SALE.sale, abi: POOL_ABI, listingId: 0, read: 'getSale', buy: 'buy',
    collection: '0x64D5aDc50E5513975EfF7e9ba366B7eE58586fa3', split: '0x56dc806791bD8b2970b6942115fBEdC444e81FC2' }],
]);
const USDC_ABI = [
  'function balanceOf(address) view returns(uint256)',
  'function allowance(address,address) view returns(uint256)',
  'function approve(address,uint256) returns(bool)',
];
const MAX_CALLS = 10;
const SETTLE_TIMEOUT_MS = 3 * 60_000;
// A payment with no purchase on Base after this long never happened.
const GIVE_UP_MS = 10 * 60_000;
// About an hour of Base blocks, inside every public node's log range.
const SETTLE_BLOCKS = 1800;
const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();
const market = (line, terms) => FEATURED.get(line.id) || { address: terms.escrowAddress, abi: ESCROW_ABI, buy: 'purchaseWithToken' };
const cost = line => line.unitPrice * BigInt(line.quantity);

function paymentBatches(order, terms) {
  const batches = [];
  for (const line of order) {
    const { address } = market(line, terms);
    let batch = batches.at(-1);
    // Each new spender takes one of MetaMask's ten calls for its own approval.
    if (!batch || batch.lines.length + batch.totals.size + (batch.totals.has(address) ? 1 : 2) > MAX_CALLS) {
      batch = { lines: [], totals: new Map() };
      batches.push(batch);
    }
    batch.lines.push(line);
    batch.totals.set(address, (batch.totals.get(address) || 0n) + cost(line));
  }
  return batches;
}

function purchaseMatch(log, line, from, terms, abi) {
  if (!same(log.address, market(line, terms).address)) return false;
  const event = abi.parseLog(log);
  if (event?.name !== 'Purchased') return false;
  const { listingId, buyer, seller, amount, paymentToken, totalPaid } = event.args;
  return Number(listingId) === line.listingId && same(buyer, from) && amount === BigInt(line.quantity) &&
    (!CREATOR_OFFERS[line.id] || same(seller, CREATOR_OFFERS[line.id].wallet)) && (!paymentToken || same(paymentToken, terms.paymentToken)) &&
    totalPaid === BigInt(line.unitPrice) * amount;
}

export function dollars(units) {
  const cents = (BigInt(units) + 5000n) / 10000n;
  return `$${cents / 100n}${cents % 100n ? `.${String(cents % 100n).padStart(2, '0')}` : ''}`;
}

// Canopy's primary-sale checks, read once for the shared creator market in the same Multicall3 snapshot.
function creatorMarketCheck(read, terms, minter, zeroAddress) {
  const paused = read('paused');
  const enabled = [read('allowedCollection', [terms.contract]), read('allowedPayToken', [terms.paymentToken]),
    read('useProductCreator', [terms.contract]), read('feesConfigured')];
  const source = read('creatorSource', [terms.contract]);
  const collection = read('collection', [], MINTER, minter);
  const fee = read('creatorSaleFeeBps');
  const recipient = read('feeRecipient');
  return results => {
    const to = recipient(results);
    return paused(results) === false && enabled.every(check => check(results)) && same(source(results), MINTER) &&
      same(collection(results), terms.contract) && fee(results) === 1000n && to && !same(to, zeroAddress);
  };
}

/** Live price, stock and listing number per token id. Tokens with nothing on sale are left out. */
export async function readSupporterShelf({ ethers, provider, terms, tokens = SUPPORTER_TOKENS }) {
  const escrow = new ethers.Interface(ESCROW_ABI);
  const nft = new ethers.Interface(TOKEN_ABI);
  const minter = new ethers.Interface(MINTER_ABI);
  const agency = tokens.filter(entry => !FEATURED.has(entry.id));
  const count = Number(await new ethers.Contract(terms.escrowAddress, ESCROW_ABI, provider).nextListingId());
  const calls = [
    ...Array.from({ length: count }, (_, id) => ({ target: terms.escrowAddress, allowFailure: true, callData: escrow.encodeFunctionData('getListing', [id]) })),
    ...agency.map(entry => ({ target: terms.contract, allowFailure: true, callData: nft.encodeFunctionData('balanceOf', [terms.escrowAddress, entry.id]) })),
    { target: terms.escrowAddress, allowFailure: true, callData: escrow.encodeFunctionData('paused') },
  ];
  const pausedIndex = calls.length - 1;
  let marketReady;
  const featured = await Promise.all(tokens.filter(entry => FEATURED.has(entry.id)).map(async ({ id, metadataUri }) => {
    const sale = FEATURED.get(id);
    const abi = new ethers.Interface(sale.abi);
    let ids = [sale.listingId];
    // A mint can precede its listing. Discover the maker's offers, never guess the next ID.
    if (sale.listingId == null) {
      try {
        const rows = await new ethers.Contract(sale.address, sale.abi, provider).sellerListingIds(sale.wallet);
        ids = rows.slice(-24).map(Number).filter(Number.isSafeInteger);
      } catch (error) {
        console.warn(`Cannot read primary offers for #${id}`, error);
        return () => {};
      }
    }
    const collection = sale.collection || terms.contract;
    const read = (method, args = [], target = sale.address, source = abi) => {
      const index = calls.length;
      calls.push({ target, allowFailure: true, callData: source.encodeFunctionData(method, args) });
      return results => results[index]?.success ? source.decodeFunctionResult(method, results[index].returnData)[0] : null;
    };
    const listings = ids.map(listingId => ({ listingId, listing: read(sale.read, [listingId]),
      quote: sale.split ? null : read('quote', [listingId, 1]) }));
    const stock = read('balanceOf', [sale.address, id], collection, nft);
    const uri = read('uri', [id], collection, nft);
    let verified;
    if (sale.split) {
      const paused = read('paused');
      verified = (results, row) => paused(results) === false && row.open && same(row.proceeds, sale.split);
    } else {
      marketReady ??= creatorMarketCheck(read, terms, minter, ethers.ZeroAddress);
      const project = ethers.id(canopyEntity(sale));
      const issuer = read('productCreator', [id], MINTER, minter);
      const key = read('productProject', [id], MINTER, minter);
      const role = read('hasRole', [ethers.id('CREATOR_ROLE'), sale.wallet], MINTER, minter);
      const approved = read('isCreatorProjectApproved', [sale.wallet, project], MINTER, minter);
      const reserved = read('custodied', [collection, id]);
      verified = (results, row, held) => {
        const custody = reserved(results);
        return marketReady(results) && row.active && same(row.seller, sale.wallet) && same(row.creator, sale.wallet) &&
          same(issuer(results), sale.wallet) && key(results) === project && role(results) && approved(results) &&
          custody >= row.quantity && held >= custody;
      };
    }
    return (results, shelf) => listings.forEach(({ listingId, listing, quote }) => {
      const row = listing(results);
      const held = stock(results);
      if (!row || !same(row.collection, collection) || row.tokenId !== BigInt(id) || uri(results) !== metadataUri || !same(row.payToken, terms.paymentToken) ||
          row.unitPrice <= 0n || (quote && quote(results) !== row.unitPrice) || !verified(results, row, held)) return;
      const available = row.remaining ?? row.quantity;
      if (available > 0n && held >= available && (!shelf.has(id) || row.unitPrice < shelf.get(id).unitPrice)) {
        shelf.set(id, { listingId, unitPrice: row.unitPrice, price: dollars(row.unitPrice), available: Number(available) });
      }
    });
  }));
  const results = await new ethers.Contract(MULTICALL3, MULTICALL_ABI, provider).aggregate3(calls);
  const stock = new Map(agency.map((entry, i) => {
    const row = results[count + i];
    return [entry.id, row?.success ? nft.decodeFunctionResult('balanceOf', row.returnData)[0] : 0n];
  }));
  const shelf = new Map();
  for (const add of featured) add(results, shelf);
  if (!results[pausedIndex]?.success || BigInt(results[pausedIndex].returnData) !== 0n) return shelf;
  for (let id = 0; id < count; id++) {
    if (!results[id]?.success) continue;
    const listing = escrow.decodeFunctionResult('getListing', results[id].returnData)[0];
    const tokenId = Number(listing.tokenId);
    const held = stock.get(tokenId);
    if (held === undefined || !listing.active || listing.priceETH !== 0n || listing.priceAmount <= 0n ||
      !same(listing.nftContract, terms.contract) || !same(listing.priceToken, terms.paymentToken)) continue;
    const available = Number(listing.available < held ? listing.available : held);
    const known = shelf.get(tokenId);
    if (available > 0 && (!known || listing.priceAmount < known.unitPrice)) {
      shelf.set(tokenId, { listingId: id, unitPrice: listing.priceAmount, price: dollars(listing.priceAmount), available });
    }
  }
  return shelf;
}

const failure = (message, extra = {}) => Object.assign(new Error(message), extra);
const declined = error => Number(error?.code) === 4001 || error?.code === 'ACTION_REJECTED';

export function createSupporterBasket({ tokens = SUPPORTER_TOKENS, storage = globalThis.localStorage,
  terms = () => globalThis.window?.DecentConfig?.supporterDnft, ethers = () => globalThis.window?.ethers,
  provider = () => getBaseReadProvider(), wallet = () => globalThis.window?._wallet, celebrate = announcePaymentCelebration,
  ensureBase = ensureBaseNetwork, sleep = ms => new Promise(resolve => setTimeout(resolve, ms)), now = () => Date.now() } = {}) {
  const names = new Map(tokens.map(entry => [entry.id, entry.name]));
  const listeners = new Set();
  const lines = new Map();
  let shelf = new Map();
  let loaded = false;
  let loading = null;
  let phase = 'idle'; // idle · busy · done · unsure
  let message = '';
  let receipt = null;
  let pending = null;

  try {
    const saved = JSON.parse(storage?.getItem(STORE_KEY) || '{}');
    for (const [id, quantity] of Object.entries(saved.lines || {})) {
      if (names.has(Number(id)) && Number.isSafeInteger(quantity) && quantity > 0) lines.set(Number(id), quantity);
    }
    if (saved.pending?.from && saved.pending?.lines) { pending = saved.pending; phase = 'unsure'; }
  } catch { /* A broken or blocked store starts an empty basket. */ }

  function save() {
    try { storage?.setItem(STORE_KEY, JSON.stringify({ lines: Object.fromEntries(lines), ...(pending ? { pending } : {}) })); } catch { /* Private mode. */ }
  }
  function snapshot() {
    const picked = [...lines].map(([id, quantity]) => ({ id, name: names.get(id), quantity, ...(shelf.get(id) || {}) }));
    const total = picked.reduce((sum, line) => sum + (line.unitPrice || 0n) * BigInt(line.quantity), 0n);
    return { loaded, phase, message, receipt, shelf, lines: picked, count: picked.reduce((sum, line) => sum + line.quantity, 0),
      total, totalLabel: dollars(total) };
  }
  function changed() {
    save();
    const state = snapshot();
    for (const listener of listeners) listener(state);
  }
  function say(text, next = phase) { message = text; phase = next; changed(); }

  /** Drop what sold out or was delisted and cap quantities at what is left. */
  function fitToShelf() {
    for (const [id, quantity] of lines) {
      const item = shelf.get(id);
      if (!item) lines.delete(id);
      else if (quantity > item.available) lines.set(id, item.available);
    }
  }
  function load() {
    loading ||= readSupporterShelf({ ethers: ethers(), provider: provider(), terms: terms(), tokens }).then(next => {
      shelf = next;
      loaded = true;
      if (phase === 'idle') { fitToShelf(); message = ''; }
      changed();
    }).catch(error => {
      console.warn('[supporter-basket] Base read failed:', error.message);
      if (phase === 'idle') say('Base is slow to answer. Prices will be back in a moment.');
      throw error;
    }).finally(() => { loading = null; });
    return loading;
  }

  function setQuantity(id, quantity) {
    if (phase === 'busy' || phase === 'unsure' || !names.has(id)) return;
    const item = shelf.get(id);
    if (loaded && !item) return;
    const next = Math.max(0, Math.min(Math.trunc(quantity), item?.available ?? 1));
    if (next) lines.set(id, next); else lines.delete(id);
    receipt = null;
    say('', 'idle');
  }

  // ── Paying ────────────────────────────────────────────────────────────────
  async function guard(raw, from) {
    const [accounts, chain, block] = await Promise.all(['eth_accounts', 'eth_chainId', 'eth_blockNumber'].map(method => raw.request({ method })));
    if (!same(accounts?.[0], from) || wallet()?.address && !same(wallet().address, from)) throw failure('Your wallet account changed. Press Pay again.');
    if (BigInt(chain) !== BigInt(BASE_CHAIN_ID)) throw failure('Your wallet left Base. Press Pay again.');
    return Number(block);
  }
  async function canBatch(raw, from) {
    try {
      const found = await raw.request({ method: 'wallet_getCapabilities', params: [from, [BASE_CHAIN_HEX]] });
      return ['supported', 'ready'].includes(found?.[BASE_CHAIN_HEX]?.atomic?.status);
    } catch { return false; }
  }
  async function poll(check) {
    const until = now() + SETTLE_TIMEOUT_MS;
    while (now() < until) {
      const result = await check().catch(() => null);
      if (result) return result;
      await sleep(1500);
    }
    throw failure('This is taking longer than usual.', { unsure: true });
  }
  // Resolves to the transaction hash once the whole batch is on Base; throws when nothing was bought.
  const settledCalls = (raw, id) => poll(async () => {
    const found = await raw.request({ method: 'wallet_getCallsStatus', params: [id] });
    const status = found?.status === 'CONFIRMED' ? 200 : Number(found?.status);
    if (status === 200) return { hash: found.receipts?.at(-1)?.transactionHash || '' };
    return status >= 400 ? { failed: true } : null;
  });
  const settledTransaction = (raw, hash) => poll(async () => {
    const found = await raw.request({ method: 'eth_getTransactionReceipt', params: [hash] });
    return found ? { hash, logs: found.logs || [], failed: BigInt(found.status) !== 1n } : null;
  });
  function bought(batch, hash) {
    for (const line of batch) lines.delete(line.id);
    pending = null;
    receipt = { hash, url: hash ? `https://basescan.org/tx/${hash}` : '',
      names: [...(receipt?.names || []), ...batch.map(line => (line.quantity > 1 ? `${line.name} ×${line.quantity}` : line.name))],
      units: (receipt?.units || 0n) + batch.reduce((sum, line) => sum + line.unitPrice * BigInt(line.quantity), 0n) };
    changed();
  }
  const remember = (entry, batch, from) => {
    pending = { ...entry, from, at: now(), lines: batch.map(({ id, listingId, quantity, unitPrice }) => ({ id, listingId, quantity, unitPrice: String(unitPrice) })) };
    save();
  };

  async function pay(order, { raw, from }) {
    const config = terms();
    const { paymentToken } = config;
    const lib = ethers();
    const usdc = new lib.Interface(USDC_ABI);
    const approve = ([spender, units]) => ({ to: paymentToken, value: '0x0', data: usdc.encodeFunctionData('approve', [spender, units]) });
    const purchase = line => {
      const { address, abi, buy } = market(line, config);
      const args = [line.listingId, line.quantity];
      if (FEATURED.has(line.id)) args.push(cost(line));
      return { to: address, value: '0x0', data: new lib.Interface(abi).encodeFunctionData(buy, args) };
    };

    let rest = order;
    if (await canBatch(raw, from)) {
      const batches = paymentBatches(order, config);
      for (const [index, { lines: batch, totals }] of batches.entries()) {
        const block = await guard(raw, from);
        say(`🦊 Confirm in your wallet${batches.length > 1 ? ` · ${index + 1} of ${batches.length}` : ''}`);
        let sent;
        try {
          sent = await raw.request({ method: 'wallet_sendCalls', params: [{ version: '2.0.0', from, chainId: BASE_CHAIN_HEX,
            atomicRequired: true, calls: [...Array.from(totals, approve), ...batch.map(purchase)] }] });
        } catch (error) {
          if (declined(error)) throw error;
          // The wallet will not batch for this account (for example, it kept its plain account): go one by one.
          console.info('[supporter-basket] batching declined:', error.message);
          break;
        }
        const id = typeof sent === 'string' ? sent : sent?.id;
        remember({ kind: 'calls', id, block }, batch, from);
        say('⏳ Landing on Base…');
        const result = await settledCalls(raw, id);
        if (result.failed) { pending = null; throw failure('Base turned the purchase down. Nothing was charged for it.'); }
        bought(batch, result.hash);
        rest = rest.slice(batch.length);
      }
    }
    if (!rest.length) return;

    let block = 0;
    const send = async (call, text) => {
      block = await guard(raw, from);
      say(text);
      return raw.request({ method: 'eth_sendTransaction', params: [{ from, ...call }] });
    };
    const read = data => raw.request({ method: 'eth_call', params: [{ to: paymentToken, data }, 'latest'] });
    const approved = new Set();
    const steps = rest.length;
    for (const [index, line] of rest.entries()) {
      const { address, abi } = market(line, config);
      if (!approved.has(address)) {
        const total = rest.reduce((sum, item) => market(item, config).address === address ? sum + cost(item) : sum, 0n);
        if (BigInt(await read(usdc.encodeFunctionData('allowance', [from, address]))) < total) {
          const hash = await send(approve([address, total]), `🦊 Allow exactly ${dollars(total)} USDC, then confirm each token`);
          say('⏳ Setting the allowance…');
          if ((await settledTransaction(raw, hash)).failed) throw failure('The USDC allowance did not go through.');
        }
        approved.add(address);
      }
      const hash = await send(purchase(line), `🦊 Confirm ${line.name}${steps > 1 ? ` · ${index + 1} of ${steps}` : ''}`);
      remember({ kind: 'tx', id: hash, block }, [line], from);
      say(`⏳ ${line.name} is landing on Base…`);
      const result = await settledTransaction(raw, hash);
      if (result.failed) { pending = null; throw failure(`Base turned ${line.name} down. It was not charged.`); }
      const sale = new lib.Interface(abi);
      const matched = result.logs.some(log => purchaseMatch(log, line, from, config, sale));
      if (!matched) throw failure('The transaction landed without the expected purchase record.', { unsure: true });
      bought([line], hash);
    }
  }

  function finish() {
    const { names: got, units, hash } = receipt;
    if (hash) celebrate({ chainId: BASE_CHAIN_ID, txHash: hash, amountText: dollars(units).slice(1), assetText: 'USDC',
      summary: got.length > 1 ? `${got.length} editions are yours` : `${got[0]} is yours`, txLabel: 'Editions delivered' });
    say('', 'done');
    void load().catch(() => {});
  }

  async function checkout() {
    if (phase === 'busy') return;
    if (phase === 'unsure') return recheck();
    if (!lines.size) return;
    receipt = null;
    say('Connecting your wallet…', 'busy');
    try {
      if (!wallet()?.address) await wallet()?.connect?.();
      const { address: from, rawProvider: raw, provider: browser } = wallet() || {};
      if (!from || !raw) throw failure('Connect a wallet to pay. Nothing was charged.');
      await ensureBase(browser);
      say('Checking prices on Base…');
      const before = new Map(snapshot().lines.map(line => [line.id, line]));
      await load();
      const order = snapshot().lines;
      const moved = order.find(line => !line.unitPrice || line.unitPrice !== before.get(line.id).unitPrice || line.quantity > line.available);
      if (moved) {
        fitToShelf();
        throw failure(`${moved.name} changed while you were looking. Check your basket, then press Pay again.`);
      }
      const total = snapshot().total;
      const lib = ethers();
      const balance = await new lib.Contract(terms().paymentToken, USDC_ABI, provider()).balanceOf(from);
      if (balance < total) throw failure(`This basket is ${dollars(total)} and your wallet holds ${dollars(balance)} USDC on Base.`);
      await pay(order, { raw, from });
      finish();
    } catch (error) {
      const some = receipt?.names?.length ? `${receipt.names.join(', ')} ${receipt.names.length > 1 ? 'are' : 'is'} yours. The rest is still in your basket. ` : '';
      if (error.unsure) return say(`${some}${error.message} Press Check again before paying twice.`, 'unsure');
      console.warn('[supporter-basket]', error.message);
      say(some + (declined(error) ? 'No worries, nothing was charged for it.' : error.shortMessage || error.message), 'idle');
    }
  }

  // What became of a payment: { hash } when it was bought, { failed } when it never will be, null while in flight.
  async function fate({ kind, id, from, block, at, lines: sent }) {
    const raw = same(wallet()?.address, from) ? wallet().rawProvider : null;
    if (kind === 'calls' && raw) {
      const found = await raw.request({ method: 'wallet_getCallsStatus', params: [id] }).catch(() => null);
      if (found?.status === 'CONFIRMED' || Number(found?.status) === 200) return { hash: found.receipts?.at(-1)?.transactionHash || '' };
      if (Number(found?.status) >= 400) return { failed: true };
    }
    // The chain has the last word, even when the wallet has forgotten: this buyer's purchases since then.
    const lib = ethers();
    const config = terms();
    const reader = provider();
    const toBlock = Math.min(await reader.getBlockNumber(), block + SETTLE_BLOCKS);
    const sales = new Map(sent.map(line => {
      const { address, abi } = market(line, config);
      return [address, new lib.Interface(abi)];
    }));
    const logs = await reader.getLogs({ address: [...sales.keys()], fromBlock: Math.max(0, block), toBlock,
      topics: [[...sales.values()].map(abi => abi.getEvent('Purchased').topicHash), null, lib.zeroPadValue(from, 32)] });
    const matches = sent.map(line => logs.filter(log => (kind !== 'tx' || same(log.transactionHash, id)) &&
      purchaseMatch(log, line, from, config, sales.get(market(line, config).address))));
    const purchase = matches[0].find(log => matches.every(group => group.some(other => other.transactionHash === log.transactionHash)));
    if (purchase) return { hash: purchase.transactionHash };
    return now() - at > GIVE_UP_MS ? { failed: true } : null;
  }

  /** After a reload or a slow network: find out what happened to the last payment before allowing another. */
  async function recheck() {
    if (!pending) return say('', 'idle');
    say('Checking your last payment…', 'busy');
    try {
      const result = await fate(pending);
      if (result?.failed) { pending = null; return say('That payment did not go through, so nothing was bought. You can pay again.', 'idle'); }
      if (!result) return say('Still on its way. Give Base a moment, then check again.', 'unsure');
      bought(pending.lines.map(line => ({ ...line, name: names.get(line.id), unitPrice: BigInt(line.unitPrice) })), result.hash);
      finish();
    } catch (error) {
      console.warn('[supporter-basket]', error.message);
      say('Base is slow to answer. Your wallet’s activity list shows what was paid; check again in a moment.', 'unsure');
    }
  }

  if (phase === 'unsure') message = 'Your last payment may still be landing. Check it before paying again.';
  return {
    load, checkout, setQuantity, snapshot,
    toggle: id => setQuantity(id, lines.has(id) ? 0 : 1),
    /** Deep links such as ?basket=72,77 start the basket with those tokens. */
    prefill(ids) { for (const id of ids) if (names.has(id) && !lines.has(id)) setQuantity(id, 1); },
    subscribe(listener) { listeners.add(listener); listener(snapshot()); return () => listeners.delete(listener); },
  };
}

export const basketFromSearch = search => (new URLSearchParams(search).get('basket') || '').split(',')
  .map(Number).filter(id => Number.isSafeInteger(id) && id > 0);

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  window.DecentSupporterBasket = createSupporterBasket();
  window.DecentSupporterBasket.prefill(basketFromSearch(window.location.search));
}
