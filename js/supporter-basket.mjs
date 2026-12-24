// A basket of Supporter tokens, paid for in one go from the Agency's Base escrow.
//
// The escrow sells one listing per call, so a basket is one exact USDC approval plus one purchase per
// token. Wallets that can batch (EIP-5792, MetaMask on Base) confirm all of it once, all or nothing;
// other wallets are walked through it one confirmation at a time. Prices and stock are always read live.
import { SUPPORTER_TOKENS } from './supporter-tokens.mjs';
import { BASE_CHAIN_HEX, BASE_CHAIN_ID, ensureBaseNetwork, getBaseReadProvider } from './base-chain.mjs';
import { announcePaymentCelebration } from './payment-celebration.mjs';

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
];
const USDC_ABI = [
  'function balanceOf(address) view returns(uint256)',
  'function allowance(address,address) view returns(uint256)',
  'function approve(address,uint256) returns(bool)',
];
// MetaMask takes at most ten calls per batch, and one of them is the approval.
export const MAX_TOKENS_PER_BATCH = 9;
const SETTLE_TIMEOUT_MS = 3 * 60_000;
// A payment with no purchase on Base after this long never happened.
const GIVE_UP_MS = 10 * 60_000;
// About an hour of Base blocks, inside every public node's log range.
const SETTLE_BLOCKS = 1800;
const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();

export function dollars(units) {
  const cents = (BigInt(units) + 5000n) / 10000n;
  return `$${cents / 100n}${cents % 100n ? `.${String(cents % 100n).padStart(2, '0')}` : ''}`;
}

/** Live price, stock and listing number per token id. Tokens with nothing on sale are left out. */
export async function readSupporterShelf({ ethers, provider, terms, tokens = SUPPORTER_TOKENS }) {
  const escrow = new ethers.Interface(ESCROW_ABI);
  const nft = new ethers.Interface(TOKEN_ABI);
  const count = Number(await new ethers.Contract(terms.escrowAddress, ESCROW_ABI, provider).nextListingId());
  const calls = [
    ...Array.from({ length: count }, (_, id) => ({ target: terms.escrowAddress, allowFailure: true, callData: escrow.encodeFunctionData('getListing', [id]) })),
    ...tokens.map(entry => ({ target: terms.contract, allowFailure: true, callData: nft.encodeFunctionData('balanceOf', [terms.escrowAddress, entry.id]) })),
    { target: terms.escrowAddress, allowFailure: true, callData: escrow.encodeFunctionData('paused') },
  ];
  const results = await new ethers.Contract(MULTICALL3, MULTICALL_ABI, provider).aggregate3(calls);
  const stock = new Map(tokens.map((entry, i) => {
    const row = results[count + i];
    return [entry.id, row?.success ? nft.decodeFunctionResult('balanceOf', row.returnData)[0] : 0n];
  }));
  const shelf = new Map();
  if (results.at(-1)?.success && BigInt(results.at(-1).returnData) === 1n) return shelf;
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
    const { escrowAddress, paymentToken } = terms();
    const lib = ethers();
    const escrow = new lib.Interface(ESCROW_ABI);
    const usdc = new lib.Interface(USDC_ABI);
    const cost = batch => batch.reduce((sum, line) => sum + line.unitPrice * BigInt(line.quantity), 0n);
    const approve = units => ({ to: paymentToken, value: '0x0', data: usdc.encodeFunctionData('approve', [escrowAddress, units]) });
    const purchase = line => ({ to: escrowAddress, value: '0x0', data: escrow.encodeFunctionData('purchaseWithToken', [line.listingId, line.quantity]) });

    let rest = order;
    if (await canBatch(raw, from)) {
      const rounds = Math.ceil(order.length / MAX_TOKENS_PER_BATCH);
      for (let round = 1; rest.length; round++) {
        const batch = rest.slice(0, MAX_TOKENS_PER_BATCH);
        const block = await guard(raw, from);
        say(`🦊 Confirm in your wallet${rounds > 1 ? ` · ${round} of ${rounds}` : ''}`);
        let sent;
        try {
          sent = await raw.request({ method: 'wallet_sendCalls', params: [{ version: '2.0.0', from, chainId: BASE_CHAIN_HEX,
            atomicRequired: true, calls: [approve(cost(batch)), ...batch.map(purchase)] }] });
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
    const total = cost(rest);
    if (BigInt(await read(usdc.encodeFunctionData('allowance', [from, escrowAddress]))) < total) {
      const hash = await send(approve(total), `🦊 Allow exactly ${dollars(total)} USDC, then confirm each token`);
      say('⏳ Setting the allowance…');
      if ((await settledTransaction(raw, hash)).failed) throw failure('The USDC allowance did not go through. Nothing was bought.');
    }
    const steps = rest.length;
    for (const [index, line] of rest.entries()) {
      const hash = await send(purchase(line), `🦊 Confirm ${line.name}${steps > 1 ? ` · ${index + 1} of ${steps}` : ''}`);
      remember({ kind: 'tx', id: hash, block }, [line], from);
      say(`⏳ ${line.name} is landing on Base…`);
      const result = await settledTransaction(raw, hash);
      if (result.failed) { pending = null; throw failure(`Base turned ${line.name} down. It was not charged.`); }
      const matched = result.logs.some(log => {
        try {
          const event = same(log.address, escrowAddress) && escrow.parseLog(log);
          return event?.name === 'Purchased' && Number(event.args.listingId) === line.listingId && same(event.args.buyer, from) &&
            event.args.amount === BigInt(line.quantity) && event.args.totalPaid === line.unitPrice * BigInt(line.quantity);
        } catch { return false; }
      });
      if (!matched) throw failure('The transaction landed without the expected purchase record.', { unsure: true });
      bought([line], hash);
    }
  }

  function finish() {
    const { names: got, units, hash } = receipt;
    if (hash) celebrate({ chainId: BASE_CHAIN_ID, txHash: hash, amountText: dollars(units).slice(1), assetText: 'USDC',
      summary: got.length > 1 ? `${got.length} Supporter tokens are yours` : `${got[0]} Supporter is yours`, txLabel: 'Supporter tokens delivered' });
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
    const escrow = new lib.Interface(ESCROW_ABI);
    const reader = provider();
    const logs = await reader.getLogs({ address: terms().escrowAddress, fromBlock: Math.max(0, block - 5),
      toBlock: Math.min(await reader.getBlockNumber(), block + SETTLE_BLOCKS),
      topics: [escrow.getEvent('Purchased').topicHash, null, lib.zeroPadValue(from, 32)] });
    const events = logs.map(log => ({ hash: log.transactionHash, args: escrow.parseLog(log).args }));
    const matches = sent.map(line => events.find(({ args }) => Number(args.listingId) === line.listingId && args.amount === BigInt(line.quantity)));
    if (matches.every(Boolean)) return { hash: matches.at(-1).hash };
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
