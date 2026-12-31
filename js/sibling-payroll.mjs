// Shared repo-dev payroll for Decent repositories that settle through one Base Settlement Router.
// Each owner panel lists a sibling repository's pending GitHub payroll and pays it from that
// repository's own router allocation, so one Monday session covers every repo.
// Canonical in TheJollyLaMa/DecentBusking js/sibling-payroll.mjs; DecentCanopy vendors it unchanged.
import { infoTip } from './pinner-tip.mjs';

export const SHARED_SETTLEMENT_ROUTER = '0x8ecca903e2a6Daa8CCbB933700e4F2C58C44A4B5';
const BASE_CHAIN_ID = 8453;
const MAX_BATCH = 20;

export const SIBLING_PAYROLL_REPOS = Object.freeze([
  Object.freeze({
    repo: 'TheJollyLaMa/DecentBusking', label: 'DecentBusking', icon: '🎸', fundSlug: 'dbusk-repo-dev',
    defaultCurrency: 'ETH',
    fundMetadataUri: 'https://thejollylama.github.io/DecentBusking/payroll-assets.json#dbusk-repo-dev',
  }),
  Object.freeze({
    repo: 'TheJollyLaMa/DecentCanopy', label: 'DecentCanopy', icon: '🌳', fundSlug: 'decentcanopy-repo-dev',
    defaultCurrency: 'ART',
    fundMetadataUri: 'https://thejollylama.github.io/DecentCanopy/payroll-assets.json#decentcanopy-repo-dev',
  }),
]);

// Roles whose payee is the contributor registry. Pinner, airdrop and retained credit need the home panel.
const REGISTRY_ROLES = new Set(['contributor', 'implementer', 'idea-originator', 'bug-catcher', 'tester']);

export const ROUTER_ABI = [
  'function DEFAULT_ADMIN_ROLE() view returns (bytes32)',
  'function PAYROLL_ROLE() view returns (bytes32)',
  'function CONTRIBUTOR_ADMIN_ROLE() view returns (bytes32)',
  'function hasRole(bytes32 role, address account) view returns (bool)',
  'function paused() view returns (bool)',
  'function funds(bytes32 fundId) view returns (string metadataUri, bool active, bool exists)',
  'function fundBalances(bytes32 fundId, address asset) view returns (uint256)',
  'function approvedAssets(address asset) view returns (bool)',
  'function contributors(address wallet) view returns (bytes32 githubIdHash, bool approved, bool exists)',
  'function setContributorApproved(address wallet, bytes32 githubIdHash, bool approved)',
  'function completedWorkReferences(bytes32 workReference) view returns (bool)',
  'function createFund(bytes32 fundId, string metadataUri)',
  'function fundToken(bytes32 fundId, address asset, uint256 amount)',
  'function payout(bytes32 fundId, address asset, address recipient, uint256 amount, bytes32 workReference, bytes32 repositoryIdHash, bytes32 contributorIdHash, string metadataUri, bytes32 metadataHash)',
  'function payoutBatch(bytes32 fundId, address asset, address recipient, uint256[] amounts, bytes32[] workReferences, bytes32[] repositoryIdHashes, bytes32[] contributorIdHashes, string[] metadataUris, bytes32[] metadataHashes)',
];
const TOKEN_ABI = [
  'function decimals() view returns (uint8)',
  'function balanceOf(address wallet) view returns (uint256)',
  'function allowance(address owner, address spender) view returns (uint256)',
  'function approve(address spender, uint256 amount) returns (bool)',
];

const lower = value => String(value ?? '').trim().toLowerCase();
const formatAmount = (ethers, units, decimals) => ethers.formatUnits(units, decimals).replace(/\.0$/, '');
const isAddress = value => /^0x[0-9a-fA-F]{40}$/.test(String(value ?? '')) && !/^0x0{40}$/i.test(String(value));

export const siblingSource = repo => SIBLING_PAYROLL_REPOS.find(source => lower(source.repo) === lower(repo));
export const entryCurrency = (entry, source) => String(entry?.currency || source.defaultCurrency).trim().toUpperCase();
export const entryRole = entry => entry?.role || 'contributor';

