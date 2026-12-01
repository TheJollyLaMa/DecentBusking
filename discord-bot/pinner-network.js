import { randomBytes, randomInt } from 'node:crypto';
import { id, verifyMessage } from 'ethers';
import { currentPayrollPeriod, payrollPeriodFromKey, newYorkDay, newYorkDayPeriod } from '../js/payroll-week.mjs';
import { BASE_USDC_ADDRESS } from '../js/settlement-funds.mjs';
import { allocatePinnerRewards, buildPinnerCommandMessage, buildPinnerReceipt, PINNER_FUND, PINNER_POLICY,
  pinnerWeekStats, validatePinnerCheckpoint } from '../js/pinner-rewards.mjs';
import { normalizePinnerPeerId, normalizePinnerAddresses, normalizePinnerRelayAddresses } from './pinner-probe.js';
import { checkpointContentCid } from './checkpoint-mirror.js';

const statusAt = (pinner, at) => pinner.statusEvents.filter(event => Date.parse(event.at) <= at).at(-1)?.status || 'pending';

const BUSKING_LABELS = Object.freeze({ verifier: 'Discord membership verifier', member: 'Discord member',
  identity: 'Discord identity', content: 'music' });

export function createPinnerNetwork({ restore, save, upload, router, ownerWallet, getManifest,
  verifyMember, probe, getClosingBalance, app = 'decentbusking', weeklyRewards = true, labels = BUSKING_LABELS,
  now = () => Date.now(), choose = randomInt }) {
  const routerAddress = String(router.target).toLowerCase();
  if (!/^0x[0-9a-f]{40}$/.test(routerAddress) || !/^0x[0-9a-fA-F]{40}$/.test(ownerWallet || '') ||
    weeklyRewards && typeof getClosingBalance !== 'function') throw new Error('Pinner rewards require the configured owner, router and closing-balance verifier');
  labels = { ...BUSKING_LABELS, ...labels };
  let state, ready = false, task = Promise.resolve(), lastError = '', lastCheckedAt = null;
  let paidReferences = new Set();
  let fund = { balanceUnits: '0', reservedUnits: '0', availableUnits: '0', exists: false, active: false };
  const serialize = operation => {
    const result = task.then(operation);
    task = result.catch(() => {});
    return result;
  };
  const requireReady = () => { if (!ready) throw new Error('Pinner rewards are restoring'); };
  const persist = async next => {
    next = { ...next, revision: next.revision + 1,
      nonces: next.nonces.filter(nonce => nonce.expiresAt > now()) };
    validatePinnerCheckpoint(next);
    const uri = await save(next);
    if (!/^ipfs:\/\/[^/\s]+$/.test(uri || '')) throw new Error('Pinner reward checkpoint did not confirm');
    state = next;
  };
  const pendingUnits = async () => {
    let units = 0n;
    const paid = new Set();
    for (const record of state.receipts) {
      for (const entry of record.allocation.entries) {
        if (!await router.completedWorkReferences(id(entry.workReferenceText))) units += BigInt(entry.amountUnits);
        else paid.add(entry.workReferenceText);
      }
    }
    paidReferences = paid;
    return units;
  };
  const refreshFund = async () => {
    if (Number((await router.runner.getNetwork()).chainId) !== 8453) throw new Error('Pinner rewards require Base');
    const definition = await router.funds(id(PINNER_FUND));
    const exists = Boolean(definition.exists ?? definition[2]);
    const active = Boolean(definition.active ?? definition[1]);
    const approved = await router.approvedAssets(BASE_USDC_ADDRESS);
    const balance = exists ? await router.fundBalances(id(PINNER_FUND), BASE_USDC_ADDRESS) : 0n;
    const reserved = await pendingUnits();
    fund = { exists, active, assetApproved: approved, balanceUnits: balance.toString(),
      reservedUnits: reserved.toString(), availableUnits: (balance > reserved ? balance - reserved : 0n).toString(),
      warning: !exists || !active ? 'The pinner fund must be created and active before awards are prepared'
        : !approved ? 'Base USDC must be approved' : balance < reserved ? 'Unpaid awards exceed the fund balance; replenish before settlement'
          : balance === reserved ? 'No unreserved USDC is available' : '' };
  };
  const publish = async (value, name) => {
    const json = JSON.stringify(value);
    const uri = await upload(Buffer.from(json), name, 'application/json');
    if (!/^ipfs:\/\/[^/\s]+$/.test(uri || '')) throw new Error('Pinner evidence did not receive an immutable IPFS URI');
    return { uri, hash: id(json) };
  };
  async function closeWeeks() {
    for (let count = 0; count < 12; count++) {
      const period = currentPayrollPeriod(Date.parse(state.nextWeekStartAt));
      const cutoff = Date.parse(period.endAt);
      if (cutoff > now()) return;
      const checks = state.checks.filter(check => Date.parse(check.at) >= Date.parse(period.startAt) && Date.parse(check.at) < cutoff);
      const pinners = state.pinners.filter(pinner => statusAt(pinner, cutoff - 1) === 'active')
        .map(pinner => pinnerWeekStats(checks, pinner.wallet, period));
      const closing = fund.exists && fund.active && fund.assetApproved
        ? await getClosingBalance({ report: period, fundSlug: PINNER_FUND, allocations: state.receipts }) : 0n;
      const available = BigInt(fund.availableUnits);
      const budgetUnits = closing < available ? closing : available;
      const evidence = await publish({ schema: 'pinner-checks/v1', ...period, checks }, `${period.week}-pinner-checks.json`);
      const allocation = buildPinnerReceipt({ week: period.week, budgetUnits, pinners, routerAddress,
        checksUri: evidence.uri, checksHash: evidence.hash, generatedAt: new Date(now()).toISOString() });
      const metadata = await publish(allocation, `${period.week}-pinner-rewards.json`);
      await persist({ ...state, nextWeekStartAt: period.endAt,
        checks: state.checks.filter(check => Date.parse(check.at) >= cutoff),
        receipts: [...state.receipts, { allocation, metadataUri: metadata.uri, metadataHash: metadata.hash }] });
      await refreshFund();
    }
  }
  // Without weekly pool rewards no receipts advance the week cursor; archived campaign days keep closed-week evidence.
  async function pruneClosedWeeks() {
    const startAt = Date.parse(currentPayrollPeriod(now()).startAt);
    const checks = state.checks.filter(check => Date.parse(check.at) >= startAt);
    if (checks.length !== state.checks.length) await persist({ ...state, checks });
  }
  async function update() {
    requireReady();
    if (weeklyRewards) await refreshFund();
    await archiveCampaignDays();
    if (weeklyRewards) await closeWeeks();
    else await pruneClosedWeeks();
    const due = state.pinners.find(pinner => statusAt(pinner, now()) === 'active' && Date.parse(pinner.nextCheckAt) <= now());
    if (due) {
      const manifest = await getManifest();
      if (!Array.isArray(manifest.entries) || !manifest.entries.length) throw new Error('No public content is available for pinner checks');
      const rootCid = manifest.entries[choose(manifest.entries.length)].cid;
      const result = await probe.check({ peerId: due.peerId, rootCid, ownershipCid: due.ownershipCid, peerAddresses: due.peerAddresses });
      if (typeof result.ok !== 'boolean' || !Number.isSafeInteger(result.latencyMs) || result.latencyMs < 0) {
        throw new Error('Invalid independent pinner probe result');
      }
      const at = new Date(now()).toISOString();
      const nextCheckAt = new Date(now() + choose(45 * 60000, 75 * 60000)).toISOString();
      const check = { wallet: due.wallet, memberHash: due.memberHash, at, rootCid, blockCid: result.blockCid || '',
        ok: result.ok, latencyMs: result.latencyMs, ...(result.reason ? { reason: result.reason } : {}) };
      await persist({ ...state, checks: [...state.checks, check],
        pinners: state.pinners.map(pinner => pinner.wallet === due.wallet ? { ...pinner, nextCheckAt } : pinner) });
    }
    lastCheckedAt = new Date(now()).toISOString();
    lastError = '';
    return getState();
  }
  const guarded = operation => serialize(async () => {
    try { return await operation(); }
    catch (error) { lastError = error.message; throw error; }
  });
  async function archiveCampaignDays() {
    const records = new Map((state.campaignDays || []).map(record =>
      [`${record.wallet}:${record.memberHash}:${record.day}`, record]));
    const pending = new Map();
    const today = newYorkDay(now());
    for (const check of state.checks) {
      const day = newYorkDay(Date.parse(check.at));
      if (day >= today || !check.memberHash) continue;
      const key = `${check.wallet}:${check.memberHash}:${day}`;
      if (records.has(key)) continue;
      const record = pending.get(key) || { wallet: check.wallet, memberHash: check.memberHash,
        ...newYorkDayPeriod(day), successfulChecks: 0, failedChecks: 0 };
      record[check.ok ? 'successfulChecks' : 'failedChecks']++;
      pending.set(key, record);
    }
    if (pending.size) await persist({ ...state, campaignDays: [...records.values(), ...pending.values()] });
  }
  function campaignProgress({ wallet, campaignId, startsAt, endsAt, joinedAt, qualifyingDays }) {
    requireReady();
    if (lastError) throw new Error(`Independent pinning evidence is unavailable: ${lastError}`);
    const pinner = state.pinners.find(item => item.wallet === wallet);
    if (!pinner) return { status: 'not-enrolled', qualifyingDays, completedDays: 0, days: [], completedAt: null };
    const lower = Math.max(Date.parse(startsAt), Date.parse(joinedAt));
    const upper = Math.min(Date.parse(endsAt), now());
    const days = (state.campaignDays || []).filter(record => record.wallet === wallet &&
      record.memberHash === pinner.memberHash && Date.parse(record.startAt) >= lower && Date.parse(record.endAt) <= upper)
      .sort((a, b) => a.day.localeCompare(b.day)).map(({ memberHash, wallet: _, ...record }) => ({
        ...record, qualified: record.successfulChecks + record.failedChecks >= 20 &&
          record.successfulChecks * 10000 >= (record.successfulChecks + record.failedChecks) * 9000,
      }));
    const qualifying = days.filter(record => record.qualified);
    return { status: statusAt(pinner, now()), participantKey: id(`${campaignId}:${pinner.memberHash}`),
      qualifyingDays, completedDays: qualifying.length, days,
      completedAt: qualifying.length >= qualifyingDays ? qualifying[qualifyingDays - 1].endAt : null };
  }
  function getState() {
    const period = currentPayrollPeriod(now());
    const participants = (state?.pinners || []).map(pinner => {
      const stats = pinnerWeekStats(state.checks, pinner.wallet, period);
      const total = stats.successfulChecks + stats.failedChecks;
      const age = now() - Date.parse(stats.lastVerifiedAt);
      const qualified = statusAt(pinner, now()) === 'active' && total >= PINNER_POLICY.minimumChecks &&
        stats.successfulChecks * 10000 >= total * PINNER_POLICY.minimumAvailabilityBps && age >= 0 && age <= PINNER_POLICY.staleAfterMs;
      return { wallet: pinner.wallet, peerId: pinner.peerId, status: statusAt(pinner, now()), ...stats, qualified,
        availabilityBps: total ? Math.floor(stats.successfulChecks * 10000 / total) : 0,
        nextCheckAt: pinner.nextCheckAt, lastCheck: state.checks.filter(check => check.wallet === pinner.wallet).at(-1) || null };
    });
    const estimate = allocatePinnerRewards({ fundBalanceUnits: BigInt(fund.availableUnits),
      pinners: participants.filter(pinner => pinner.status === 'active'), ...PINNER_POLICY, now: now() });
    return structuredClone({ ready, rewardStatus: !ready ? 'restoring' : lastError ? 'unavailable' : 'active',
      revision: state?.revision || 0, chainId: 8453, routerAddress, ownerWallet: ownerWallet.toLowerCase(),
      app, features: { nodeDiagnostics: true, weeklyRewards },
      fundSlug: weeklyRewards ? PINNER_FUND : null, policy: { ...PINNER_POLICY }, currentPeriod: period, nextCloseAt: period.endAt,
      startedAt: state?.startedAt, fund, participants: participants.map(pinner => ({ ...pinner,
        estimatedUnits: estimate.eligible.find(entry => entry.wallet === pinner.wallet)?.amountUnits.toString() || '0' })),
      receipts: (state?.receipts || []).map(record => ({ ...record,
        paidWorkReferences: record.allocation.entries.filter(entry => paidReferences.has(entry.workReferenceText))
          .map(entry => entry.workReferenceText) })), lastCheckedAt, lastError });
  }
  function listPinners() {
    requireReady();
    return (state.pinners || []).map(pinner => ({ wallet: pinner.wallet, status: statusAt(pinner, now()),
      activeSince: [...pinner.statusEvents].reverse().find(event => event.status === 'active')?.at || '' }));
  }
  return {
    getState,
    campaignProgress,
    listPinners,
    initialize: () => guarded(async () => {
      if (!ready) {
        await probe.initialize();
        const restored = await restore();
        if (restored) {
          validatePinnerCheckpoint(restored);
          if (restored.routerAddress !== routerAddress) throw new Error('Pinner checkpoint belongs to another router');
          for (const record of restored.receipts) {
            if (id(JSON.stringify(record.allocation)) !== record.metadataHash) throw new Error('Pinner allocation digest mismatch');
          }
          state = restored;
        } else {
          await persist({ schema: 'pinner-network/v1', revision: 0, routerAddress,
            startedAt: new Date(now()).toISOString(), nextWeekStartAt: currentPayrollPeriod(now()).startAt,
            pinners: [], checks: [], receipts: [], nonces: [] });
        }
        ready = true;
      }
      return update();
    }),
    tick: () => guarded(update),
    command: (body, origin) => serialize(async () => {
      requireReady();
      const { action, revision, nonce, issuedAt } = body;
      const address = String(body.address || '').toLowerCase(), wallet = String(body.wallet || '').toLowerCase();
      if (!['enroll', 'approve', 'suspend', 'diagnose'].includes(action) || !/^0x[0-9a-f]{40}$/.test(address) ||
        !/^0x[0-9a-f]{40}$/.test(wallet) || revision !== state.revision ||
        !/^[a-zA-Z0-9-]{16,80}$/.test(nonce || '') || !Number.isFinite(Date.parse(issuedAt || '')) ||
        Math.abs(now() - Date.parse(issuedAt)) > 300000) throw new Error('Invalid, stale or expired pinner authorization; refresh and sign again');
      const peerId = normalizePinnerPeerId(body.peerId);
      const peerAddresses = body.peerAddresses === undefined ? undefined : normalizePinnerAddresses(body.peerAddresses, peerId);
      const message = buildPinnerCommandMessage({ ...body, origin }, app);
      if (verifyMessage(message, body.signature).toLowerCase() !== address) throw new Error('Pinner signature does not match the signing wallet');
      const nonceHash = id(`${address}:${nonce}`);
      if (state.nonces.some(item => item.hash === nonceHash && item.expiresAt > now())) throw new Error('Pinner authorization already used');
      if (['enroll', 'diagnose'].includes(action) ? address !== wallet : address !== ownerWallet.toLowerCase()) throw new Error('Only the pinner may enroll or diagnose; only the owner may approve or suspend');
      const previous = state.pinners.find(pinner => pinner.wallet === wallet);
      if (action === 'diagnose') {
        if (!previous || previous.peerId !== peerId) throw new Error('Pinner registration changed; refresh before diagnosing');
        const currentAddresses = peerAddresses?.length ? peerAddresses : previous.peerAddresses;
        // Setup checks may use a relay introduction plus hole punch; reward checks stay direct-only.
        const relayAddresses = body.peerAddresses === undefined ? [] : normalizePinnerRelayAddresses(body.peerAddresses, peerId);
        const ownershipCheck = await probe.check({ peerId, rootCid: previous.ownershipCid, peerAddresses: currentAddresses, relayAddresses });
        if (typeof ownershipCheck.ok !== 'boolean') throw new Error('Invalid ownership diagnostic result');
        let contentCheck = null;
        if (ownershipCheck.ok) {
          const manifest = await getManifest();
          if (!Array.isArray(manifest.entries) || !manifest.entries.length) throw new Error('No public content is available for pinner checks');
          const rootCid = manifest.entries[choose(manifest.entries.length)].cid;
          contentCheck = await probe.check({ peerId, rootCid, peerAddresses: currentAddresses, relayAddresses,
            relayOnly: ownershipCheck.path === 'hole-punch' });
          if (typeof contentCheck.ok !== 'boolean') throw new Error('Invalid content diagnostic result');
        }
        console.info(`[pinner-rewards] Setup check …${peerId.slice(-6)}: marker ${ownershipCheck.ok ? 'passed' : 'failed'} via ${ownershipCheck.path || 'direct'}` +
          `${contentCheck ? `; ${labels.content} ${contentCheck.ok ? 'passed' : 'failed'} via ${contentCheck.path || 'direct'}` : ''}` +
          `${relayAddresses.length ? ` (${relayAddresses.length} relay route${relayAddresses.length === 1 ? '' : 's'} offered)` : ''}`);
        await persist({ ...state,
          pinners: state.pinners.map(pinner => pinner.wallet === wallet && currentAddresses?.length ? { ...pinner, peerAddresses: currentAddresses } : pinner),
          nonces: [...state.nonces, { hash: nonceHash, expiresAt: now() + 300000 }] });
        return { ...getState(), diagnostics: { ownershipCid: previous.ownershipCid, ownershipCheck, contentCheck } };
      }
      let next, ownership;
      if (action === 'enroll') {
        const memberHash = await verifyMember(wallet);
        if (!/^0x[0-9a-f]{64}$/.test(memberHash || '')) throw new Error(`${labels.verifier} did not confirm a stable identity`);
        if (state.pinners.some(pinner => pinner.wallet !== wallet && pinner.memberHash === memberHash &&
          statusAt(pinner, now()) !== 'suspended')) throw new Error(`This ${labels.member} already has a registered pinner wallet; ask the admin to suspend the old node before changing wallets`);
        if (state.pinners.some(pinner => pinner.wallet !== wallet && pinner.peerId === peerId &&
          statusAt(pinner, now()) !== 'suspended')) throw new Error('This IPFS peer is already registered to another wallet');
        if (!previous && state.pinners.length >= 1000) throw new Error('Pinner registration capacity reached; contact the admin');
        const bytes = randomBytes(64);
        ownership = { cid: await checkpointContentCid(bytes), contentBase64: bytes.toString('base64') };
        next = { wallet, memberHash, peerId, ...(peerAddresses?.length ? { peerAddresses } : {}), ownershipCid: ownership.cid, nextCheckAt: new Date(now()).toISOString(),
          statusEvents: [...(previous?.statusEvents || []), { status: 'pending', at: new Date(now()).toISOString() }] };
      } else {
        if (!previous || previous.peerId !== peerId) throw new Error('Pinner registration changed; refresh before approval');
        if (action === 'approve') {
          if (await verifyMember(wallet) !== previous.memberHash) throw new Error(`${labels.identity} changed; enroll again before approval`);
          const ownershipCheck = await probe.check({ peerId, rootCid: previous.ownershipCid, peerAddresses: previous.peerAddresses });
          if (ownershipCheck.ok !== true) throw new Error(`Node ownership could not be verified: ${ownershipCheck.reason || 'marker unavailable'}. Run Check my setup in My node to distinguish a missing marker from an external connection problem. Do not reset a marker that is already pinned.`);
        }
        next = { ...previous, nextCheckAt: new Date(now()).toISOString(),
          statusEvents: [...previous.statusEvents, { status: action === 'approve' ? 'active' : 'suspended', at: new Date(now()).toISOString() }] };
      }
      await persist({ ...state, pinners: [...state.pinners.filter(pinner => pinner.wallet !== wallet), next],
        nonces: [...state.nonces, { hash: nonceHash, expiresAt: now() + 300000 }] });
      return { ...getState(), ...(ownership ? { ownership } : {}) };
    }),
  };
}
