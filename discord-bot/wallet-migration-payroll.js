import { id, parseUnits } from 'ethers';
import { createHash } from 'node:crypto';
import { repositoryQueueView } from '../js/repository-payroll-identity.mjs';
import { repositoryWorkReferenceText } from '../js/repository-payroll-status.mjs';
import { validateRadioReceipt } from '../js/radio-payroll.mjs';

const same = (left, right) => typeof left === 'string' && typeof right === 'string' && left.toLowerCase() === right.toLowerCase();
const wallet = address => /^0x[0-9a-f]{40}$/i.test(address || '') && !/^0x0{40}$/i.test(address);
const digest = value => createHash('sha256').update(value).digest('hex');
const item = (key, label, ok, evidence) => ({ key: `payroll:${key}`, label, status: ok ? 'done' : 'blocked', evidence });

// Reuse the pilot's existing per-address invitation query; never export access.json.
export async function readDBuskerMigrationAccess({ serviceUrl, siteOrigin, oldWallet, newWallet, fetchImpl = fetch }) {
  const base = new URL(serviceUrl);
  if (base.protocol !== 'https:' || base.username || base.password || base.search || base.hash) throw new Error('Invalid DBusker service URL');
  const json = async (path, options) => {
    const response = await fetchImpl(new URL(path, base), { cache: 'no-store', redirect: 'error',
      signal: AbortSignal.timeout(6000), ...options });
    if (!response.ok) throw new Error('DBusker invitation verification unavailable');
    return response.json();
  };
  const [health, old, target] = await Promise.all([json('/health'), ...[oldWallet, newWallet].map(address =>
    json('/invitation', { method: 'POST', headers: { origin: siteOrigin, 'content-type': 'application/json' },
      body: JSON.stringify({ address, chainId: 8453 }) }))]);
  if (typeof old?.invited !== 'boolean' || typeof target?.invited !== 'boolean') throw new Error('Invalid DBusker invitation evidence');
  return { profileIdentityAuthority: health.profileIdentityAuthority, competing: old.invited && target.invited };
}

