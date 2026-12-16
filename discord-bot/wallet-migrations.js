import { verifyMessage } from 'ethers';
import { randomBytes } from 'node:crypto';
import { buildMigrationAdminQueueMessage, buildWalletMigrationMessage, evaluateWalletMigration, migrationSightings, migrationWallet, nftKey } from '../js/wallet-migration-data.mjs';
import { normalizeCreatorProfile } from '../js/creator-profile-data.mjs';

const NONCE = /^[a-zA-Z0-9-]{16,80}$/;
const validDate = value => typeof value === 'string' && Number.isFinite(Date.parse(value));
const object = value => value && typeof value === 'object' && !Array.isArray(value);
const PROFILE_CHECKS = ['referrals', 'payroll', 'obligations'];
const invalidItems = result => !Array.isArray(result?.items) || result.items.some(item =>
  !item?.key || !item.label || !item.evidence || !['blocked', 'done'].includes(item.status));

function validateSnapshot(snapshot, admin) {
  if (snapshot?.schemaVersion !== 2 || !Number.isSafeInteger(snapshot.revision) || snapshot.revision < 0 ||
      !object(snapshot.migrations) || !object(snapshot.nonces) ||
      Object.entries(snapshot.nonces).some(([key, expiresAt]) => !/^0x[0-9a-f]{40}:[\w-]{16,80}$/.test(key) ||
        !Number.isSafeInteger(expiresAt))) throw new Error('Invalid wallet migration journal');
  const reserved = new Set();
  for (const [id, r] of Object.entries(snapshot.migrations)) {
    const proof = (p, signer) => p?.signer === signer && validDate(p.verifiedAt);
    if (r?.profileConsent !== 1 || r?.id !== id || !/^[a-f0-9]{20}$/.test(id) || migrationWallet(r.oldWallet) !== r.oldWallet ||
        migrationWallet(r.newWallet) !== r.newWallet || r.oldWallet === r.newWallet ||
        [r.oldWallet, r.newWallet].includes(admin) || !validDate(r.createdAt) || !validDate(r.updatedAt) ||
        !object(r.identity) || !object(r.seen) || !object(r.acks) || !Array.isArray(r.events) ||
        !proof(r.ownership?.intent, r.oldWallet) ||
        (r.ownership.accept && (!proof(r.ownership.accept, r.newWallet) || !validDate(r.baseline?.capturedAt) ||
          !Number.isSafeInteger(r.baseline?.blockNumber) || r.baseline.blockNumber < 0 ||
          !object(r.seen.nfts) || !object(r.seen.contributors) || !object(r.seen.splits))) ||
        (r.identity.forwardedAt && (!r.ownership.accept || r.cancelledAt || !validDate(r.identity.forwardedAt) ||
          r.identity.signedBy !== r.newWallet || !object(r.profileSnapshot))) ||
        (r.handedOffAt && (!r.identity.forwardedAt || !validDate(r.handedOffAt) || !proof(r.ownership.complete, r.newWallet))) ||
        (r.completedAt && (!r.identity.forwardedAt || !validDate(r.completedAt) || !proof(r.ownership.complete, r.newWallet) ||
          !Number.isSafeInteger(r.completedBlock) || r.completedBlock < r.baseline.blockNumber ||
          r.finalStatus?.complete !== true || !object(r.summary)))) throw new Error('Invalid wallet migration record');
    if (r.ownership.accept && !r.cancelledAt) {
      for (const wallet of [r.oldWallet, r.newWallet]) {
        if (reserved.has(wallet)) throw new Error('Conflicting accepted wallet migration records');
        reserved.add(wallet);
      }
    }
  }
}

