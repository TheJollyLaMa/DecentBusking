#!/usr/bin/env node
'use strict';

// Shared contributor registration for every Decent payroll repository.
// Canonical copy: TheJollyLaMa/DecentBusking scripts/syncSharedContributors.js.
// Keep every copy identical; update this one first.
//
// A contributor the maintainer registers in any listed registry is imported into this
// repository's registry. Local entries are never changed, so per-repo totals, roles and
// wallet migrations stay local. Wallet changes after import remain a manual per-repo edit.

const fs = require('node:fs');
const path = require('node:path');

const SHARED_REGISTRIES = [
  { repo: 'TheJollyLaMa/DecentBusking', path: 'contributor-accounts.json' },
  { repo: 'TheJollyLaMa/DecentCanopy', path: 'contributor-accounts.json' },
  { repo: 'TheJollyLaMa/DecentVoyager', path: 'contributor-accounts.json' },
  { repo: 'TheJollyLaMa/ArtFi', path: 'contributor-accounts.json' },
  { repo: 'TheJollyLaMa/BigNuten_Vanilla', path: 'contributor-accounts.json' },
  { repo: 'TheJollyLaMa/GreenTeaHut_01', path: 'contributor-accounts.json' },
  { repo: 'TheJollyLaMa/DecentPilgrimages', path: 'payroll/contributor-accounts.json' },
];

const DEFAULT_ACCOUNTS_PATH = path.join(__dirname, '..', 'contributor-accounts.json');
const ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;
const GITHUB_RE = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/;
const BOT_LOGINS = new Set(['copilot', 'copilot-swe-agent', 'github-actions', 'dependabot']);
const IDENTITY_FIELDS = new Set(['github', 'displayName', 'role', 'walletAddress', 'previousWalletAddresses', 'payoutMode',
  'whitelisted', 'registeredAt', 'notes', 'referredBy', 'referredByName', 'sharedFrom', 'reviewedPayrollRoutes']);

const loginKey = value => String(value || '').trim().toLowerCase();
const walletKey = value => String(value || '').trim().toLowerCase();

function shareableAccounts(registry) {
  return (registry && Array.isArray(registry.contributors) ? registry.contributors : []).filter(account =>
    account && GITHUB_RE.test(String(account.github || '').trim()) && !BOT_LOGINS.has(loginKey(account.github)) &&
    ADDRESS_RE.test(String(account.walletAddress || '').trim()) &&
    account.whitelisted !== false && account.payoutMode === undefined);
}

// Imported accounts start with the zeroed counters this registry's validators and bots expect.
function zeroCounters(contributors) {
  const counters = {};
  for (const account of contributors) {
    if (!account || !account.walletAddress) continue;
    for (const [field, value] of Object.entries(account)) {
      if (IDENTITY_FIELDS.has(field) || field in counters) continue;
      if (Array.isArray(value)) counters[field] = [];
      else if (typeof value === 'number') counters[field] = 0;
      else if (typeof value === 'string' && /^\d+(\.\d+)?$/.test(value)) counters[field] = '0';
      else if (value && typeof value === 'object') counters[field] = {};
    }
  }
  return counters;
}

function planSharedImports(local, sources, now = new Date().toISOString(), blockedWallets = []) {
  const contributors = Array.isArray(local && local.contributors) ? local.contributors : [];
  const localLogins = new Set(contributors.map(account => loginKey(account && account.github)));
  const localWallets = new Map(contributors.filter(account => account && account.walletAddress)
    .map(account => [walletKey(account.walletAddress), account.github]));
  const blocked = new Set(blockedWallets.map(walletKey));
  const usesWhitelistFlag = contributors.some(account => account && typeof account.whitelisted === 'boolean');
  const counters = zeroCounters(contributors);

  const candidates = new Map();
  for (const source of sources) {
    for (const account of shareableAccounts(source.registry)) {
      const key = loginKey(account.github);
      if (localLogins.has(key)) continue;
      if (!candidates.has(key)) candidates.set(key, []);
      candidates.get(key).push({ repo: source.repo, account });
    }
  }

  const imports = [];
  const conflicts = [];
  for (const [key, found] of candidates) {
    const superseded = new Set(found.flatMap(({ account }) =>
      (Array.isArray(account.previousWalletAddresses) ? account.previousWalletAddresses : []).map(walletKey)));
    const current = [...new Set(found.map(({ account }) => walletKey(account.walletAddress)))]
      .filter(wallet => !superseded.has(wallet));
    const github = found[0].account.github.trim();
    if (current.length !== 1) {
      conflicts.push({ github, reason: 'different wallets in shared registries', repos: found.map(item => item.repo) });
      continue;
    }
    const owner = localWallets.get(current[0]);
    if (owner && loginKey(owner) !== key) {
      conflicts.push({ github, reason: `wallet already registered here to ${owner}`, repos: found.map(item => item.repo) });
      continue;
    }
    if (blocked.has(current[0])) {
      conflicts.push({ github, reason: 'wallet is in this repo\'s blockedPayoutAddresses', repos: found.map(item => item.repo) });
      continue;
    }
    const { repo, account } = found.find(item => walletKey(item.account.walletAddress) === current[0]);
    const entry = {
      github: account.github.trim(),
      displayName: String(account.displayName || account.github).trim(),
      role: 'contributor',
      walletAddress: account.walletAddress.trim(),
      ...counters,
      issuesClosed: [],
      registeredAt: now,
      sharedFrom: repo,
      notes: `Shared registration imported from ${repo}.`,
    };
    if (usesWhitelistFlag) entry.whitelisted = true;
    imports.push(entry);
  }
  return { imports, conflicts };
}