// Same text as repositoryWorkReferenceText() here and workReference() in DecentCanopy
// scripts/payroll-admin.js, so a payout from either panel is the same on-chain work reference.
export function siblingWorkReferenceText(entry, source) {
  const currency = entryCurrency(entry, source);
  const base = `${entry.issueRef}:${entry.contributorGithub}:${entryRole(entry)}`;
  return currency === 'ART' ? base : `${base}:${currency}`;
}

export function validateSiblingConfig(config, source) {
  if (config?.chainId !== BASE_CHAIN_ID || lower(config.routerAddress) !== lower(SHARED_SETTLEMENT_ROUTER)) {
    throw new Error(`${source.label} payroll is not on the shared Base router.`);
  }
  if (config.fundSlug !== source.fundSlug) throw new Error(`${source.label} payroll uses an unexpected fund.`);
  if (!config.assets?.USDC) throw new Error(`${source.label} payroll has no USDC asset.`);
  for (const [symbol, asset] of Object.entries(config.assets)) {
    if (!isAddress(asset?.address) || !Number.isInteger(asset.decimals) || asset.decimals < 0 || asset.decimals > 36) {
      throw new Error(`${source.label} ${symbol} payroll asset is invalid.`);
    }
  }
}

// Cross-repo payouts go only to the exact registered wallet. Moved wallets, retained credit and
// pinner or airdrop rewards need judgement, so they stay in the home repository's panel.
export function siblingPayeeProblem(entry, registry, config, source) {
  const home = `Pay from the ${source.label} panel`;
  const role = entryRole(entry);
  if (typeof role !== 'string' || !REGISTRY_ROLES.has(role)) return `${home}; ${String(role)} payouts are reviewed there.`;
  if (entry.fund && lower(entry.fund) !== source.fundSlug) return `${home}; this entry targets ${entry.fund}.`;
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+#\d+$/.test(String(entry.issueRef || ''))) return 'Invalid issue reference.';
  if (!/^[A-Za-z0-9-]+$/.test(String(entry.contributorGithub || ''))) return 'Invalid GitHub login.';
  const handle = lower(entry.contributorGithub);
  const accounts = (registry?.contributors || []).filter(row => lower(row.github) === handle);
  if (accounts.length !== 1) return `${home}; @${entry.contributorGithub} needs a registration review.`;
  const [account] = accounts;
  if (account.payoutMode || account.whitelisted === false) return `${home}; @${entry.contributorGithub}'s credit stays in the fund.`;
  const wallet = lower(account.walletAddress);
  if (!isAddress(wallet) || wallet !== lower(entry.contributor)) return `${home}; the queued wallet differs from the registration.`;
  if (registry.contributors.some(row => row !== account &&
    [row.walletAddress, ...(row.previousWalletAddresses || [])].some(other => lower(other) === wallet))) {
    return `${home}; another registration uses this wallet.`;
  }
  if ((config.blockedPayoutAddresses || []).some(blocked => lower(blocked.address) === wallet)) return 'Blocked payout address.';
  return '';
}

function entryUnits(entry, asset, ethers) {
  const text = String(entry.amount ?? '');
  const places = text.split('.')[1]?.length || 0;
  if (!/^\d+(?:\.\d+)?$/.test(text) || places > (asset.ledgerDecimals ?? asset.decimals)) throw new Error('Invalid payout amount.');
  const units = ethers.parseUnits(text, asset.decimals);
  if (units <= 0n) throw new Error('Invalid payout amount.');
  return units;
}

