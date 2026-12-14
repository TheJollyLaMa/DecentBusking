// One-year recipient-owned `.eth` names gifted by a campaign or directly by a steward. Registration is the only Ethereum mainnet
// action in Promotions: payouts stay on Base. New names register through the ENSv2 .eth registrar, which is paid in USDC.
// Addresses: https://docs.ens.domains/learn/deployments
export const ENS_GIFT_CHAIN_ID = 1;
export const ENS_GIFT_CHAIN_HEX = '0x1';
export const ENS_MAINNET = Object.freeze({
  // ENSv1 still serves existing names and resolvers. Its controller can no longer register; it is read only to
  // recognise commitments made before ENSv2.
  controller: '0x59e16fccd424cc24e280be16e11bcd56fb0ce547',
  baseRegistrar: '0x57f1887a8bf19b14fc0df6fd9b2acc9af147ea85',
  registry: '0x00000000000c2e074ec69a0dfb2997ba6c7d2e1e',
  nameWrapper: '0xd4416b13d2b3a9abae7acd5d6c2bbdbe25686401',
  publicResolver: '0xf29100983e058b709f3d539b0c765937b804ac15',
  // ENSv2 .eth registrar and the registry holding the names it registers.
  registrar: '0xd6d8369e55c94ae8afa714e6cf7ab5be54d5cc81',
  ethRegistry: '0xf60aba43e1f7f3dab1186ff03b561401c9df85e2',
});
// A wallet short of USDC buys only the gap with ETH on the Uniswap v3 USDC/WETH 0.05% pool.
export const ENS_GIFT_PAYMENT = Object.freeze({
  usdc: '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48',
  weth: '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2',
  ethUsdFeed: '0x5f4ec3df9cbd43714fe2740f5e3616155c5b8419', // Chainlink ETH/USD, 8 decimals
  swapRouter: '0x68b3465833fb72a70ecdf485e0e4c7bd8665fc45', // Uniswap SwapRouter02
  quoter: '0x61ffe014ba17989e743c5f6cb21bf9697530b21e', // Uniswap QuoterV2
  poolFee: 500,
});
export const ENS_GIFT_DURATION_SECONDS = 365 * 24 * 60 * 60;
export const ENS_GRACE_PERIOD_DAYS = 28;
// 'declined' is final and only used by DecentCanopy awards, whose recipients may refuse the gift.
export const ENS_GIFT_STATUSES = Object.freeze(['owed', 'chosen', 'declined', 'approved', 'prepared', 'committed', 'delivered']);
// ETH budgeted over a quoted price when estimating funds; swaps refund whatever they do not use.
export const ENS_GIFT_PRICE_HEADROOM_PERCENT = 10n;
export const ENS_GIFT_SWAP_SLIPPAGE_PERCENT = 1n;
export const ENS_GIFT_COMMIT_BUFFER_SECONDS = 15;
// ETHRegistrar.MAX_COMMITMENT_AGE; the worker rechecks it on-chain before replacing an expired plan.
const COMMIT_MAX_AGE_MS = 24 * 60 * 60 * 1000;