// Trusted, read-only adapters. No allocation preparation, reconciliation,
// signature, shared-router approval or DBusker roster export on this path.
export function createPayrollMigrationReader({ config, repoJson, getWeeklyPayflow, getPaymentLedger,
  completedWorkReference, getDBuskerAccess, identityUrl }) {
  return async function readPayrollMigration(oldWallet, newWallet, blockTag, knownKeys = []) {
    try {
      if (!wallet(oldWallet) || !wallet(newWallet) || same(oldWallet, newWallet) || config?.chainId !== 8453 ||
          !wallet(config.routerAddress) || !Number.isSafeInteger(blockTag) || blockTag < 0) throw new Error('Invalid Base payroll context');
      const [queue, registry, weekly, ledger, agent] = await Promise.all([
        repoJson('payroll-queue.json', { refresh: true }), repoJson('contributor-accounts.json', { refresh: true }),
        getWeeklyPayflow(), getPaymentLedger(), Promise.resolve().then(() => getDBuskerAccess({ oldWallet, newWallet })).catch(() => null),
      ]);
      if (!Array.isArray(registry?.contributors) || !Array.isArray(registry.invitedParticipants) ||
          !Array.isArray(queue?.pending) || !Array.isArray(queue.settled) ||
          !Array.isArray(weekly?.allocations) || weekly.allocationsReady !== true || weekly.backupPending || weekly.lastError || weekly.historyNeedsRecovery ||
          weekly.chainId !== 8453 || !same(weekly.routerAddress, config.routerAddress) ||
          !Array.isArray(ledger?.entries) || ledger.chainId !== 8453 || !same(ledger.routerAddress, config.routerAddress)) {
        throw new Error('Payroll queue, registrations, published allocations or Base ledger unavailable');
      }
      const items = [];
      for (const hold of weekly.migrationHolds || []) {
        if (hold.wallets.some(w => same(w, oldWallet))) items.push(item(`hold:${hold.week}:${hold.category}`, `${hold.week} · ${hold.category}`, false,
          'Weekly preparation is held until the authoritative report or song split is reconciled. The profile link does not authorize a new payee.'));
      }
      const routed = identityUrl && agent?.profileIdentityAuthority === digest(identityUrl) && agent.competing === false;
      items.push({ ...item('dbusker', 'DBusker invitations', routed, routed
        ? 'DBusker checks this worker’s identity on invitation and session access.'
        : agent?.competing ? 'Competing invitation records require steward review before linking profiles.'
          : 'Verify DBusker uses this worker’s identity endpoint before linking profiles.'), ...(!routed && { blocksLink: true }) });

      const all = [...registry.contributors, ...registry.invitedParticipants];
      const assigned = all.filter(row => [row.walletAddress, ...(row.previousWalletAddresses || [])]
        .some(value => same(value, oldWallet)));
      const targets = all.filter(row => [row.walletAddress, ...(row.previousWalletAddresses || [])]
        .some(value => same(value, newWallet)));
      const conflict = assigned.length > 1 || targets.length > 1 || targets.some(row => !assigned.includes(row));
      const elevated = [...assigned, ...targets].some(row => /^(?:owner|admin|minter)$/i.test(row.role));
      if (conflict || elevated) {
        items.push({ ...item('registry-boundary', 'Contributor registration conflict', false,
          elevated ? 'An elevated role cannot transfer with this profile.' : 'The destination has a separate registration. Do not merge contributor accounts.'), blocksLink: true });
        return { items };
      }

      const proofFor = async (ref, expected) => {
        const complete = await completedWorkReference(ref, blockTag);
        if (typeof complete !== 'boolean') throw new Error('Invalid payroll router completion response');
        const payments = ledger.entries.filter(row => same(row.workReference, ref));
        if (!complete) return { unpaid: payments.length === 0 };
        const proof = payments.length === 1 && payments[0];
        if (!proof || proof.verification !== 'verified' || !Number.isSafeInteger(proof.blockNumber) || proof.blockNumber > blockTag ||
            !/^0x[0-9a-f]{64}$/i.test(proof.txHash) || proof.chainId !== 8453 || !same(proof.routerAddress, config.routerAddress) ||
            !same(proof.fundId, expected.fundId) || !same(proof.repositoryIdHash, id('TheJollyLaMa/DecentBusking')) ||
            !same(proof.asset, expected.asset) || !same(proof.contributorIdHash, expected.contributorIdHash) ||
            String(proof.amountUnits) !== expected.amountUnits || !expected.recipients.some(value => same(value, proof.recipient)) ||
            (expected.txHash && !same(expected.txHash, proof.txHash)) ||
            (expected.metadataHash && !same(proof.metadataHash, expected.metadataHash))) return {};
        return { proof };
      };
      for (const [section, rows] of [['pending', queue.pending], ['settled', queue.settled]]) {
        for (const row of rows) {
          if (!wallet(row?.contributor) || !row.issueRef || !row.contributorGithub) throw new Error('Malformed repository payroll entry');
          const currency = String(row.currency || 'ETH').toUpperCase();
          const handle = row.contributorGithub.toLowerCase();
          if (![row.contributor, row.queuedContributor].some(address => same(address, oldWallet)) &&
              !assigned.some(account => account.github?.toLowerCase() === handle)) continue;
          const label = `${row.issueRef} · @${row.contributorGithub} · ${row.amount} ${currency}`;
          const ref = id(repositoryWorkReferenceText(row));
          // A changed identity, amount or fund is not the same obligation.
          const key = `repo:${ref}:${digest(JSON.stringify([String(row.amount), row.fund || '', (row.queuedContributor || row.contributor).toLowerCase()]))}`;
          if (currency === 'ETH') {
            items.push(item(key, label, section === 'settled', section === 'settled'
              ? `Historical ledger record retained at ${row.contributor}; not a Base transfer.`
              : 'Legacy ETH ledger is unresolved. Review the original payment; do not requeue on Base.'));
            continue;
          }
          const account = registry.contributors.find(row => row.github?.toLowerCase() === handle);
          const asset = config.assets[currency];
          if (!asset || !account || row.fund !== config.fundSlug) throw new Error('Invalid repository payroll asset, fund or registration');
          const { contributor: current, routeNeedsReview } = repositoryQueueView(row, registry);
          const { unpaid, proof } = await proofFor(ref, { fundId: id(row.fund), asset: asset.address,
            contributorIdHash: id(row.contributorGithub), amountUnits: parseUnits(String(row.amount), asset.decimals).toString(),
            recipients: section === 'settled' ? [row.contributor] : [row.contributor, current],
            txHash: section === 'settled' ? row.txHash : null });
          const future = section === 'pending' && unpaid && same(newWallet, current) && !routeNeedsReview;
          items.push(item(key, label, proof || future, proof
            ? `Paid to ${proof.recipient} in ${proof.txHash}. Original reference retained.`
            : future ? `Unpaid; new preparations use registered wallet ${current}. Work reference unchanged.`
              : unpaid && section === 'pending' && routeNeedsReview ? 'Check all original owner wallet prompts and pending transactions. Confirm no broadcast or a final revert before approving this reference for rerouting.'
                : unpaid && section === 'pending' ? 'Unpaid; the steward must update the registration, preserving the original wallet in previousWalletAddresses.'
                : 'Confirm the original payment against its exact recipient, amount and reference; do not prepare another.'));
        }
      }
      const manual = config.legacyRadioInventory;
      const sealed = manual?.sealed === true && Array.isArray(manual.receipts);
      if (!sealed) items.push(item('legacy-radio-inventory', 'Legacy weekly payroll backups', false,
        'The steward must inventory the original UTC allocation backups. Unpublished browser receipts cannot be inferred from Base.'));
      const manualKeys = new Set();
      for (const saved of manual?.receipts || []) {
        const a = saved?.allocation;
        if (!/^\d{4}-W\d{2}$/.test(a?.week || '') || !/^ipfs:\/\/[^/\s]+$/.test(saved.metadataUri || '') ||
            manualKeys.has(`${a.week}:${a.category}`)) throw new Error('Invalid or conflicting legacy radio payroll backups');
        validateRadioReceipt(a, { routerAddress: config.routerAddress, assetAddress: config.assets.USDC.address, funds: config.radioFunds });
        manualKeys.add(`${a.week}:${a.category}`);
      }
      for (const saved of [...(manual?.receipts || []), ...weekly.allocations]) {
        const a = saved?.allocation;
        if (!Array.isArray(a?.entries) || !a.week || !a.category || !a.fundSlug || !wallet(a.assetAddress) ||
            id(JSON.stringify(a)) !== saved.metadataHash) throw new Error('Invalid frozen weekly payroll receipt');
        for (const entry of a.entries) {
          if (!wallet(entry?.wallet) || !entry.workReferenceText) throw new Error('Invalid frozen payee');
          if (!same(entry.wallet, oldWallet)) continue;
          const ref = id(entry.workReferenceText);
          const { proof } = await proofFor(ref, { fundId: id(a.fundSlug), asset: a.assetAddress,
            contributorIdHash: id(`radio-artist:${oldWallet.toLowerCase()}`), amountUnits: String(entry.amountUnits),
            recipients: [oldWallet], metadataHash: saved.metadataHash });
          items.push(item(`frozen:${ref}:${saved.metadataHash}`, `${a.week} · ${a.category}`, !!proof, proof
            ? `Original frozen share paid to ${proof.recipient} in ${proof.txHash}.`
            : `Uncleared frozen receipt ${saved.metadataUri} binds ${entry.amountUnits} units to ${entry.wallet}. Settle or reconcile that receipt; never recreate it.`));
        }
      }
      const keys = new Set(items.map(item => item.key));
      if (keys.size !== items.length) throw new Error('Duplicate payroll obligation');
      for (const key of knownKeys) if (/^payroll:(repo|frozen):/.test(key) && !keys.has(key)) {
        items.push({ key, label: 'Previously observed payroll obligation', status: 'blocked',
          evidence: 'The original payroll row is missing or changed. Recover its authoritative record and proof.' });
      }
      if (!items.some(row => /^payroll:(repo|frozen):/.test(row.key))) items.push(item('records', 'Repository & published weekly payroll', true,
        'No matching entries in the repository queue or inventoried allocations.'));
      return { items };
    } catch (error) {
      return { error: error?.message || 'Payroll migration evidence unavailable' };
    }
  };
}