export async function loadSiblingPayroll({ source, ethers, provider, fetchImpl = globalThis.fetch,
  router = new ethers.Contract(SHARED_SETTLEMENT_ROUTER, ROUTER_ABI, provider) }) {
  const read = async name => {
    const response = await fetchImpl(`https://raw.githubusercontent.com/${source.repo}/main/${name}?t=${Date.now()}`, { cache: 'no-store' });
    if (!response.ok) throw new Error(`${source.label} ${name} is unavailable (HTTP ${response.status}).`);
    return response.json();
  };
  const [queue, registry, config] = await Promise.all(['payroll-queue.json', 'contributor-accounts.json', 'payroll-assets.json'].map(read));
  validateSiblingConfig(config, source);
  if (!Array.isArray(queue?.pending) || !Array.isArray(registry?.contributors)) throw new Error(`${source.label} payroll files are invalid.`);
  const rows = [];
  for (const entry of queue.pending) {
    const currency = entryCurrency(entry, source);
    const asset = config.assets[currency];
    // Legacy ETH entries and credit retained in the fund are not router payouts.
    if (!asset || entry.retainedInFund) continue;
    let problem = siblingPayeeProblem(entry, registry, config, source);
    let units = null;
    try { units = entryUnits(entry, asset, ethers); } catch (error) { problem ||= error.message; }
    rows.push({ entry, currency, asset, units, problem, reference: ethers.id(siblingWorkReferenceText(entry, source)), paid: false });
  }
  const fundId = ethers.id(source.fundSlug);
  const [record, paid] = await Promise.all([router.funds(fundId),
    Promise.all(rows.map(row => router.completedWorkReferences(row.reference)))]);
  rows.forEach((row, index) => { row.paid = paid[index] === true; });
  const exists = Boolean(record.exists ?? record[2]);
  const balances = {};
  for (const symbol of new Set(['USDC', ...rows.map(row => row.currency)])) {
    balances[symbol] = exists ? BigInt(await router.fundBalances(fundId, config.assets[symbol].address)) : 0n;
  }
  return { source, config, fund: { slug: source.fundSlug, exists, active: Boolean(record.active ?? record[1]), balances }, rows };
}

export function siblingRowStatus(row, fund) {
  if (row.paid) return 'paid';
  if (row.problem) return 'home';
  if (!fund.exists) return 'fund-missing';
  if (!fund.active) return 'fund-inactive';
  return 'ready';
}

export function siblingPayrollSummary(state) {
  const ready = state.rows.filter(row => !row.paid && !row.problem);
  const owed = {};
  for (const row of ready) owed[row.currency] = (owed[row.currency] || 0n) + row.units;
  const shortfall = {};
  for (const [symbol, units] of Object.entries(owed)) {
    const available = state.fund.balances[symbol] || 0n;
    if (units > available) shortfall[symbol] = units - available;
  }
  return { ready, owed, shortfall };
}

const groupKey = row => `${row.currency}|${lower(row.entry.contributor)}|${lower(row.entry.contributorGithub)}`;

// One router transaction per recipient and token, at most MAX_BATCH entries each.
export function groupSiblingRows(rows) {
  const groups = new Map();
  for (const row of rows) groups.set(groupKey(row), [...(groups.get(groupKey(row)) || []), row]);
  return [...groups.values()].flatMap(group => {
    const chunks = [];
    for (let start = 0; start < group.length; start += MAX_BATCH) chunks.push(group.slice(start, start + MAX_BATCH));
    return chunks;
  });
}

async function confirmed(transaction, label) {
  const receipt = await transaction.wait();
  if (receipt?.status !== 1) throw new Error(`${label} did not confirm. Check BaseScan before retrying.`);
  return receipt;
}