const REGISTRATION = ['string', 'address', 'bytes32', 'address', 'address', 'uint64', 'bytes32'];
export const ENS_REGISTRAR_ABI = Object.freeze([
  'function isAvailable(string label) view returns (bool)',
  'function getRegisterPrice(string label, uint64 duration, address paymentToken) view returns (uint256 base, uint256 premium)',
  'function MIN_COMMITMENT_AGE() view returns (uint64)',
  'function MAX_COMMITMENT_AGE() view returns (uint64)',
  'function commitmentAt(bytes32 commitment) view returns (uint64)',
  'function makeCommitment(string label, address owner, bytes32 secret, address subregistry, address resolver, uint64 duration, bytes32 referrer) pure returns (bytes32)',
  'function commit(bytes32 commitment)',
  'function register(string label, address owner, bytes32 secret, address subregistry, address resolver, uint64 duration, address paymentToken, bytes32 referrer) returns (uint256 tokenId)',
  'event NameRegistered(uint256 indexed tokenId, string label, address owner, address subregistry, address resolver, uint64 duration, address paymentToken, bytes32 indexed referrer, uint256 base, uint256 premium)',
  'error CommitmentTooNew(bytes32 commitment, uint64 validFrom, uint64 blockTimestamp)',
  'error CommitmentTooOld(bytes32 commitment, uint64 validTo, uint64 blockTimestamp)',
  'error DurationTooShort(uint64 duration, uint64 minDuration)',
  'error InvalidOwner()',
  'error NameNotAvailable(string label)',
  'error SafeERC20FailedOperation(address token)',
  'error UnexpiredCommitmentExists(bytes32 commitment)',
]);
// Status 2 is a live registration.
export const ENS_ETH_REGISTRY_ABI = Object.freeze([
  'function getState(uint256 anyId) view returns (tuple(uint8 status, uint64 expiry, address latestOwner, uint256 tokenId, uint256 resource))',
]);
export const ENS_CONTROLLER_ABI = Object.freeze(['function commitments(bytes32 commitment) view returns (uint256)']);
const ERC20_ABI = [
  'function balanceOf(address owner) view returns (uint256)',
  'function allowance(address owner, address spender) view returns (uint256)',
  'function approve(address spender, uint256 amount) returns (bool)',
];
const ETH_USD_ABI = ['function latestRoundData() view returns (uint80 roundId, int256 answer, uint256 startedAt, uint256 updatedAt, uint80 answeredInRound)'];
// QuoterV2 is not a view contract, but read with eth_call it only simulates the swap.
const QUOTER_ABI = ['function quoteExactOutputSingle(tuple(address tokenIn, address tokenOut, uint256 amount, uint24 fee, uint160 sqrtPriceLimitX96) params) view returns (uint256 amountIn, uint160 sqrtPriceX96After, uint32 initializedTicksCrossed, uint256 gasEstimate)'];
const SWAP_ROUTER_ABI = [
  'function exactOutputSingle(tuple(address tokenIn, address tokenOut, uint24 fee, address recipient, uint256 amountOut, uint256 amountInMaximum, uint160 sqrtPriceLimitX96) params) payable returns (uint256 amountIn)',
  'function refundETH() payable',
  'function multicall(uint256 deadline, bytes[] data) payable returns (bytes[] results)',
];

// ENSIP-15 via the caller's normaliser (ethers.ensNormalize); returns the bare label or throws.
export function normalizeEnsGiftLabel(input, minLength, normalize) {
  let raw = String(input ?? '').trim();
  if (/\.eth$/i.test(raw)) raw = raw.slice(0, -4);
  if (!raw || raw.includes('.')) throw new Error('Choose a single name without dots, such as yourname.eth');
  let label;
  try { label = normalize(raw); } catch (error) { throw new Error(`Name is not ENSIP-15 normalised: ${error.message || error}`); }
  if (!label || label.includes('.')) throw new Error('Choose a single name without dots');
  const length = [...label].length;
  if (length < minLength) throw new Error(`Choose at least ${minLength} characters`);
  if (length > 63) throw new Error('Choose at most 63 characters');
  return label;
}

// ENSv2 registers ownership only: no subregistry or resolver. The recipient points the name at their wallet themselves.
export function ensGiftRegistration(ethers, { label, owner, secret }) {
  return { label, owner, secret, subregistry: ethers.ZeroAddress, resolver: ethers.ZeroAddress,
    duration: BigInt(ENS_GIFT_DURATION_SECONDS), referrer: ethers.ZeroHash };
}

// Matches ETHRegistrar.makeCommitment: keccak256(abi.encode(label, owner, secret, subregistry, resolver, duration, referrer)).
export function ensGiftCommitment(ethers, r) {
  return ethers.keccak256(ethers.AbiCoder.defaultAbiCoder().encode(REGISTRATION,
    [r.label, r.owner, r.secret, r.subregistry, r.resolver, r.duration, r.referrer]));
}

// The commitment the retired ENSv1 controller expected for the same secret. Plans made for it can never register.
export function legacyEnsGiftCommitment(ethers, { label, owner, secret }) {
  const setAddr = new ethers.Interface(['function setAddr(bytes32 node, address a)'])
    .encodeFunctionData('setAddr', [ethers.namehash(`${label}.eth`), owner]);
  return ethers.keccak256(ethers.AbiCoder.defaultAbiCoder().encode(
    ['tuple(string label, address owner, uint256 duration, bytes32 secret, address resolver, bytes[] data, uint8 reverseRecord, bytes32 referrer)'],
    [{ label, owner, duration: BigInt(ENS_GIFT_DURATION_SECONDS), secret, resolver: ENS_MAINNET.publicResolver,
      data: [setAddr], reverseRecord: 0, referrer: ethers.ZeroHash }]));
}

