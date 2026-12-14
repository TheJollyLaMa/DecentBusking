// One-year recipient-owned `.eth` names gifted by a campaign or directly by a steward. Registration is the only Ethereum mainnet
// action in Promotions: payouts stay on Base. Addresses: https://docs.ens.domains/learn/deployments
export const ENS_GIFT_CHAIN_ID = 1;
export const ENS_GIFT_CHAIN_HEX = '0x1';
export const ENS_MAINNET = Object.freeze({
  controller: '0x59e16fccd424cc24e280be16e11bcd56fb0ce547',
  baseRegistrar: '0x57f1887a8bf19b14fc0df6fd9b2acc9af147ea85',
  registry: '0x00000000000c2e074ec69a0dfb2997ba6c7d2e1e',
  nameWrapper: '0xd4416b13d2b3a9abae7acd5d6c2bbdbe25686401',
  publicResolver: '0xf29100983e058b709f3d539b0c765937b804ac15',
});
export const ENS_GIFT_DURATION_SECONDS = 365 * 24 * 60 * 60;
export const ENS_GRACE_PERIOD_DAYS = 90;
// 'declined' is final and only used by DecentCanopy awards, whose recipients may refuse the gift.
export const ENS_GIFT_STATUSES = Object.freeze(['owed', 'chosen', 'declined', 'approved', 'prepared', 'committed', 'delivered']);
// Register value headroom over the approved quote; the controller refunds any excess.
export const ENS_GIFT_PRICE_HEADROOM_PERCENT = 10n;
export const ENS_GIFT_COMMIT_BUFFER_SECONDS = 15;

const REGISTRATION = 'tuple(string label, address owner, uint256 duration, bytes32 secret, address resolver, bytes[] data, uint8 reverseRecord, bytes32 referrer)';
export const ENS_CONTROLLER_ABI = Object.freeze([
  'function available(string label) view returns (bool)',
  'function rentPrice(string label, uint256 duration) view returns (tuple(uint256 base, uint256 premium))',
  'function minCommitmentAge() view returns (uint256)',
  'function maxCommitmentAge() view returns (uint256)',
  'function commitments(bytes32 commitment) view returns (uint256)',
  `function makeCommitment(${REGISTRATION} registration) pure returns (bytes32)`,
  'function commit(bytes32 commitment)',
  `function register(${REGISTRATION} registration) payable`,
  'event NameRegistered(string label, bytes32 indexed labelhash, address indexed owner, uint256 baseCost, uint256 premium, uint256 expires, bytes32 referrer)',
]);
export const ENS_REGISTRY_ABI = Object.freeze([
  'function owner(bytes32 node) view returns (address)',
  'function resolver(bytes32 node) view returns (address)',
]);
export const ENS_BASE_REGISTRAR_ABI = Object.freeze([
  'function ownerOf(uint256 tokenId) view returns (address)',
  'function nameExpires(uint256 id) view returns (uint256)',
]);
export const ENS_NAME_WRAPPER_ABI = Object.freeze(['function ownerOf(uint256 id) view returns (address)']);
export const ENS_RESOLVER_ABI = Object.freeze([
  'function setAddr(bytes32 node, address a)',
  'function addr(bytes32 node) view returns (address)',
]);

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

export function ensGiftRegistration(ethers, { label, owner, secret }) {
  const node = ethers.namehash(`${label}.eth`);
  const setAddr = new ethers.Interface(ENS_RESOLVER_ABI).encodeFunctionData('setAddr', [node, owner]);
  return { label, owner, duration: BigInt(ENS_GIFT_DURATION_SECONDS), secret, resolver: ENS_MAINNET.publicResolver,
    data: [setAddr], reverseRecord: 0, referrer: ethers.ZeroHash };
}