function readBlockedWallets(assetsPath) {
  if (!fs.existsSync(assetsPath)) return [];
  const list = JSON.parse(fs.readFileSync(assetsPath, 'utf8')).blockedPayoutAddresses;
  return (Array.isArray(list) ? list : []).map(item => (item && typeof item === 'object' ? item.address : item)).filter(Boolean);
}

async function fetchRegistry(source, { fetchImpl = globalThis.fetch, token = '', timeoutMs = 15000 } = {}) {
  const url = `https://api.github.com/repos/${source.repo}/contents/${source.path}`;
  const headers = { Accept: 'application/vnd.github.raw+json', 'User-Agent': 'decent-shared-contributors' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const response = await fetchImpl(url, { headers, signal: AbortSignal.timeout(timeoutMs) });
  if (!response.ok) throw new Error(`${source.repo}/${source.path}: HTTP ${response.status}`);
  const registry = JSON.parse(await response.text());
  if (!registry || !Array.isArray(registry.contributors)) throw new Error(`${source.repo}/${source.path}: contributors must be an array`);
  return registry;
}

async function syncSharedContributors({
  accountsPath = DEFAULT_ACCOUNTS_PATH,
  registries = SHARED_REGISTRIES,
  selfRepo = process.env.GITHUB_REPOSITORY || '',
  fetchImpl = globalThis.fetch,
  token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN || '',
  now = new Date().toISOString(),
  dryRun = false,
} = {}) {
  const raw = fs.readFileSync(accountsPath, 'utf8');
  const local = JSON.parse(raw);
  if (!Array.isArray(local.contributors)) throw new Error(`${accountsPath}: contributors must be an array`);

  const remote = registries.filter(source => source.repo.toLowerCase() !== selfRepo.toLowerCase());
  const results = await Promise.allSettled(remote.map(source => fetchRegistry(source, { fetchImpl, token })));
  const failures = results.flatMap((result, index) => result.status === 'rejected'
    ? [`${remote[index].repo}: ${result.reason && result.reason.message || result.reason}`] : []);
  // Fail closed: a missing registry could hide a newer wallet for the same contributor.
  if (failures.length) throw new Error(`Shared contributor registries unavailable; nothing imported.\n  ${failures.join('\n  ')}`);

  const sources = remote.map((source, index) => ({ repo: source.repo, registry: results[index].value }));
  const plan = planSharedImports(local, sources, now, readBlockedWallets(path.join(path.dirname(accountsPath), 'payroll-assets.json')));
  if (plan.imports.length && !dryRun) {
    local.contributors.push(...plan.imports);
    fs.writeFileSync(accountsPath, JSON.stringify(local, null, 2) + (raw.endsWith('\n') ? '\n' : ''));
  }
  return plan;
}

async function main() {
  const args = process.argv.slice(2);
  const pathIndex = args.indexOf('--accounts');
  const plan = await syncSharedContributors({
    accountsPath: pathIndex >= 0 ? path.resolve(args[pathIndex + 1]) : DEFAULT_ACCOUNTS_PATH,
    dryRun: args.includes('--dry-run'),
  });
  const verb = args.includes('--dry-run') ? 'Would import' : 'Imported';
  for (const entry of plan.imports) console.log(`${verb} @${entry.github} from ${entry.sharedFrom}`);
  for (const conflict of plan.conflicts) {
    console.log(`::warning::Skipped @${conflict.github}: ${conflict.reason} (${conflict.repos.join(', ')}). Register them here manually.`);
  }
  if (!plan.imports.length) console.log('Shared contributors already registered here.');
}

if (require.main === module) {
  main().catch(error => {
    console.error(error.message || error);
    process.exit(1);
  });
}

module.exports = { SHARED_REGISTRIES, planSharedImports, fetchRegistry, syncSharedContributors };