// Wei of ETH worth a USDC amount (6 decimals) at a Chainlink ETH/USD answer (8 decimals), rounded up.
export function usdcToWei(usdc, ethUsd) {
  const answer = BigInt(ethUsd);
  if (answer <= 0n) throw new Error('ETH/USD price is unavailable');
  return (BigInt(usdc) * 10n ** 20n + answer - 1n) / answer;
}

export async function ensGiftEthUsd({ ethers, provider }) {
  const round = await new ethers.Contract(ENS_GIFT_PAYMENT.ethUsdFeed, ETH_USD_ABI, provider).latestRoundData();
  const answer = BigInt(round.answer ?? round[1]);
  if (answer <= 0n) throw new Error('ETH/USD price is unavailable');
  return answer;
}

// Cap in wei; USD caps convert through an admin-attested ETH/USD quote in micro-USD per ETH.
export function ensGiftCapWei(config, ethUsdMicros) {
  if (config.capAsset === 'eth') return BigInt(config.capUnits);
  if (!/^[1-9]\d{0,15}$/.test(String(ethUsdMicros ?? ''))) throw new Error('A USD-capped ENS gift needs an ETH/USD quote');
  return BigInt(config.capUnits) * 10n ** 18n / BigInt(ethUsdMicros);
}

export function ensGiftMaxValueWei(priceWei, capWei) {
  const price = BigInt(priceWei), cap = BigInt(capWei);
  if (price > cap) throw new Error('Name price is above the gift cap');
  const headroom = price + price * ENS_GIFT_PRICE_HEADROOM_PERCENT / 100n;
  return (headroom < cap ? headroom : cap).toString();
}

export function ensGiftStatusText(ens) {
  const name = ens?.name ? `${ens.name} ` : '';
  return ({
    owed: 'Choose your .eth name',
    chosen: `${name}chosen; waiting for admin approval`,
    declined: `${name || 'ENS '}gift declined`,
    approved: `${name}approved; registration not started yet`,
    prepared: `${name}registration is being prepared`,
    committed: `${name}commitment confirmed; registration still required (not reserved)`,
    delivered: `${name}is yours`,
  })[ens?.status] || 'ENS name gift';
}

export function ensGiftInstructions(ens, { app = 'DecentBusking' } = {}) {
  const expires = ens?.expiresAt ? new Date(ens.expiresAt).toISOString().slice(0, 10) : 'one year after registration';
  return [
    'ENS is the Ethereum Name Service: a readable name like yourname.eth that points to your wallet, so people can pay or find you without copying a long address.',
    `${ens?.name || 'Your name'} is registered to your wallet on Ethereum mainnet.`,
    'To use it, open it at app.ens.domains, point it to your wallet and set it as your primary name (small mainnet transactions you pay for).',
    `It expires ${expires}. Renew any time before then at app.ens.domains; anyone can pay a renewal for you.`,
    `After expiry there is a ${ENS_GRACE_PERIOD_DAYS}-day grace period to renew before the name can be released to anyone. Someone else can pay the renewal without taking ownership.`,
    `${app} does not hold, control or back up this name and cannot recover it if your wallet is lost or the name expires.`,
  ];
}

// ---------- Browser helpers (window.ethers UMD, injected wallet) ----------

const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

let readProvider = null;
export function ensGiftReadProvider(ethers = globalThis.window?.ethers) {
  if (!ethers?.JsonRpcProvider) throw new Error('Ethereum mainnet reads are unavailable');
  readProvider ||= new ethers.JsonRpcProvider(globalThis.window?.DecentConfig?.ensRpcUrl || 'https://ethereum-rpc.publicnode.com',
    ENS_GIFT_CHAIN_ID, { staticNetwork: true });
  return readProvider;
}

// Price in USDC units plus its ETH equivalent at the Chainlink price; a taken name skips the price, which would revert.
export async function quoteEnsGiftName(label, { ethers = globalThis.window?.ethers, provider = ensGiftReadProvider(ethers) } = {}) {
  const registrar = new ethers.Contract(ENS_MAINNET.registrar, ENS_REGISTRAR_ABI, provider);
  const [available, ethUsd] = await Promise.all([registrar.isAvailable(label), ensGiftEthUsd({ ethers, provider })]);
  if (!available) return { available: false, baseUsdc: 0n, premiumUsdc: 0n, ethUsd, baseWei: 0n, premiumWei: 0n };
  const price = await registrar.getRegisterPrice(label, ENS_GIFT_DURATION_SECONDS, ENS_GIFT_PAYMENT.usdc);
  const baseUsdc = BigInt(price.base ?? price[0]), premiumUsdc = BigInt(price.premium ?? price[1]);
  return { available: true, baseUsdc, premiumUsdc, ethUsd, baseWei: usdcToWei(baseUsdc, ethUsd),
    premiumWei: premiumUsdc ? usdcToWei(premiumUsdc, ethUsd) : 0n };
}