export function createWalletMigrations({ store, ownerWallet = '', readers = {}, now = () => Date.now(),
  verify = verifyMessage, evidenceTtlMs = 20_000 }) {
  let ready = false;
  let journalRevision = -1;
  let migrations = {};
  let task = Promise.resolve();
  let consumed = new Map();
  const evidenceCache = new Map();
  const identityCheckedAt = new Map();
  const admin = String(ownerWallet || '').toLowerCase();
  const iso = () => new Date(now()).toISOString();
  const requireReady = () => {
    if (!ready) throw new Error('Wallet migrations are restoring; retry shortly');
  };
  const readJournal = () => {
    const snapshot = store.read();
    if (snapshot.revision < journalRevision) throw new Error('Wallet migration journal rolled back; stop and reconcile');
    if (snapshot.revision !== journalRevision) validateSnapshot(snapshot, admin);
    return snapshot;
  };
  const refreshJournal = () => {
    const snapshot = readJournal();
    if (snapshot.revision !== journalRevision) {
      migrations = snapshot.migrations;
      journalRevision = snapshot.revision;
      evidenceCache.clear();
      for (const id of identityCheckedAt.keys()) {
        const record = migrations[id];
        if (!record || record.cancelledAt || record.completedAt || record.identity.forwardedAt && !record.handedOffAt) identityCheckedAt.delete(id);
      }
    }
    consumed = new Map(Object.entries(snapshot.nonces).filter(([, expiry]) => expiry > now()));
  };
  const serialize = operation => {
    const result = task.then(operation);
    task = result.catch(() => {});
    return result;
  };
  const persist = next => {
    for (const [key, expiry] of consumed) if (expiry < now()) consumed.delete(key);
    const value = { schemaVersion: 2, revision: journalRevision + 1, migrations: next, nonces: Object.fromEntries(consumed) };
    validateSnapshot(value, admin);
    store.commit(value, journalRevision);
    migrations = next;
    journalRevision = value.revision;
  };
  const active = record => record && !record.cancelledAt;
  const forwarding = records => Object.values(records).filter(record => active(record) && record.identity?.forwardedAt);
  const forwardFor = address => forwarding(readJournal().migrations)
    .find(record => record.oldWallet === String(address || '').toLowerCase());
  const payoutWallet = address => {
    const record = forwardFor(address);
    return record?.completedAt ? record.newWallet : String(address || '').toLowerCase();
  };
  const linkedFor = address => forwarding(readJournal().migrations)
    .filter(record => record.newWallet === String(address || '').toLowerCase());
  const walletsInUse = (oldWallet, newWallet) => Object.values(migrations).some(record =>
    active(record) && record.ownership?.accept &&
    [record.oldWallet, record.newWallet].some(wallet => wallet === oldWallet || wallet === newWallet));
  const findFor = (address, recordsById) => {
    const wallet = String(address || '').toLowerCase();
    const records = Object.values(recordsById).filter(record => active(record) && (record.oldWallet === wallet || record.newWallet === wallet));
    return records.sort((a, b) => (a.completedAt ? 1 : 0) - (b.completedAt ? 1 : 0) || b.createdAt.localeCompare(a.createdAt))[0] || null;
  };
  const authorize = (body, origin, action, { signer, oldWallet, newWallet, migrationId = '', detail = '' }) => {
    const issuedAt = Date.parse(body.issuedAt);
    if (body.action !== action || typeof body.nonce !== 'string' || !NONCE.test(body.nonce) ||
        !Number.isFinite(issuedAt) || Math.abs(now() - issuedAt) >= 300_000 ||
        typeof body.signature !== 'string') throw new Error('Invalid or expired wallet migration authorization');
    for (const [key, expiry] of consumed) if (expiry < now()) consumed.delete(key);
    const message = buildWalletMigrationMessage({ action, oldWallet, newWallet, migrationId, origin,
      nonce: body.nonce, issuedAt: body.issuedAt, detail });
    let recovered = '';
    try { recovered = verify(message, body.signature).toLowerCase(); } catch { recovered = ''; }
    if (recovered !== signer) throw new Error('Wallet migration signature does not match the required wallet');
    const key = `${signer}:${body.nonce}`;
    if (consumed.has(key)) throw new Error('Wallet migration authorization already used');
    consumed.set(key, issuedAt + 300_000);
    return { signer, verifiedAt: iso() };
  };
  const settle = async promise => {
    try { return await promise; } catch (error) { return { error: error?.message || String(error) }; }
  };
  async function readEvidence(record, { refresh = false, finalized = false } = {}) {
    if (!record.ownership?.accept) return {};
    const key = record.id;
    const cached = evidenceCache.get(key);
    if (!finalized && cached?.updatedAt === record.updatedAt && cached.expiresAt > now() &&
        (!refresh || cached.expiresAt - now() > evidenceTtlMs - 2000)) return cached.evidence;
    const missing = name => Promise.resolve({ error: `${name} reader is not configured` });
    const blockTag = await readers.blockTag?.({ finalized });
    if (!Number.isSafeInteger(blockTag) || blockTag < 0) throw new Error('Base block unavailable');
    const [old, fresh, contributors, splits, ...checks] = await Promise.all([
      settle(readers.holdings ? readers.holdings(record.oldWallet, blockTag) : missing('NFT ownership')),
      settle(readers.holdings ? readers.holdings(record.newWallet, blockTag) : missing('NFT ownership')),
      settle(readers.contributors ? readers.contributors({ refresh: finalized || refresh }) : missing('Contributor registry')),
      settle(readers.splits ? readers.splits(record.oldWallet, record.seen?.splits || {}, blockTag) : missing('Song split')),
      ...PROFILE_CHECKS.map(name => settle(Promise.resolve().then(() => readers[name]
        ? readers[name](record.oldWallet, record.newWallet, blockTag, record.seen?.payrollKeys || []) : missing(name)))),
    ]);
    const holdingsError = old?.error || fresh?.error;
    const onOld = new Set((old?.tokens || []).map(nftKey));
    const departed = Object.values(record.seen?.nfts || {}).filter(token => !onOld.has(nftKey(token)));
    const royalties = await settle((async () => {
      const tokens = [...(old?.tokens || []), ...departed];
      const items = {};
      for (let start = 0; start < tokens.length; start += 20) {
        await Promise.all(tokens.slice(start, start + 20).map(async token => {
          const royalty = await readers.royalty(token, blockTag);
          if (!/^0x[0-9a-f]{40}$/.test(royalty?.receiver) || !Number.isInteger(royalty.bps) ||
              royalty.bps < 0 || royalty.bps > 10000) throw new Error('Invalid royalty evidence');
          items[nftKey(token)] = royalty;
        }));
      }
      return { items };
    })());
    const transfers = !holdingsError && departed.length ? await settle(Promise.resolve().then(() => readers.transfers
      ? readers.transfers({ oldWallet: record.oldWallet, newWallet: record.newWallet,
        fromBlock: record.baseline.blockNumber + 1, blockTag, tokens: departed }) : missing('NFT transfers'))) : {};
    // Sample the worker's local Discord links just before recording evidence, not before waiting on RPC.
    const [discordOld, discordNew] = await Promise.all([record.oldWallet, record.newWallet]
      .map(wallet => settle(readers.discord ? readers.discord(wallet) : missing('Discord'))));
    const discordError = discordOld?.error || discordNew?.error ||
      (!Object.hasOwn(discordOld || {}, 'discord') || !Object.hasOwn(discordNew || {}, 'discord') ? 'Invalid Discord evidence' : '');
    const evidence = {
      blockTag,
      adminWallet: admin,
      royalties,
      holdings: holdingsError || !object(transfers) || transfers.error || !Array.isArray(old?.tokens) || !Array.isArray(fresh?.tokens)
        ? { error: holdingsError || transfers?.error || 'Invalid NFT ownership evidence' }
        : { old: old.tokens, new: fresh.tokens, transfers, readAt: iso() },
      discord: discordError ? { error: discordError } : { old: discordOld.discord || null, new: discordNew.discord || null },
      contributors: Array.isArray(contributors?.contributors) && Array.isArray(contributors?.invitedParticipants)
        ? contributors : { error: contributors?.error || 'Invalid contributor registry' },
      splits: Array.isArray(splits?.items) ? splits : { error: splits?.error || 'Invalid DJuke evidence' },
      profileChecks: Object.fromEntries(PROFILE_CHECKS.map((name, i) => [name, checks[i]?.error || invalidItems(checks[i])
        ? { error: checks[i]?.error || `Invalid ${name} evidence` } : checks[i]])),
    };
    if (!finalized) evidenceCache.set(key, { updatedAt: record.updatedAt, evidence, expiresAt: now() + evidenceTtlMs });
    return evidence;
  }
  async function view(record, options) {
    if (!record) return { migration: null, status: null };
    if (record.completedAt && record.finalStatus) return { migration: publicRecord(record), status: structuredClone(record.finalStatus) };
    const evidence = await readEvidence(record, options);
    return { migration: publicRecord(record), status: evaluateWalletMigration(record, evidence) };
  }
  const publicRecord = record => {
    const { id, oldWallet, newWallet, identity, handedOffAt, completedAt, cancelledAt, summary } = record;
    return structuredClone({ id, oldWallet, newWallet, identity, handedOffAt, completedAt, cancelledAt, summary });
  };
  // Completion after a signed hand-off needs no further signature: the worker finishes once finalized Base evidence agrees.
  const finalize = (record, evidence) => {
    if (!record.handedOffAt || record.completedAt || evidence.blockTag < record.baseline.blockNumber) return null;
    const latest = { ...record, seen: migrationSightings(record, evidence) };
    const status = evaluateWalletMigration(latest, evidence);
    if (!status.complete) return null;
    const at = iso();
    return { next: { ...latest, updatedAt: at, completedAt: at, completedBlock: evidence.blockTag, summary: status.summary, finalStatus: status,
      events: [...record.events, { at, action: 'complete', by: 'worker' }].slice(-200) }, status };
  };
  const adminView = async record => {
    const result = await view(record, {});
    return { ...result, displayName: String(record.profileSnapshot?.displayName || '').slice(0, 80) };
  };
  const requireRecord = id => {
    const record = typeof id === 'string' && /^[a-f0-9]{20}$/.test(id) && migrations[id];
    if (!active(record)) throw new Error('Wallet migration not found');
    return record;
  };

  return {
    initialize: () => serialize(async () => {
      if (ready) return;
      refreshJournal();
      ready = true;
    }),
    resolveWallet(address) {
      requireReady();
      return payoutWallet(address);
    },
    profileIdentity(address) {
      requireReady();
      const wallet = migrationWallet(address);
      const record = forwarding(readJournal().migrations).find(r => r.oldWallet === wallet || r.newWallet === wallet);
      return record ? { originWallet: record.oldWallet, currentWallet: record.newWallet, wallets: [record.oldWallet, record.newWallet] }
        : { originWallet: wallet, currentWallet: wallet, wallets: [wallet] };
    },
    linkedWallets(address) { requireReady(); return linkedFor(address).map(record => record.oldWallet); },
    linkedProfile(address) { requireReady(); return structuredClone(linkedFor(address)[0]?.profileSnapshot || {}); },
    forwardedTo(address) { requireReady(); return forwardFor(address)?.newWallet || null; },
    aliases() { requireReady(); return Object.fromEntries(forwarding(readJournal().migrations).map(record => [record.oldWallet, record.newWallet])); },
    // Same rule as resolveWallet, read once for a whole catalog: only completed migrations receive payments.
    payees() { requireReady(); return Object.fromEntries(forwarding(readJournal().migrations)
      .filter(record => record.completedAt).map(record => [record.oldWallet, record.newWallet])); },
    awaitingAdmin: () => ready ? Object.values(readJournal().migrations)
      .filter(record => active(record) && record.handedOffAt && !record.completedAt).length : 0,
    adminQueue: async (body, origin) => {
      requireReady();
      const issuedAt = Date.parse(body?.issuedAt);
      // A read-only listing: the signature may be reused for ten minutes so the panel can refresh without new prompts.
      if (!admin || typeof body?.signature !== 'string' || !Number.isFinite(issuedAt) || now() - issuedAt >= 600_000 ||
          issuedAt - now() > 60_000) throw new Error('Invalid or expired admin queue authorization');
      let recovered = '';
      try { recovered = verify(buildMigrationAdminQueueMessage({ admin, origin, issuedAt: body.issuedAt }), body.signature).toLowerCase(); }
      catch { recovered = ''; }
      if (recovered !== admin) throw new Error('Only the configured admin wallet can view the migration queue');
      const { migrations: records } = readJournal();
      const recent = now() - 7 * 86_400_000;
      const listed = Object.values(records).filter(record => active(record) && record.ownership?.accept &&
        (!record.completedAt || Date.parse(record.completedAt) > recent))
        .sort((a, b) => (b.handedOffAt && !b.completedAt ? 1 : 0) - (a.handedOffAt && !a.completedAt ? 1 : 0) ||
          b.updatedAt.localeCompare(a.updatedAt)).slice(0, 50);
      return { migrations: await Promise.all(listed.map(adminView)) };
    },
    get: async ({ address, id, refresh = false } = {}) => {
      requireReady();
      const { migrations: records, revision } = readJournal();
      const record = id && /^[a-f0-9]{20}$/.test(id) ? records[id] : id ? null : findFor(migrationWallet(address), records);
      const result = await view(active(record) ? record : null, { refresh });
      if (readJournal().revision !== revision) throw new Error('Wallet migration changed while reading; refresh and retry');
      return result;
    },
    execute: (body, origin) => serialize(async () => {
      requireReady();
      refreshJournal();
      const action = String(body?.action || '');
      if (action === 'intent') {
        const oldWallet = migrationWallet(body.oldWallet), newWallet = migrationWallet(body.newWallet);
        if (oldWallet === newWallet) throw new Error('The new wallet must differ from the old wallet');
        if (admin && [oldWallet, newWallet].includes(admin)) throw new Error('The configured admin wallet requires a separate role rotation');
        if (walletsInUse(oldWallet, newWallet)) {
          throw new Error('One of these wallets is already part of an active migration');
        }
        const proof = authorize(body, origin, 'intent', { signer: oldWallet, oldWallet, newWallet });
        const id = randomBytes(10).toString('hex');
        // An unaccepted intent from the same old wallet is replaced, so a mistyped new wallet is recoverable.
        const next = Object.fromEntries(Object.entries(migrations).filter(([, record]) =>
          !(record.oldWallet === oldWallet && !record.ownership?.accept)));
        const record = { id, oldWallet, newWallet, profileConsent: 1, createdAt: iso(), updatedAt: iso(), ownership: { intent: proof },
          identity: {}, acks: {}, seen: {}, events: [{ at: iso(), action: 'intent', by: oldWallet }] };
        persist({ ...next, [id]: record });
        return { migration: publicRecord(record), status: evaluateWalletMigration(record, {}) };
      }
      const record = requireRecord(body?.migrationId);
      const { oldWallet, newWallet, id } = record;
      const base = { oldWallet, newWallet, migrationId: id };
      if (action === 'check-identity') {
        // The journal holds both wallet approvals and any signed hand-off. This request only checks whether agreed work is ready.
        if (!record.ownership.accept || record.completedAt || record.identity.forwardedAt && !record.handedOffAt) return view(record);
        if (now() - (identityCheckedAt.get(id) ?? -Infinity) < evidenceTtlMs) return view(record);
        identityCheckedAt.set(id, now());
        const evidence = await readEvidence(record, { finalized: true });
        if (record.identity.forwardedAt) {
          const done = finalize(record, evidence);
          if (!done) return view(record);
          persist({ ...migrations, [id]: done.next });
          identityCheckedAt.delete(id);
          evidenceCache.delete(id);
          return { migration: publicRecord(done.next), status: done.status };
        }
        if (evidence.blockTag < record.baseline.blockNumber ||
            ['payroll', 'referrals'].some(name => evidence.profileChecks[name].error ||
              evidence.profileChecks[name].items.some(item => item.blocksLink && item.status !== 'done')) ||
            evaluateWalletMigration(record, evidence).steps.find(step => step.id === 'nfts')?.status !== 'done') {
          return view(record);
        }
        const source = await readers.profile(oldWallet);
        const profileSnapshot = { ...normalizeCreatorProfile(source), watchlist: source.watchlist || [],
          playlists: source.playlists || [], musicianCare: source.musicianCare || { version: 1, entries: [] } };
        const at = iso();
        const next = { ...record, updatedAt: at, profileSnapshot, identity: { forwardedAt: at, signedBy: newWallet },
          seen: migrationSightings(record, evidence),
          events: [...record.events, { at, action: 'link-profile', by: 'worker' }].slice(-200) };
        persist({ ...migrations, [id]: next });
        identityCheckedAt.delete(id);
        evidenceCache.delete(id);
        return { migration: publicRecord(next), status: evaluateWalletMigration(next, evidence) };
      }
      if (record.completedAt && record.finalStatus) {
        if (action === 'complete') return view(record);
        throw new Error('This migration is complete and cannot be changed');
      }
      let next;
      let evidence;
      if (action === 'accept') {
        if (record.ownership?.accept) return view(record);
        if (walletsInUse(oldWallet, newWallet)) throw new Error('One of these wallets has already accepted another migration');
        const proof = authorize(body, origin, 'accept', { ...base, signer: newWallet });
        next = { ...record, ownership: { ...record.ownership, accept: proof } };
        evidence = await readEvidence(next, { finalized: true });
        const unavailable = ['holdings', 'royalties', 'discord', 'contributors', 'splits'].filter(key => !evidence[key] || evidence[key].error);
        unavailable.push(...PROFILE_CHECKS.filter(key => evidence.profileChecks[key].error));
        if (unavailable.length) {
          // Reader errors can carry provider URLs, so the reason goes to the worker log, not the caller.
          console.warn('[wallet-migrations] baseline unavailable:', unavailable.map(key =>
            `${key}: ${String((evidence[key] ?? evidence.profileChecks[key])?.error || 'missing').replace(/https?:\/\/\S+/g, '<url>').slice(0, 240)}`).join(' | '));
          throw new Error(`Cannot record migration baseline: ${unavailable.join(', ')} unavailable`);
        }
        const conflict = Object.values(evidence.profileChecks).flatMap(check => check.items).find(item => item.blocksLink && item.status !== 'done');
        if (conflict) throw new Error(`Cannot link these profiles: ${conflict.evidence}`);
        next.baseline = { blockNumber: evidence.blockTag, capturedAt: iso() };
      } else if (action === 'keep-nft') {
        if (!record.ownership?.accept) throw new Error('Prove both wallets first');
        // One signature covers every NFT left unchecked in the picker.
        const tokens = Array.isArray(body.tokens) ? body.tokens : [{ contract: body.contract, tokenId: body.tokenId }];
        if (tokens.length > 200 || tokens.some(token => !token || typeof token !== 'object')) throw new Error('Invalid NFT list');
        const keys = [...new Set(tokens.map(nftKey))].sort();
        if (!keys.length || keys.length > 200 || keys.some(key => !/^nft:0x[0-9a-f]{40}:\d{1,10}$/.test(key))) throw new Error('Invalid NFT');
        const signer = String(body.signer || '').toLowerCase() === newWallet ? newWallet : oldWallet;
        authorize(body, origin, 'keep-nft', { ...base, signer, detail: keys.join(',') });
        evidence = await readEvidence(record, { finalized: true });
        const held = new Set((evidence.holdings?.old || []).map(nftKey));
        if (keys.some(key => !held.has(key))) throw new Error('Only NFTs currently held by the old wallet can be kept');
        const ack = { by: signer, at: iso(), choice: 'keep-old' };
        next = { ...record, acks: { ...record.acks, ...Object.fromEntries(keys.map(key => [key, ack])) } };
      } else if (action === 'admin-keep') {
        if (!admin) throw new Error('Steward wallet is not configured');
        const key = String(body.itemKey || '');
        if (!/^identity:split:[\w:#./@-]{1,150}$/.test(key)) throw new Error('Only a DJuke split exception can be recorded');
        authorize(body, origin, 'admin-keep', { ...base, signer: admin, detail: key });
        evidence = await readEvidence(record, { finalized: true });
        const item = evaluateWalletMigration(record, evidence)?.steps.find(step => step.id === 'identity')?.items.find(entry => entry.key === key);
        if (!item?.admin || item.status !== 'needs-admin') throw new Error('No matching steward item is waiting for review');
        next = { ...record, acks: { ...record.acks, [key]: { by: admin, at: iso(), choice: 'keep-old' } } };
        const done = finalize(next, evidence);
        if (done) next = { ...done.next, events: record.events };
      } else if (action === 'cancel') {
        if (record.identity?.forwardedAt) throw new Error('Forwarding is already active; contact the steward before making further changes');
        const signer = String(body.signer || '').toLowerCase() === newWallet ? newWallet : oldWallet;
        authorize(body, origin, 'cancel', { ...base, signer });
        next = { ...record, cancelledAt: iso() };
      } else if (action === 'complete') {
        if (!record.baseline || !record.identity.forwardedAt) throw new Error('Prove both wallets and link profile history first');
        const proof = authorize(body, origin, 'complete', { ...base, signer: newWallet });
        evidence = await readEvidence(record, { finalized: true });
        if (evidence.blockTag < record.baseline.blockNumber) throw new Error('Finalized Base evidence is older than the migration baseline');
        const latest = { ...record, seen: migrationSightings(record, evidence) };
        const status = evaluateWalletMigration(latest, evidence);
        if (!status.complete && !status.awaitingAdmin) {
          throw new Error(`Not complete yet: ${status.steps.filter(step => !['done', 'awaiting-admin'].includes(step.status)).map(step => step.title).join(', ')}`);
        }
        next = { ...latest, handedOffAt: record.handedOffAt || iso(), ownership: { ...record.ownership, complete: record.ownership.complete || proof },
          ...(status.complete ? { completedAt: iso(), completedBlock: evidence.blockTag, summary: status.summary, finalStatus: status } : {}) };
      } else {
        throw new Error('Unknown wallet migration action');
      }
      next = { ...next, updatedAt: iso(), events: [...(record.events || []), { at: iso(), action,
        by: action === 'admin-keep' ? admin : ['complete', 'accept'].includes(action) ? newWallet : oldWallet,
        ...(body.itemKey || body.tokenId || body.tokens ? { detail: body.itemKey ||
          (Array.isArray(body.tokens) ? `${body.tokens.length} NFTs kept` : `${body.contract}:${body.tokenId}`) } : {}) },
        ...(action === 'admin-keep' && next.completedAt ? [{ at: iso(), action: 'complete', by: 'worker' }] : [])].slice(-200) };
      evidenceCache.delete(id);
      // Already inside the serialized task: fold sightings in directly rather than through remember().
      evidence ||= next.cancelledAt ? {} : await readEvidence(next, { finalized: true });
      if (next.ownership?.accept && !next.cancelledAt) next = { ...next, seen: migrationSightings(next, evidence) };
      persist({ ...migrations, [id]: next });
      if (next.cancelledAt) identityCheckedAt.delete(id);
      return { migration: publicRecord(next), status: evaluateWalletMigration(next, evidence) };
    }),
  };
}

const COLLECTION_ABI = ['function nextTokenId() view returns(uint256)',
  'function balanceOfBatch(address[] accounts,uint256[] ids) view returns(uint256[])'];

/**
 * Every ERC-1155 token an owner holds in the given DecentNFT collections (token IDs are sequential, not enumerable per owner).
 * `describe(contract, tokenId)` may return { name, image } from token metadata so the list matches what wallets display.
 */
export async function readCollectionHoldings({ Contract, provider, collections, owner, blockTag, nameOf = () => '', describe = null, batch = 250 }) {
  const tokens = [];
  for (const address of collections) {
    const nft = new Contract(address, COLLECTION_ABI, provider);
    const next = Number(await nft.nextTokenId({ blockTag }));
    if (!Number.isSafeInteger(next) || next < 0 || next > 100_000) throw new Error('Invalid NFT token range');
    for (let start = 0; start < next; start += batch) {
      const ids = Array.from({ length: Math.min(batch, next - start) }, (_, offset) => start + offset);
      const balances = await nft.balanceOfBatch(ids.map(() => owner), ids, { blockTag });
      ids.forEach((id, index) => {
        const balance = BigInt(balances[index]);
        if (balance > 0n) tokens.push({ contract: address.toLowerCase(), tokenId: String(id), balance: balance.toString(),
          name: nameOf(address.toLowerCase(), String(id)) || '' });
      });
    }
  }
  if (describe) await Promise.all(tokens.map(async token => {
    const meta = await describe(token.contract, token.tokenId).catch(() => null);
    if (meta?.name) token.name = String(meta.name).slice(0, 120);
    if (/^https:\/\//.test(meta?.image || '')) token.image = meta.image;
  }));
  return { tokens };
}