// Matches ETHRegistrarController.makeCommitment: keccak256(abi.encode(registration)).
export function ensGiftCommitment(ethers, registration) {
  return ethers.keccak256(ethers.AbiCoder.defaultAbiCoder().encode([REGISTRATION], [registration]));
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
    `${ens?.name || 'Your name'} is registered to your wallet on Ethereum mainnet and its address record points to your wallet.`,
    'To show it in apps, set it as your primary name at app.ens.domains (one small mainnet transaction you pay for).',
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

export async function quoteEnsGiftName(label, { ethers = globalThis.window?.ethers, provider = ensGiftReadProvider(ethers) } = {}) {
  const controller = new ethers.Contract(ENS_MAINNET.controller, ENS_CONTROLLER_ABI, provider);
  const [available, price] = await Promise.all([controller.available(label), controller.rentPrice(label, ENS_GIFT_DURATION_SECONDS)]);
  return { available: Boolean(available), baseWei: BigInt(price.base ?? price[0]), premiumWei: BigInt(price.premium ?? price[1]) };
}

const formatEth = wei => {
  const units = BigInt(wei || 0);
  const fraction = (units % 10n ** 18n).toString().padStart(18, '0').slice(0, 6).replace(/0+$/, '');
  return `${units / 10n ** 18n}${fraction ? `.${fraction}` : ''} ETH`;
};
export const ensGiftEthText = formatEth;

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
      <p data-ens-gift-quote role="status" aria-live="polite">At least ${gift.minLength} characters. Availability and the one-year price come from the official ENS controller on Ethereum.</p>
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
export const ENS_GIFT_REGISTER_GAS = 340000n;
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

// Admin flow: commit, wait the controller's minimum commitment age, register, all on mainnet.
// `command` signs Promotions commands (Base); `adminAddress` must be the injected admin account.
// With `proof`, confirmed receipts are relayed unsigned, so the wallet stays on Ethereum until the name is delivered.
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
  if (current.status === 'approved') {
    const commitment = prepareEnsGiftPlan({ scope, label: current.label, owner: award.wallet, ethers, storage });
    onStatus('Recording the registration plan…');
    const result = await command({ action: 'prepare-ens-commit', ...ref, giftId: award.id,
      wallet: award.wallet, commitment });
    current = refreshedEns(result, campaign, award);
    if (current?.status !== 'prepared') throw new Error('Registration plan was not recorded; refresh and retry');
  }
  const journal = ensGiftJournal(scope, award.wallet, storage);
  if (!['prepared', 'committed'].includes(current.status) ||
      journal.commitment !== current.commitment || !/^0x[0-9a-f]{64}$/i.test(journal.secret || '')) {
    throw new Error('This approved registration has no matching local secret; ask the admin to reset the unbroadcast plan');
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
  try {
    const mainnetWallet = async () => {
      const browser = new ethers.BrowserProvider(ethereum);
      if (Number((await browser.getNetwork()).chainId) !== ENS_GIFT_CHAIN_ID) throw new Error('Wallet is not on Ethereum mainnet');
      const signer = await browser.getSigner();
      if ((await signer.getAddress()).toLowerCase() !== String(adminAddress).toLowerCase()) {
        throw new Error('Connected wallet is not the admin wallet');
      }
      const controller = new ethers.Contract(ENS_MAINNET.controller, ENS_CONTROLLER_ABI, signer);
      if ((await controller.makeCommitment(registration)).toLowerCase() !== current.commitment.toLowerCase()) {
        throw new Error('ENS controller computed a different commitment');
      }
      return { browser, controller };
    };
    let { browser, controller } = await mainnetWallet();
    const registerValue = async () => {
      const price = await controller.rentPrice(current.label, ENS_GIFT_DURATION_SECONDS);
      const premiumWei = BigInt(price.premium ?? price[1]), priceWei = BigInt(price.base ?? price[0]) + premiumWei;
      if (premiumWei > 0n || priceWei > BigInt(current.maxValueWei)) {
        throw new Error('Price moved above the approved maximum or became premium; reject and re-approve a new name');
      }
      return BigInt(ensGiftMaxValueWei(priceWei, current.maxValueWei));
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
    let commitTxHash = current.commitTxHash || (journal.commitment === current.commitment ? journal.commitTxHash : '');
    if (!commitTxHash) {
      if (!await controller.available(current.label)) throw new Error(`${current.name} is no longer available`);
      // Commit only when the registration it reserves can also be paid for.
      await assertEnsGiftMainnetFunds(browser, adminAddress, { valueWei: await registerValue(),
        gas: ENS_GIFT_COMMIT_GAS + ENS_GIFT_REGISTER_GAS });
      onStatus('Confirm the ENS commit transaction…');
      const tx = await controller.commit(current.commitment);
      commitTxHash = tx.hash;
      writeJournal(scope, award.wallet, { ...journal, commitTxHash }, storage);
      onStatus('Waiting for the commit to confirm…');
      await tx.wait(2);
    }
    if (current.status === 'prepared') {
      const commitResult = await record({ action: 'record-ens-commit', ...ref,
        giftId: award.id, wallet: award.wallet, txHash: commitTxHash }, 'Recording the confirmed commit');
      current = refreshedEns(commitResult, campaign, award);
      if (current?.status !== 'committed') throw new Error('Confirmed ENS commit was not recorded; reconcile its hash and retry');
      if (!proof) {
        await switchInjectedChain(ENS_GIFT_CHAIN_HEX, ethereum);
        ({ browser, controller } = await mainnetWallet());
      }
    }
    const minAge = Number(await controller.minCommitmentAge());
    const maxAge = Number(await controller.maxCommitmentAge());
    const committedAt = Number(await controller.commitments(current.commitment));
    if (!committedAt) throw new Error('Commitment is not on-chain yet; wait for the commit transaction and retry');
    for (;;) {
      const block = await browser.getBlock('latest');
      if (Number(block.timestamp) > committedAt + maxAge) {
        throw new Error('The ENS commit expired; reset the expired commit in the admin panel and start again');
      }
      const wait = committedAt + minAge + ENS_GIFT_COMMIT_BUFFER_SECONDS - Number(block.timestamp);
      if (wait <= 0) break;
      onStatus(`Commit confirmed. Waiting ${wait}s before registering (ENS anti-front-running delay)…`);
      await sleep(Math.min(wait, 10) * 1000);
    }
    const value = await registerValue();
    await assertEnsGiftMainnetFunds(browser, adminAddress, { valueWei: value, gas: ENS_GIFT_REGISTER_GAS, saved: true });
    onStatus(`Confirm the ENS register transaction (${formatEth(value)}; excess is refunded)…`);
    const tx = await controller.register(registration, { value });
    writeJournal(scope, award.wallet, { ...journal, commitTxHash, registerTxHash: tx.hash }, storage);
    onStatus('Waiting for the registration to confirm…');
    await tx.wait(2);
    const registered = await record({ action: 'record-ens-registration', ...ref,
      giftId: award.id, wallet: award.wallet, txHash: tx.hash }, 'Verifying and recording ownership');
    const delivered = refreshedEns(registered, campaign, award);
    if (delivered?.status !== 'delivered') throw new Error('Confirmed ENS registration could not be verified; reconcile the registration hash');
    clearJournal(scope, award.wallet, storage);
    result = { commitTxHash, registerTxHash: tx.hash };
  } catch (error) {
    failure = error;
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