// 'active' or 'expired' for an ENSv2 commitment, 'retired' for one only the ENSv1 controller holds, otherwise 'missing'.
export async function ensGiftCommitState(commitment, { ethers = globalThis.window?.ethers, provider = ensGiftReadProvider(ethers) } = {}) {
  const registrar = new ethers.Contract(ENS_MAINNET.registrar, ENS_REGISTRAR_ABI, provider);
  const committedAt = BigInt(await registrar.commitmentAt(commitment));
  if (committedAt) {
    const [maxAge, block] = await Promise.all([registrar.MAX_COMMITMENT_AGE(), provider.getBlock('latest')]);
    return BigInt(block.timestamp) >= committedAt + BigInt(maxAge) ? 'expired' : 'active';
  }
  const retired = await new ethers.Contract(ENS_MAINNET.controller, ENS_CONTROLLER_ABI, provider).commitments(commitment);
  return BigInt(retired) ? 'retired' : 'missing';
}

const formatEth = wei => {
  const units = BigInt(wei || 0);
  const fraction = (units % 10n ** 18n).toString().padStart(18, '0').slice(0, 6).replace(/0+$/, '');
  return `${units / 10n ** 18n}${fraction ? `.${fraction}` : ''} ETH`;
};
export const ensGiftEthText = formatEth;
export function ensGiftUsdcText(units) {
  const cents = (BigInt(units || 0) + 5000n) / 10000n;
  return `${cents / 100n}.${String(cents % 100n).padStart(2, '0')} USDC`;
}

export function renderEnsGiftCard({ campaign, award, gift, app = 'DecentBusking' }) {
  const ens = award.ensName;
  const title = escapeHtml(campaign.title || 'Campaign');
  const chooser = ['owed', 'chosen'].includes(ens.status) ? `
    <form class="ens-gift-choose" data-ens-gift-form>
      <label>Your .eth name <input name="label" required autocomplete="off" spellcheck="false" maxlength="70"
        placeholder="${'a'.repeat(gift.minLength)}" value="${escapeHtml(ens.label || '')}" /></label>
      <span>.eth</span>
      <button type="button" data-ens-gift-check>Check</button>
      <button type="submit">${ens.status === 'chosen' ? 'Change name' : 'Choose name'}</button>
      <p data-ens-gift-quote role="status" aria-live="polite">At least ${gift.minLength} characters. Availability and the one-year price come from the ENS registrar on Ethereum.</p>
    </form>` : '';
  const history = (ens.history || []).filter(h => h.action === 'rejected').slice(-1)[0];
  const rejected = ens.status === 'owed' && history ? `<p class="ens-gift-rejected">Previous choice was not approved: ${escapeHtml(history.reason)}</p>` : '';
  const instructions = ens.status === 'delivered'
    ? `<ul class="ens-gift-instructions">${ensGiftInstructions(ens, { app }).map(line => `<li>${escapeHtml(line)}</li>`).join('')}</ul>`
    : `<p class="ens-gift-note">Once registered, the name is owned by your wallet for one year. ${escapeHtml(app)} never holds it.</p>`;
  return `<article class="ens-gift-card" data-ens-gift="${escapeHtml(campaign.id)}|${escapeHtml(award.id)}">
    <h4>🪪 ${escapeHtml(ensGiftStatusText(ens))}</h4>
    <p>A gift from ${title}: one year of your own .eth name, up to ${escapeHtml(gift.capText)}.</p>
    ${rejected}${chooser}${instructions}
  </article>`;
}

// Switches the injected wallet to Ethereum mainnet only for ENS registration, then back to Base.
export async function switchInjectedChain(chainHex, ethereum = globalThis.window?.ethereum) {
  if (!ethereum?.request) throw new Error('A browser wallet is required');
  await ethereum.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: chainHex }] });
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const journalKey = (campaignId, wallet) => `decentbusking:ens-gift:${campaignId}:${wallet}`;
export function ensGiftJournal(campaignId, wallet, storage = globalThis.localStorage) {
  const raw = storage?.getItem(journalKey(campaignId, wallet));
  if (!raw) return {};
  let value;
  try { value = JSON.parse(raw); } catch { throw new Error('ENS registration journal is invalid; inspect the wallet history before proceeding'); }
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('ENS registration journal is invalid; inspect the wallet history before proceeding');
  }
  return value;
}
function writeJournal(campaignId, wallet, value, storage = globalThis.localStorage) {
  if (!storage?.setItem) throw new Error('Local browser storage is required to safely resume the ENS commit');
  storage.setItem(journalKey(campaignId, wallet), JSON.stringify(value));
}
function clearJournal(campaignId, wallet, storage = globalThis.localStorage) {
  if (!storage?.removeItem) throw new Error('Local browser storage is unavailable to clear the completed ENS registration secret');
  storage.removeItem(journalKey(campaignId, wallet));
}