export async function paySiblingRows({ source, rows, signer, ethers, fetchImpl = globalThis.fetch, onStep = () => {},
  router = new ethers.Contract(SHARED_SETTLEMENT_ROUTER, ROUTER_ABI, signer) }) {
  if (!rows.length || rows.length > MAX_BATCH || new Set(rows.map(groupKey)).size !== 1) {
    throw new Error('Pay one recipient and token at a time.');
  }
  if (Number((await signer.provider.getNetwork()).chainId) !== BASE_CHAIN_ID) throw new Error('Switch your wallet to Base.');
  const code = await signer.provider.getCode(SHARED_SETTLEMENT_ROUTER);
  if (!code || code === '0x') throw new Error('No Settlement Router is deployed at the shared Base address.');
  onStep(`🔎 Rechecking ${source.label} payroll…`);
  const fresh = await loadSiblingPayroll({ source, ethers, provider: signer.provider, fetchImpl, router });
  const current = rows.map(row => fresh.rows.find(item => item.reference === row.reference));
  if (current.some((row, index) => !row || row.paid || row.problem || row.units !== rows[index].units ||
    lower(row.entry.contributor) !== lower(rows[index].entry.contributor))) {
    throw new Error(`${source.label} payroll changed. Refresh and review before paying.`);
  }
  if (!fresh.fund.exists || !fresh.fund.active) throw new Error(`${source.fundSlug} is not open on the shared router.`);
  const [first] = current;
  const total = current.reduce((sum, row) => sum + row.units, 0n);
  const available = fresh.fund.balances[first.currency] || 0n;
  if (available < total) {
    throw new Error(`${source.fundSlug} holds ${formatAmount(ethers, available, first.asset.decimals)} ${first.currency}; add more first.`);
  }
  const owner = await signer.getAddress();
  const [payrollRole, contributorAdminRole, paused, assetApproved] = await Promise.all([
    router.PAYROLL_ROLE(), router.CONTRIBUTOR_ADMIN_ROLE(), router.paused(), router.approvedAssets(first.asset.address)]);
  if (!(await router.hasRole(payrollRole, owner))) throw new Error('This wallet lacks PAYROLL_ROLE on the shared router.');
  if (paused) throw new Error('The shared router is paused.');
  if (!assetApproved) throw new Error(`${first.currency} is not approved on the shared router.`);

  const github = String(first.entry.contributorGithub).trim();
  const recipient = ethers.getAddress(first.entry.contributor);
  const contributorHash = ethers.id(github);
  const contributor = await router.contributors(recipient);
  const storedHash = lower(contributor.githubIdHash ?? contributor[0]);
  if (storedHash !== lower(ethers.ZeroHash) && storedHash !== lower(contributorHash)) {
    throw new Error('This wallet belongs to a different GitHub identity on the router.');
  }
  if (!(contributor.approved ?? contributor[1])) {
    if (!(await router.hasRole(contributorAdminRole, owner))) throw new Error('This wallet cannot approve router recipients.');
    onStep(`🪪 Approve @${github} as a router recipient in your wallet…`);
    await confirmed(await router.setContributorApproved(recipient, contributorHash, true), 'Recipient approval');
  }

  const fundId = ethers.id(source.fundSlug);
  const details = current.map(row => ({
    repository: ethers.id(row.entry.issueRef.split('#')[0]),
    uri: `https://github.com/${row.entry.issueRef.replace('#', '/issues/')}`,
    hash: ethers.keccak256(ethers.toUtf8Bytes(JSON.stringify({
      issueRef: row.entry.issueRef, contributorGithub: row.entry.contributorGithub, role: entryRole(row.entry),
      amount: String(row.entry.amount), currency: row.currency, fund: source.fundSlug,
    }))),
  }));
  const amount = formatAmount(ethers, total, first.asset.decimals);
  const amountText = `${amount} ${first.currency}`;
  let transaction;
  if (current.length === 1) {
    const args = [fundId, first.asset.address, recipient, total, first.reference, details[0].repository, contributorHash,
      details[0].uri, details[0].hash];
    await router.payout.staticCall(...args);
    onStep(`💸 Confirm ${amountText} to @${github} from ${source.fundSlug} in your wallet…`);
    transaction = await router.payout(...args);
  } else {
    const args = [fundId, first.asset.address, recipient, current.map(row => row.units), current.map(row => row.reference),
      details.map(item => item.repository), current.map(() => contributorHash), details.map(item => item.uri), details.map(item => item.hash)];
    await router.payoutBatch.staticCall(...args);
    onStep(`💸 Confirm ${current.length} payouts (${amountText}) to @${github} in one wallet transaction…`);
    transaction = await router.payoutBatch(...args);
  }
  onStep('⏳ Waiting for Base confirmation…');
  await confirmed(transaction, 'Payout');
  return { txHash: transaction.hash, rows: current, amount, currency: first.currency, amountText };
}

