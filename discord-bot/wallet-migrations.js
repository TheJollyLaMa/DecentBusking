import { verifyMessage } from 'ethers';
import { randomBytes } from 'node:crypto';
import { buildWalletMigrationMessage, evaluateWalletMigration, migrationSightings, migrationWallet, nftKey } from '../js/wallet-migration-data.mjs';

const NONCE = /^[a-zA-Z0-9-]{16,80}$/;

/**
 * Worker-side wallet migration records and the old→new forwarding map.
 * Persisted through the same Pinata checkpoint store as creator profiles; history is never rewritten.
 * `readers` supply evidence: holdings(owner), discord(address), contributors(), splits(oldWallet, knownSplits).
 */
export function createWalletMigrations({ restore, save, ownerWallet = '', readers = {}, now = () => Date.now(),
  verify = verifyMessage, evidenceTtlMs = 20_000 }) {
  let ready = false;
  let migrations = {};
  let task = Promise.resolve();
  const consumed = new Map();
  const evidenceCache = new Map();
  const admin = String(ownerWallet || '').toLowerCase();
  const iso = () => new Date(now()).toISOString();
  const requireReady = () => { if (!ready) throw new Error('Wallet migrations are restoring; retry shortly'); };
  const serialize = operation => {
    const result = task.then(operation);
    task = result.catch(() => {});
    return result;
  };
  const persist = async next => {
    for (const [key, expiry] of consumed) if (expiry < now()) consumed.delete(key);
    const uri = await save({ schemaVersion: 1, migrations: next, nonces: Object.fromEntries(consumed) });
    if (typeof uri !== 'string' || !uri.startsWith('ipfs://')) throw new Error('Wallet migration checkpoint did not confirm');
    migrations = next;
  };
  const active = record => record && !record.cancelledAt;
  const forwarding = () => Object.values(migrations).filter(record => active(record) && record.identity?.forwardedAt);
  const resolveWallet = address => forwarding().find(record => record.oldWallet === String(address || '').toLowerCase())?.newWallet ||
    String(address || '').toLowerCase();
  const linkedWallets = address => {
    const target = String(address || '').toLowerCase();
    return forwarding().filter(record => record.newWallet === target).map(record => record.oldWallet);
  };
  const walletsInUse = (oldWallet, newWallet) => Object.values(migrations).some(record =>
    active(record) && record.ownership?.accept &&
    [record.oldWallet, record.newWallet].some(wallet => wallet === oldWallet || wallet === newWallet));
  const findFor = address => {
    const wallet = String(address || '').toLowerCase();
    const records = Object.values(migrations).filter(record => active(record) && (record.oldWallet === wallet || record.newWallet === wallet));
    return records.sort((a, b) => (a.completedAt ? 1 : 0) - (b.completedAt ? 1 : 0) || b.createdAt.localeCompare(a.createdAt))[0] || null;
  };
  const authorize = (body, origin, action, { signer, oldWallet, newWallet, migrationId = '', detail = '' }) => {
    if (body.action !== action || typeof body.nonce !== 'string' || !NONCE.test(body.nonce) ||
        !Number.isFinite(Date.parse(body.issuedAt)) || Math.abs(now() - Date.parse(body.issuedAt)) > 300_000 ||
        typeof body.signature !== 'string') throw new Error('Invalid or expired wallet migration authorization');
    for (const [key, expiry] of consumed) if (expiry < now()) consumed.delete(key);
    const message = buildWalletMigrationMessage({ action, oldWallet, newWallet, migrationId, origin,
      nonce: body.nonce, issuedAt: body.issuedAt, detail });
    let recovered = '';
    try { recovered = verify(message, body.signature).toLowerCase(); } catch { recovered = ''; }
    if (recovered !== signer) throw new Error('Wallet migration signature does not match the required wallet');
    const key = `${signer}:${body.nonce}`;
    if (consumed.has(key)) throw new Error('Wallet migration authorization already used');
    consumed.set(key, now() + 300_000);
    return { signer, verifiedAt: iso() };
  };
  const settle = async promise => {
    try { return await promise; } catch (error) { return { error: error?.message || String(error) }; }
  };
  async function readEvidence(record, { refresh = false } = {}) {
    if (!record.ownership?.accept) return {};
    const key = record.id;
    const cached = evidenceCache.get(key);
    if (cached && cached.expiresAt > now() && (!refresh || cached.expiresAt - now() > evidenceTtlMs - 2000)) return cached.evidence;
    const missing = name => Promise.resolve({ error: `${name} reader is not configured` });
    const [old, fresh, discordOld, discordNew, contributors, splits] = await Promise.all([
      settle(readers.holdings ? readers.holdings(record.oldWallet) : missing('NFT ownership')),
      settle(readers.holdings ? readers.holdings(record.newWallet) : missing('NFT ownership')),
      settle(readers.discord ? readers.discord(record.oldWallet) : missing('Discord')),
      settle(readers.discord ? readers.discord(record.newWallet) : missing('Discord')),
      settle(readers.contributors ? readers.contributors() : missing('Contributor registry')),
      settle(readers.splits ? readers.splits(record.oldWallet, record.seen?.splits || {}) : missing('Song split')),
    ]);
    const holdingsError = old?.error || fresh?.error;
    const discordError = discordOld?.error || discordNew?.error;
    const evidence = {
      adminWallet: admin,
      holdings: holdingsError ? { error: holdingsError } : { old: old.tokens || [], new: fresh.tokens || [], readAt: iso() },
      discord: discordError ? { error: discordError } : { old: discordOld.discord || null, new: discordNew.discord || null },
      contributors,
      splits: splits?.error ? splits : { items: splits?.items || [] },
    };
    evidenceCache.set(key, { evidence, expiresAt: now() + evidenceTtlMs });
    return evidence;
  }
  async function view(record, options) {
    if (!record) return { migration: null, status: null };
    if (record.completedAt && record.finalStatus) return { migration: publicRecord(record), status: structuredClone(record.finalStatus) };
    const evidence = await readEvidence(record, options);
    const latest = migrations[record.id];
    if (!active(latest)) return { migration: null, status: null };
    return { migration: publicRecord(latest), status: evaluateWalletMigration(latest, evidence) };
  }
  const publicRecord = record => {
    const { id, oldWallet, newWallet, identity, completedAt, cancelledAt, summary } = record;
    return structuredClone({ id, oldWallet, newWallet, identity, completedAt, cancelledAt, summary });
  };
  const requireRecord = id => {
    const record = migrations[String(id || '')];
    if (!active(record)) throw new Error('Wallet migration not found');
    return record;
  };

  return {
    initialize: () => serialize(async () => {
      if (ready) return;
      const snapshot = await restore();
      if (snapshot && (snapshot.schemaVersion !== 1 || !snapshot.migrations || typeof snapshot.migrations !== 'object' ||
          Array.isArray(snapshot.migrations))) throw new Error('Invalid wallet migration checkpoint');
      migrations = snapshot?.migrations || {};
      for (const [key, expiry] of Object.entries(snapshot?.nonces || {})) if (Number.isFinite(expiry) && expiry > now()) consumed.set(key, expiry);
      ready = true;
    }),
    resolveWallet: address => (ready ? resolveWallet(address) : String(address || '').toLowerCase()),
    linkedWallets: address => (ready ? linkedWallets(address) : []),
    forwardedTo: address => {
      if (!ready) return null;
      const wallet = String(address || '').toLowerCase();
      const resolved = resolveWallet(wallet);
      return resolved !== wallet ? resolved : null;
    },
    aliases() {
      requireReady();
      return Object.fromEntries(forwarding().map(record => [record.oldWallet, record.newWallet]));
    },
    async get({ address, id, refresh = false } = {}) {
      requireReady();
      const record = id ? migrations[String(id)] : findFor(migrationWallet(address));
      return view(active(record) ? record : null, { refresh });
    },
    execute: (body, origin) => serialize(async () => {
      requireReady();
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
        const record = { id, oldWallet, newWallet, createdAt: iso(), updatedAt: iso(), ownership: { intent: proof },
          identity: {}, acks: {}, seen: {}, events: [{ at: iso(), action: 'intent', by: oldWallet }] };
        await persist({ ...next, [id]: record });
        return { migration: publicRecord(record), status: evaluateWalletMigration(record, {}) };
      }
      const record = requireRecord(body?.migrationId);
      const { oldWallet, newWallet, id } = record;
      const base = { oldWallet, newWallet, migrationId: id };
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
        evidence = await readEvidence(next, { refresh: true });
        if (!evidence.holdings || evidence.holdings.error) throw new Error('Cannot record starting NFT balances; retry acceptance once Base reads are available');
        if (!evidence.discord || evidence.discord.error) throw new Error('Cannot record the starting Discord link; retry acceptance once profiles are available');
      } else if (action === 'move-identity') {
        if (!record.ownership?.accept) throw new Error('Prove both wallets before moving your identity');
        if (record.identity?.forwardedAt) return view(record);
        const proof = authorize(body, origin, 'move-identity', { ...base, signer: newWallet });
        evidence = await readEvidence(record, { refresh: true });
        const status = evaluateWalletMigration(record, evidence);
        if (status.steps.find(step => step.id === 'nfts')?.status !== 'done') {
          throw new Error('Resolve the NFT checklist before moving your identity');
        }
        next = { ...record, identity: { forwardedAt: proof.verifiedAt, signedBy: newWallet } };
      } else if (action === 'keep-nft') {
        if (!record.ownership?.accept) throw new Error('Prove both wallets first');
        // One signature covers every NFT left unchecked in the picker.
        const tokens = Array.isArray(body.tokens) ? body.tokens : [{ contract: body.contract, tokenId: body.tokenId }];
        if (tokens.length > 200 || tokens.some(token => !token || typeof token !== 'object')) throw new Error('Invalid NFT list');
        const keys = [...new Set(tokens.map(nftKey))].sort();
        if (!keys.length || keys.length > 200 || keys.some(key => !/^nft:0x[0-9a-f]{40}:\d{1,10}$/.test(key))) throw new Error('Invalid NFT');
        const signer = String(body.signer || '').toLowerCase() === newWallet ? newWallet : oldWallet;
        authorize(body, origin, 'keep-nft', { ...base, signer, detail: keys.join(',') });
        evidence = await readEvidence(record, { refresh: true });
        const held = new Set((evidence.holdings?.old || []).map(nftKey));
        if (keys.some(key => !held.has(key))) throw new Error('Only NFTs currently held by the old wallet can be kept');
        const ack = { by: signer, at: iso(), choice: 'keep-old' };
        next = { ...record, acks: { ...record.acks, ...Object.fromEntries(keys.map(key => [key, ack])) } };
      } else if (action === 'admin-keep') {
        if (!admin) throw new Error('Steward wallet is not configured');
        const key = String(body.itemKey || '');
        if (!/^identity:[\w:#./@-]{1,160}$/.test(key) || key === 'identity:forwarding') throw new Error('Invalid steward item');
        authorize(body, origin, 'admin-keep', { ...base, signer: admin, detail: key });
        evidence = await readEvidence(record, { refresh: true });
        const item = evaluateWalletMigration(record, evidence)?.steps.find(step => step.id === 'identity')?.items.find(entry => entry.key === key);
        if (!item?.admin || item.status !== 'needs-admin') throw new Error('No matching steward item is waiting for review');
        next = { ...record, acks: { ...record.acks, [key]: { by: admin, at: iso(), choice: 'keep-old' } } };
      } else if (action === 'cancel') {
        if (record.identity?.forwardedAt) throw new Error('Forwarding is already active; contact the steward before making further changes');
        const signer = String(body.signer || '').toLowerCase() === newWallet ? newWallet : oldWallet;
        authorize(body, origin, 'cancel', { ...base, signer });
        next = { ...record, cancelledAt: iso() };
      } else if (action === 'complete') {
        evidence = await readEvidence(record, { refresh: true });
        const latest = { ...record, seen: migrationSightings(record, evidence) };
        const status = evaluateWalletMigration(latest, evidence);
        if (!status.complete) throw new Error(`Not complete yet: ${status.steps.filter(step => step.status !== 'done').map(step => step.title).join(', ')}`);
        if (record.completedAt) return { migration: publicRecord(record), status };
        next = { ...latest, completedAt: iso(), summary: status.summary, finalStatus: status };
      } else {
        throw new Error('Unknown wallet migration action');
      }
      next = { ...next, updatedAt: iso(), events: [...(record.events || []), { at: iso(), action,
        by: action === 'admin-keep' ? admin : action === 'complete' ? 'worker' : action === 'accept' || action === 'move-identity' ? newWallet : oldWallet,
        ...(body.itemKey || body.tokenId || body.tokens ? { detail: body.itemKey ||
          (Array.isArray(body.tokens) ? `${body.tokens.length} NFTs kept` : `${body.contract}:${body.tokenId}`) } : {}) }].slice(-200) };
      evidenceCache.delete(id);
      // Already inside the serialized task: fold sightings in directly rather than through remember().
      evidence ||= next.cancelledAt ? {} : await readEvidence(next, { refresh: true });
      if (next.ownership?.accept && !next.cancelledAt) next = { ...next, seen: migrationSightings(next, evidence) };
      await persist({ ...migrations, [id]: next });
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
export async function readCollectionHoldings({ Contract, provider, collections, owner, nameOf = () => '', describe = null, batch = 250 }) {
  const tokens = [];
  for (const address of collections) {
    const nft = new Contract(address, COLLECTION_ABI, provider);
    const next = Number(await nft.nextTokenId());
    if (!Number.isSafeInteger(next) || next < 0 || next > 100_000) throw new Error('Invalid NFT token range');
    for (let start = 0; start < next; start += batch) {
      const ids = Array.from({ length: Math.min(batch, next - start) }, (_, offset) => start + offset);
      const balances = await nft.balanceOfBatch(ids.map(() => owner), ids);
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