// Saves a new registration secret before any command records its commitment, so a closed tab can still finish.
// `scope` is the campaign id, or the gift's own id when it has no campaign.
export function prepareEnsGiftPlan({ scope, label, owner, ethers = globalThis.window?.ethers, storage = globalThis.localStorage }) {
  const secret = ethers.hexlify(ethers.randomBytes(32));
  const commitment = ensGiftCommitment(ethers, ensGiftRegistration(ethers, { label, owner, secret }));
  writeJournal(scope, owner, { commitment, secret }, storage);
  return commitment;
}

// Upper-bound gas for funding checks; the wallet still estimates the real gas for each transaction.
export const ENS_GIFT_COMMIT_GAS = 60000n;
export const ENS_GIFT_SWAP_GAS = 200000n;
export const ENS_GIFT_APPROVE_GAS = 70000n;
export const ENS_GIFT_REGISTER_GAS = 300000n;
export async function assertEnsGiftMainnetFunds(provider, address, { valueWei, gas, saved = false }) {
  const [balance, fees] = await Promise.all([provider.getBalance(address), provider.getFeeData()]);
  const need = BigInt(valueWei) + BigInt(gas) * BigInt(fees.maxFeePerGas ?? fees.gasPrice ?? 0n);
  if (BigInt(balance) < need) {
    throw new Error(`Add ${formatEth(need - BigInt(balance))} on Ethereum mainnet to the admin wallet (needs about ${formatEth(need)}, has ${formatEth(balance)}). ${
      saved ? 'The commit is saved for 24 hours; finish after topping up.' : 'Nothing was sent.'}`);
  }
}

// Musician-referral awards live in giftAwards, DecentCanopy awards in ensGiftAwards, and campaign-free gifts in ensGifts.
const refreshedEns = (result, campaign, award) => {
  const next = campaign ? result?.campaigns?.find(c => c.id === campaign.id) : { ensGifts: result?.ensGifts };
  return [...(next?.giftAwards || []), ...(next?.ensGiftAwards || []), ...(next?.ensGifts || [])]
    .find(a => a.id === award.id && a.wallet === award.wallet)?.ensName;
};

const ENS_ERRORS = Object.freeze({
  CommitmentTooNew: 'ENS needs the commit to age a little longer; wait a minute and press again',
  CommitmentTooOld: 'The ENS commit is missing or expired; press again to start a fresh one',
  NameNotAvailable: 'This name was just registered by someone else; ask the recipient to choose another',
  UnexpiredCommitmentExists: 'This commit is already on Ethereum; press again to continue',
  SafeERC20FailedOperation: 'The wallet is short of USDC for the registration; press again to top it up',
});
// Human-readable ENS failures; wallet rejections and other errors pass through unchanged.
function ensGiftError(error, step, ethers) {
  if (error?.code === 'ACTION_REJECTED') return error;
  let name = error?.revert?.name;
  const data = [error?.data, error?.info?.error?.data, error?.error?.data].find(value => typeof value === 'string' && value.length >= 10);
  if (!name && data) {
    try { name = new ethers.Interface(ENS_REGISTRAR_ABI).parseError(data)?.name; } catch {}
  }
  const reason = `${error?.reason || ''} ${error?.shortMessage || ''}`;
  const message = ENS_ERRORS[name] || (/exceeds (balance|allowance)/i.test(reason) ? ENS_ERRORS.SafeERC20FailedOperation : '') ||
    (error?.code === 'CALL_EXCEPTION' ? `Ethereum rejected the ${step}; nothing more was spent. Press again to retry` : '');
  return message ? new Error(message, { cause: error }) : error;
}