// Opens the allocation when missing (router admin only), then deposits with an exact-amount approval.
export async function fundSiblingAllocation({ source, signer, ethers, asset, symbol = 'USDC', amountUnits, onStep = () => {},
  router = new ethers.Contract(SHARED_SETTLEMENT_ROUTER, ROUTER_ABI, signer),
  token = new ethers.Contract(asset.address, TOKEN_ABI, signer) }) {
  if (typeof amountUnits !== 'bigint' || amountUnits <= 0n) throw new Error(`Choose a positive ${symbol} amount.`);
  if (Number((await signer.provider.getNetwork()).chainId) !== BASE_CHAIN_ID) throw new Error('Switch your wallet to Base.');
  const owner = await signer.getAddress();
  const amountText = `${formatAmount(ethers, amountUnits, asset.decimals)} ${symbol}`;
  const [paused, assetApproved, decimals, balance] = await Promise.all([
    router.paused(), router.approvedAssets(asset.address), token.decimals(), token.balanceOf(owner)]);
  if (paused) throw new Error('The shared router is paused.');
  if (!assetApproved) throw new Error(`${symbol} is not approved on the shared router.`);
  if (Number(decimals) !== asset.decimals) throw new Error(`The configured ${symbol} token has unexpected decimals.`);
  if (balance < amountUnits) throw new Error(`Your wallet needs ${amountText} on Base.`);
  const fundId = ethers.id(source.fundSlug);
  let record = await router.funds(fundId);
  let created = null;
  if (!(record.exists ?? record[2])) {
    if (!(await router.hasRole(await router.DEFAULT_ADMIN_ROLE(), owner))) throw new Error('Opening a fund needs the router admin wallet.');
    await router.createFund.staticCall(fundId, source.fundMetadataUri);
    onStep(`🌱 Open ${source.fundSlug} on the shared router — confirm in your wallet…`);
    const transaction = await router.createFund(fundId, source.fundMetadataUri);
    await confirmed(transaction, 'Opening the fund');
    created = transaction.hash;
    record = await router.funds(fundId);
  }
  if (!(record.active ?? record[1])) throw new Error(`${source.fundSlug} is inactive.`);
  if (await token.allowance(owner, SHARED_SETTLEMENT_ROUTER) < amountUnits) {
    onStep(`✅ Approve exactly ${amountText} for the router — confirm in your wallet…`);
    await confirmed(await token.approve(SHARED_SETTLEMENT_ROUTER, amountUnits), `${symbol} approval`);
  }
  await router.fundToken.staticCall(fundId, asset.address, amountUnits);
  onStep(`🏦 Deposit ${amountText} into ${source.fundSlug} — confirm in your wallet…`);
  const transaction = await router.fundToken(fundId, asset.address, amountUnits);
  onStep('⏳ Waiting for Base confirmation…');
  await confirmed(transaction, 'Deposit');
  return { txHash: transaction.hash, createdTxHash: created, amountText };
}

const SETTLE_TIP = 'Payouts come from this repository\'s own fund on the shared Base router. Anything needing judgement '
  + '(moved wallets, pinner or airdrop rewards, retained credit) stays in its home panel. After paying, run that '
  + 'repository\'s Settle Payroll workflow with the transaction hash; one run records every entry that transaction paid.';