// Admin flow on mainnet: commit, buy any missing USDC with ETH, approve it, wait out ENS's minimum commitment age, register.
// `command` signs Promotions commands (Base); `adminAddress` must be the injected admin account.
// With `proof`, confirmed receipts are relayed unsigned, so the wallet stays on Ethereum until the name is delivered.
// A plan the registrar can no longer use (ENSv1-era, expired, or missing its secret here) is replaced first with one signature.
export async function runEnsGiftRegistration({ campaign, award, command, proof, adminAddress, onStatus = () => {},
  ethers = globalThis.window?.ethers, ethereum = globalThis.window?.ethereum,
  storage = globalThis.localStorage }) {
  // A campaign-free gift has a unique id of its own; it scopes the journal and every command.
  const scope = campaign?.id || award.id, ref = campaign ? { campaignId: campaign.id } : {};
  // The Promotions RPC may see a receipt a block after the wallet does.
  const relay = async body => {
    for (let attempt = 1; ; attempt++) {
      try { return await proof(body); } catch (error) {
        if (attempt >= 4) throw error;
        onStatus('Waiting for Promotions to see the confirmation…');
        await sleep(5000 * attempt);
      }
    }
  };
  let current = award.ensName;
  let journal = ensGiftJournal(scope, award.wallet, storage);
  const plan = async status => {
    const commitment = prepareEnsGiftPlan({ scope, label: current.label, owner: award.wallet, ethers, storage });
    onStatus(status);
    const result = await command({ action: 'prepare-ens-commit', ...ref, giftId: award.id,
      wallet: award.wallet, commitment });
    current = refreshedEns(result, campaign, award);
    if (current?.status !== 'prepared') throw new Error('Registration plan was not recorded; refresh and retry');
    journal = ensGiftJournal(scope, award.wallet, storage);
  };
  const secretHere = journal.commitment === current.commitment && /^0x[0-9a-f]{64}$/i.test(journal.secret || '');
  const unusable = () => !secretHere || !journal.registerTxHash &&
    (legacyEnsGiftCommitment(ethers, { label: current.label, owner: award.wallet, secret: journal.secret }) === current.commitment ||
      current.status === 'committed' && Date.now() >= Date.parse(current.committedAt || '') + COMMIT_MAX_AGE_MS);
  if (current.status === 'approved') await plan('Recording the registration plan…');
  else if (['prepared', 'committed'].includes(current.status) && unusable()) {
    await plan('Replacing the unusable registration plan (one signature)…');
  }
  if (!['prepared', 'committed'].includes(current.status) ||
      journal.commitment !== current.commitment || !/^0x[0-9a-f]{64}$/i.test(journal.secret || '')) {
    throw new Error('This approved registration has no matching local secret; refresh and press again');
  }
  if (journal.registerTxHash && current.status === 'committed') {
    const body = { action: 'record-ens-registration', ...ref, giftId: award.id, wallet: award.wallet, txHash: journal.registerTxHash };
    const delivered = refreshedEns(proof ? await relay(body) : await command(body), campaign, award);
    if (delivered?.status !== 'delivered') throw new Error('Registration receipt could not be reconciled; inspect the transaction before retrying');
    clearJournal(scope, award.wallet, storage);
    return { commitTxHash: journal.commitTxHash || current.commitTxHash, registerTxHash: journal.registerTxHash };
  }
  const registration = ensGiftRegistration(ethers, { label: current.label, owner: award.wallet, secret: journal.secret });
  if (ensGiftCommitment(ethers, registration) !== current.commitment) throw new Error('Recorded commitment does not match this registration');
  onStatus('Switch your wallet to Ethereum mainnet for this ENS gift only…');
  await switchInjectedChain(ENS_GIFT_CHAIN_HEX, ethereum);
  let result;
  let failure;
  let step = 'price check';
  try {
    const mainnetWallet = async () => {
      const browser = new ethers.BrowserProvider(ethereum);
      if (Number((await browser.getNetwork()).chainId) !== ENS_GIFT_CHAIN_ID) throw new Error('Wallet is not on Ethereum mainnet');
      const signer = await browser.getSigner();
      if ((await signer.getAddress()).toLowerCase() !== String(adminAddress).toLowerCase()) {
        throw new Error('Connected wallet is not the admin wallet');
      }
      const registrar = new ethers.Contract(ENS_MAINNET.registrar, ENS_REGISTRAR_ABI, signer);
      const r = registration;
      if ((await registrar.makeCommitment(r.label, r.owner, r.secret, r.subregistry, r.resolver, r.duration, r.referrer))
        .toLowerCase() !== current.commitment.toLowerCase()) throw new Error('ENS registrar computed a different commitment');
      return { browser, signer, registrar };
    };
    let { browser, signer, registrar } = await mainnetWallet();
    // The registrar charges USDC; any shortfall is bought with ETH, capped by the approved maximum.
    const payment = async () => {
      if (!await registrar.isAvailable(current.label)) throw new Error(ENS_ERRORS.NameNotAvailable);
      const [price, ethUsd] = await Promise.all([
        registrar.getRegisterPrice(current.label, ENS_GIFT_DURATION_SECONDS, ENS_GIFT_PAYMENT.usdc), ensGiftEthUsd({ ethers, provider: browser }),
      ]);
      const premium = BigInt(price.premium ?? price[1]), priceUsdc = BigInt(price.base ?? price[0]) + premium;
      if (premium > 0n || usdcToWei(priceUsdc, ethUsd) > BigInt(current.maxValueWei)) {
        throw new Error('Price moved above the approved maximum or became premium; reject and re-approve a new name');
      }
      const usdc = new ethers.Contract(ENS_GIFT_PAYMENT.usdc, ERC20_ABI, signer);
      const [balance, allowance] = await Promise.all([usdc.balanceOf(adminAddress), usdc.allowance(adminAddress, ENS_MAINNET.registrar)]);
      const shortUsdc = priceUsdc > BigInt(balance) ? priceUsdc - BigInt(balance) : 0n;
      let swapWei = 0n;
      if (shortUsdc) {
        const quoter = new ethers.Contract(ENS_GIFT_PAYMENT.quoter, QUOTER_ABI, browser);
        const quote = await quoter.quoteExactOutputSingle({ tokenIn: ENS_GIFT_PAYMENT.weth, tokenOut: ENS_GIFT_PAYMENT.usdc,
          amount: shortUsdc, fee: ENS_GIFT_PAYMENT.poolFee, sqrtPriceLimitX96: 0n });
        swapWei = (BigInt(quote.amountIn ?? quote[0]) * (100n + ENS_GIFT_SWAP_SLIPPAGE_PERCENT) + 99n) / 100n;
        if (swapWei > BigInt(current.maxValueWei)) throw new Error('Buying the USDC would cost more than the approved maximum; try again later');
      }
      return { usdc, priceUsdc, shortUsdc, swapWei, approve: BigInt(allowance) < priceUsdc };
    };
    const record = async (body, label) => {
      if (proof) {
        onStatus(`${label}…`);
        return relay(body);
      }
      onStatus(`Switch to Base: ${label.toLowerCase()}…`);
      await switchInjectedChain('0x2105', ethereum);
      return command(body);
    };
    // A failed wait must not surface later as an unhandled rejection while another prompt is open.
    const confirmed = (tx, confirms, label) => {
      const wait = tx.wait(confirms).catch(error => { throw ensGiftError(error, label, ethers); });
      wait.catch(() => {});
      return wait;
    };
    let commitTxHash = current.commitTxHash || journal.commitTxHash || '';
    let pay = await payment();
    const total = [!commitTxHash, pay.shortUsdc > 0n, pay.approve].filter(Boolean).length + 1;
    let sent = 0;
    const ask = text => onStatus(`Transaction ${++sent} of ${total}: ${text} · confirm in your wallet…`);
    // Start only when every remaining transaction, including the registration, can be paid for.
    await assertEnsGiftMainnetFunds(browser, adminAddress, { valueWei: pay.swapWei, saved: Boolean(commitTxHash),
      gas: (commitTxHash ? 0n : ENS_GIFT_COMMIT_GAS) + (pay.shortUsdc ? ENS_GIFT_SWAP_GAS : 0n) +
        (pay.approve ? ENS_GIFT_APPROVE_GAS : 0n) + ENS_GIFT_REGISTER_GAS });
    const waits = [];
    if (!commitTxHash) {
      step = 'ENS commit';
      ask('commit the name privately');
      const tx = await registrar.commit(current.commitment);
      commitTxHash = tx.hash;
      journal = { ...journal, commitTxHash };
      writeJournal(scope, award.wallet, journal, storage);
      waits.push(confirmed(tx, 2, step));
    }
    if (pay.shortUsdc) {
      step = 'ETH → USDC swap';
      ask(`swap up to ${formatEth(pay.swapWei)} for ${ensGiftUsdcText(pay.shortUsdc)} (unused ETH is refunded)`);
      const router = new ethers.Interface(SWAP_ROUTER_ABI);
      const block = await browser.getBlock('latest');
      const tx = await signer.sendTransaction({ to: ENS_GIFT_PAYMENT.swapRouter, value: pay.swapWei,
        data: router.encodeFunctionData('multicall', [BigInt(block.timestamp) + 1800n, [
          router.encodeFunctionData('exactOutputSingle', [{ tokenIn: ENS_GIFT_PAYMENT.weth, tokenOut: ENS_GIFT_PAYMENT.usdc,
            fee: ENS_GIFT_PAYMENT.poolFee, recipient: adminAddress, amountOut: pay.shortUsdc, amountInMaximum: pay.swapWei,
            sqrtPriceLimitX96: 0n }]),
          router.encodeFunctionData('refundETH', []),
        ]]) });
      waits.push(confirmed(tx, 1, step));
    }
    if (pay.approve) {
      step = 'USDC approval';
      ask(`let the ENS registrar take ${ensGiftUsdcText(pay.priceUsdc)}`);
      waits.push(confirmed(await pay.usdc.approve(ENS_MAINNET.registrar, pay.priceUsdc), 1, step));
    }
    if (waits.length) {
      onStatus('Waiting for Ethereum to confirm…');
      await Promise.all(waits);
    }
    step = 'ENS registration';
    if (current.status === 'prepared') {
      const commitResult = await record({ action: 'record-ens-commit', ...ref,
        giftId: award.id, wallet: award.wallet, txHash: commitTxHash }, 'Recording the confirmed commit');
      current = refreshedEns(commitResult, campaign, award);
      if (current?.status !== 'committed') throw new Error('Confirmed ENS commit was not recorded; reconcile its hash and retry');
      if (!proof) {
        await switchInjectedChain(ENS_GIFT_CHAIN_HEX, ethereum);
        ({ browser, signer, registrar } = await mainnetWallet());
      }
    }
    const [minAge, maxAge, committedAt] = (await Promise.all([registrar.MIN_COMMITMENT_AGE(), registrar.MAX_COMMITMENT_AGE(),
      registrar.commitmentAt(current.commitment)])).map(Number);
    if (!committedAt) throw new Error('The ENS commit is not on Ethereum yet; wait for it to confirm and press again');
    for (;;) {
      const block = await browser.getBlock('latest');
      if (Number(block.timestamp) >= committedAt + maxAge) throw new Error(ENS_ERRORS.CommitmentTooOld);
      const wait = committedAt + minAge + ENS_GIFT_COMMIT_BUFFER_SECONDS - Number(block.timestamp);
      if (wait <= 0) break;
      onStatus(`Commit confirmed. Waiting ${wait}s before registering (ENS anti-front-running delay)…`);
      await sleep(Math.min(wait, 10) * 1000);
    }
    pay = await payment();
    if (pay.shortUsdc || pay.approve) throw new Error('The USDC for this name is not in place yet; press again to finish');
    await assertEnsGiftMainnetFunds(browser, adminAddress, { valueWei: 0n, gas: ENS_GIFT_REGISTER_GAS, saved: true });
    ask(`register ${current.name} for ${ensGiftUsdcText(pay.priceUsdc)}`);
    const r = registration;
    const tx = await registrar.register(r.label, r.owner, r.secret, r.subregistry, r.resolver, r.duration,
      ENS_GIFT_PAYMENT.usdc, r.referrer);
    writeJournal(scope, award.wallet, { ...journal, registerTxHash: tx.hash }, storage);
    onStatus('Waiting for the registration to confirm…');
    try { await tx.wait(2); } catch (error) {
      // A reverted registration leaves nothing to reconcile, so the next press may register again.
      if (error?.code === 'CALL_EXCEPTION') writeJournal(scope, award.wallet, journal, storage);
      throw error;
    }
    const registered = await record({ action: 'record-ens-registration', ...ref,
      giftId: award.id, wallet: award.wallet, txHash: tx.hash }, 'Verifying and recording ownership');
    const delivered = refreshedEns(registered, campaign, award);
    if (delivered?.status !== 'delivered') throw new Error('Confirmed ENS registration could not be verified; reconcile the registration hash');
    clearJournal(scope, award.wallet, storage);
    result = { commitTxHash, registerTxHash: tx.hash };
  } catch (error) {
    failure = ensGiftError(error, step, ethers);
  } finally {
    try { await switchInjectedChain('0x2105', ethereum); }
    catch (error) {
      failure = new Error(`Could not switch the wallet back to Base after ENS registration: ${error.message}`,
        { cause: failure || error });
    }
  }
  if (failure) throw failure;
  return result;
}