function element(doc, tag, className, text) {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function link(doc, href, text) {
  const anchor = element(doc, 'a', 'sibling-payroll-link', text);
  anchor.href = href;
  anchor.target = '_blank';
  anchor.rel = 'noopener noreferrer';
  return anchor;
}

function copyButton(doc, text) {
  const button = element(doc, 'button', 'sibling-payroll-copy', '📋');
  button.type = 'button';
  button.title = 'Copy transaction hash';
  button.setAttribute('aria-label', 'Copy transaction hash');
  button.addEventListener('click', async () => {
    const view = doc.defaultView;
    try {
      await view.navigator.clipboard.writeText(text);
      button.textContent = '✅';
    } catch {
      button.textContent = '⚠️';
    }
    view.setTimeout(() => { button.textContent = '📋'; }, 1500);
  });
  return button;
}

function settleNote(doc, source, payment) {
  const note = element(doc, 'div', 'sibling-payroll-settle');
  note.append('📒 Record it: run ', link(doc, `https://github.com/${source.repo}/actions/workflows/settle-payroll.yml`,
    `${source.label} Settle Payroll`), ' with tx ', element(doc, 'code', '', payment.txHash), ' ',
  copyButton(doc, payment.txHash), ' ', link(doc, `https://basescan.org/tx/${payment.txHash}`, 'BaseScan ↗'));
  return note;
}

// Renders one block per source into root. Hosts supply wallet access and the owner gate.
export function mountSiblingPayroll({ root, sources, ethers, readProvider, getSigner, canPay = () => false,
  isBusy = () => false, setBusy = () => {}, fetchImpl = globalThis.fetch, onPaid = () => {} }) {
  const doc = root.ownerDocument;
  const blocks = new Map();
  const states = new Map();
  const payments = new Map();

  const format = (units, asset, symbol) => `${formatAmount(ethers, units, asset.decimals)} ${symbol}`;

  function setStatus(source, text, kind = '') {
    const status = blocks.get(source.repo)?.querySelector('.sibling-payroll-status');
    if (!status) return;
    status.textContent = text;
    status.dataset.kind = kind;
  }

  async function act(source, action) {
    if (isBusy()) { setStatus(source, 'Wait for the current wallet action to finish.', 'error'); return; }
    setBusy(true);
    render();
    try { await action(); }
    catch (error) { setStatus(source, `❌ ${error.shortMessage || error.message || 'Wallet action failed.'}`, 'error'); }
    finally { setBusy(false); await refresh(source); }
  }

  function pay(source, rows) {
    return act(source, async () => {
      const signer = await getSigner();
      for (const group of groupSiblingRows(rows)) {
        const payment = await paySiblingRows({ source, rows: group, signer, ethers, fetchImpl, onStep: text => setStatus(source, text) });
        payments.set(source.repo, [...(payments.get(source.repo) || []), payment]);
        onPaid(payment, source);
      }
      setStatus(source, `✅ Paid on Base from ${source.fundSlug}. Record it below.`, 'success');
    });
  }

  function topUp(source, amountUnits) {
    return act(source, async () => {
      const state = states.get(source.repo);
      const signer = await getSigner();
      const result = await fundSiblingAllocation({ source, signer, ethers, asset: state.config.assets.USDC, amountUnits,
        onStep: text => setStatus(source, text) });
      setStatus(source, `✅ ${result.amountText} added to ${source.fundSlug}.`, 'success');
    });
  }

  function renderSource(source) {
    const block = blocks.get(source.repo);
    const state = states.get(source.repo);
    const status = block.querySelector('.sibling-payroll-status');
    const keep = status ? [status.textContent, status.dataset.kind] : ['', ''];
    block.replaceChildren();
    const head = element(doc, 'div', 'sibling-payroll-head');
    head.append(element(doc, 'h4', '', `${source.icon} ${source.label} repo payroll`), infoTip(doc, SETTLE_TIP, `About ${source.label} payroll`));
    block.append(head);
    const ownerReady = canPay() && !isBusy();
    if (state?.error) {
      block.append(element(doc, 'p', 'sibling-payroll-fund', `⚠️ ${state.error}`));
    } else if (!state) {
      block.append(element(doc, 'p', 'sibling-payroll-fund', '⏳ Loading…'));
    } else {
      const { fund, config, rows } = state;
      const summary = siblingPayrollSummary(state);
      const usdc = config.assets.USDC;
      const fundLine = element(doc, 'p', 'sibling-payroll-fund');
      fundLine.append(`🏦 ${fund.slug} · `, fund.exists
        ? `${fund.active ? '' : 'inactive · '}${format(fund.balances.USDC || 0n, usdc, 'USDC')}`
        : 'not opened yet');
      const shortUsdc = summary.shortfall.USDC;
      if (shortUsdc) fundLine.append(element(doc, 'span', 'sibling-payroll-short', ` · needs ${format(shortUsdc, usdc, 'USDC')} more`));
      block.append(fundLine);
      if (shortUsdc && ownerReady && (fund.active || !fund.exists)) {
        const button = element(doc, 'button', 'sibling-payroll-btn',
          fund.exists ? `➕ Add ${format(shortUsdc, usdc, 'USDC')}` : `🌱 Open fund + add ${format(shortUsdc, usdc, 'USDC')}`);
        button.type = 'button';
        button.addEventListener('click', () => topUp(source, shortUsdc));
        block.append(button);
      }
      const visible = rows.filter(row => !row.paid);
      const paidCount = rows.length - visible.length;
      if (!visible.length) block.append(element(doc, 'p', 'sibling-payroll-empty', `✨ No pending ${source.label} payouts.`));
      const list = element(doc, 'ul', 'sibling-payroll-rows');
      for (const row of visible) {
        const item = element(doc, 'li', 'sibling-payroll-row');
        const who = element(doc, 'span', 'sibling-payroll-who', `@${row.entry.contributorGithub} · ${entryRole(row.entry)}`);
        const amount = element(doc, 'strong', 'sibling-payroll-amount', row.units === null ? String(row.entry.amount) : format(row.units, row.asset, row.currency));
        item.append(who, amount, link(doc, `https://github.com/${row.entry.issueRef.replace('#', '/issues/')}`, row.entry.issueRef));
        const rowStatus = siblingRowStatus(row, fund);
        if (rowStatus === 'ready' && ownerReady && !summary.shortfall[row.currency]) {
          const button = element(doc, 'button', 'sibling-payroll-btn', '💸 Pay');
          button.type = 'button';
          button.addEventListener('click', () => pay(source, [row]));
          item.append(button);
        } else {
          item.append(element(doc, 'span', 'sibling-payroll-note', rowStatus === 'home' ? `↩︎ ${row.problem}`
            : rowStatus === 'fund-missing' ? '🌱 Open the fund first' : rowStatus === 'fund-inactive' ? '⏸ Fund inactive'
              : summary.shortfall[row.currency] ? '🏦 Add funds first' : '🔒 Owner wallet on Base'));
        }
        list.append(item);
      }
      if (visible.length) block.append(list);
      const payable = summary.ready;
      if (payable.length > 1 && ownerReady && fund.exists && fund.active && !Object.keys(summary.shortfall).length) {
        const groups = groupSiblingRows(payable).length;
        const button = element(doc, 'button', 'sibling-payroll-btn sibling-payroll-all',
          `💸 Pay all ${payable.length} (${groups} wallet confirmation${groups === 1 ? '' : 's'})`);
        button.type = 'button';
        button.addEventListener('click', () => pay(source, payable));
        block.append(button);
      }
      if (paidCount) block.append(element(doc, 'p', 'sibling-payroll-note', `✅ ${paidCount} paid on-chain · waiting for the ${source.label} ledger.`));
    }
    const statusLine = element(doc, 'p', 'sibling-payroll-status', keep[0]);
    statusLine.setAttribute('role', 'status');
    statusLine.dataset.kind = keep[1] || '';
    block.append(statusLine);
    for (const payment of payments.get(source.repo) || []) block.append(settleNote(doc, source, payment));
  }

  function render() {
    for (const source of sources) {
      if (!blocks.has(source.repo)) {
        const block = element(doc, 'section', 'sibling-payroll');
        block.dataset.repo = source.repo;
        root.append(block);
        blocks.set(source.repo, block);
      }
      renderSource(source);
    }
  }

  async function refresh(only) {
    await Promise.all(sources.filter(source => !only || source === only).map(async source => {
      try {
        states.set(source.repo, await loadSiblingPayroll({ source, ethers, provider: readProvider(), fetchImpl }));
      } catch (error) {
        states.set(source.repo, { error: `${source.label} payroll unavailable: ${error.message}` });
      }
    }));
    render();
  }

  render();
  return { refresh, render };
}
