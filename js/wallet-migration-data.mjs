// Shared by the browser panel and the worker so both sign/verify identical text and judge progress identically.
// Every step is decided only from recorded signatures, worker records and on-chain reads, never from client claims.

export const MIGRATION_STEPS = Object.freeze([
  { id: 'ownership', icon: '🔏', title: 'Prove both wallets', short: 'Prove' },
  { id: 'nfts', icon: '🎴', title: 'Move your NFTs', short: 'NFTs' },
  { id: 'identity', icon: '🪪', title: 'Move profile & access', short: 'Identity' },
  { id: 'discord', icon: '💬', title: 'Relink Discord', short: 'Discord' },
]);

export const MIGRATION_ACTIONS = Object.freeze({
  intent: 'I control the old wallet and ask DecentBusking to move my identity to the new wallet.',
  accept: 'I control the new wallet and accept the identity of the old wallet.',
  'move-identity': 'Link my DecentBusking profile and library history from the old wallet to this new wallet.',
  'keep-nft': 'I am intentionally keeping these NFTs on the old wallet.',
  'admin-keep': 'As steward I reviewed this item and it intentionally stays with the old wallet.',
  cancel: 'Cancel this wallet migration and stop forwarding the old wallet.',
});

const WALLET = /^0x[0-9a-f]{40}$/;

export function migrationWallet(value) {
  const wallet = String(value || '').trim().toLowerCase();
  if (!WALLET.test(wallet) || /^0x0{40}$/.test(wallet)) throw new Error('Enter a valid 0x wallet address');
  return wallet;
}

export function buildWalletMigrationMessage({ action, oldWallet, newWallet, migrationId = '', origin, nonce, issuedAt, detail = '' }) {
  if (!MIGRATION_ACTIONS[action]) throw new Error('Unknown wallet migration action');
  return ['DecentBusking wallet migration', MIGRATION_ACTIONS[action], `Action: ${action}`,
    `Old wallet: ${migrationWallet(oldWallet)}`, `New wallet: ${migrationWallet(newWallet)}`,
    `Migration: ${migrationId || 'new'}`, `Detail: ${String(detail || '-')}`, `Origin: ${origin}`,
    `Nonce: ${nonce}`, `Issued At: ${issuedAt}`, 'No transaction, payment or token approval.'].join('\n');
}

export const nftKey = token => `nft:${String(token.contract).toLowerCase()}:${String(token.tokenId)}`;
const short = wallet => wallet ? `${wallet.slice(0, 6)}…${wallet.slice(-4)}` : '';

function ownership(record) {
  const intent = record.ownership?.intent, accept = record.ownership?.accept;
  const items = [
    { key: 'ownership:old', label: `Old wallet ${short(record.oldWallet)} signed the intent`, status: intent ? 'done' : 'pending',
      evidence: intent ? `Signature verified by the worker ${intent.verifiedAt}` : '' },
    { key: 'ownership:new', label: `New wallet ${short(record.newWallet)} signed acceptance`, status: accept ? 'done' : 'pending',
      evidence: accept ? `Signature verified by the worker ${accept.verifiedAt}` : '' },
  ];
  return { status: intent && accept ? 'done' : 'active', items };
}

function nfts(record, evidence) {
  const read = evidence.holdings;
  if (!read || read.error) return { status: 'unavailable', error: read?.error || 'NFT ownership has not been read yet', items: [] };
  const onOld = new Map(read.old.map(token => [nftKey(token), token]));
  const onNew = new Map(read.new.map(token => [nftKey(token), token]));
  const seen = new Map(Object.entries(record.seen?.nfts || {}));
  for (const [key, token] of onOld) if (!seen.has(key)) seen.set(key, token);
  const items = [...seen].map(([key, token]) => {
    const live = onOld.get(key) || onNew.get(key) || token;
    const label = live.name || token.name || `Token #${token.tokenId}`;
    const base = { key, label, contract: token.contract, tokenId: String(token.tokenId),
      balance: onOld.get(key)?.balance || '0', newBalance: onNew.get(key)?.balance || '0', image: live.image || token.image || '' };
    if (onOld.has(key)) {
      const kept = record.acks?.[key];
      return kept ? { ...base, status: 'kept', evidence: `Kept on the old wallet by its signed choice ${kept.at}` }
        : { ...base, status: 'pending', action: 'transfer', evidence: `On-chain: ${onOld.get(key).balance} still on the old wallet` };
    }
    const gained = BigInt(base.newBalance) - BigInt(token.startingNewBalance || '0');
    return gained >= BigInt(token.startingOldBalance || '1')
      ? { ...base, status: 'done', evidence: `Base balances: ${gained} more on the new wallet than at acceptance` }
      : { ...base, status: 'unavailable', evidence: 'Base balances do not account for all starting copies on the new wallet' };
  });
  return { status: statusOf(items), items, readAt: read.readAt };
}

function registryEntries(registry, wallet) {
  return [...(registry?.contributors || []), ...(registry?.invitedParticipants || [])]
    .filter(entry => String(entry.walletAddress || '').toLowerCase() === wallet);
}

const splitWork = (split, wallet) => ({
  ownsAlbum: split.mainOwner === wallet,
  bps: (split.recipients || []).filter(recipient => recipient.wallet === wallet).reduce((sum, recipient) => sum + recipient.shareBps, 0),
});

function identity(record, evidence) {
  const forwarded = record.identity?.forwardedAt;
  const items = [{ key: 'identity:forwarding', label: 'Profile and library history link to the new wallet',
    status: forwarded ? 'done' : 'pending', action: forwarded ? '' : 'move-identity',
    evidence: forwarded ? `New wallet signed; worker forwarding active since ${forwarded}` : '' }];
  const registry = evidence.contributors;
  if (!registry || registry.error) {
    items.push({ key: 'identity:registry', label: 'Contributor & whitelist registry', status: 'unavailable',
      evidence: registry?.error || 'Contributor registry not read' });
  } else {
    const handles = new Map(Object.entries(record.seen?.contributors || {}));
    for (const entry of registryEntries(registry, record.oldWallet)) {
      const handle = entry.github || entry.displayName || 'invited participant';
      if (!handles.has(handle)) handles.set(handle, { role: entry.role || entry.status || 'contributor' });
    }
    for (const [handle, info] of handles) {
      const key = `identity:registry:${handle}`;
      const entries = [...(registry.contributors || []), ...(registry.invitedParticipants || [])]
        .filter(entry => (entry.github || entry.displayName) === handle);
      const stillOld = entries.some(entry => String(entry.walletAddress || '').toLowerCase() === record.oldWallet);
      const nowNew = entries.some(entry => String(entry.walletAddress || '').toLowerCase() === record.newWallet);
      const ack = record.acks?.[key];
      items.push({ key, label: `Whitelist/contributor entry @${handle} (${info.role})`, admin: true,
        status: !stillOld && nowNew ? 'done' : ack && stillOld ? 'kept' : 'needs-admin',
        evidence: !stillOld && nowNew ? 'contributor-accounts.json now lists the new wallet'
          : ack && stillOld ? `Steward kept it on the old wallet ${ack.at}` : 'Contributor registry needs a steward update to the new wallet' });
    }
  }
  // On-chain DJuke payout splits can't be forwarded at read time; each one needs a split update naming the new wallet.
  const splits = evidence.splits;
  if (!splits || splits.error) {
    items.push({ key: 'identity:splits', label: 'On-chain song & album payout splits', status: 'unavailable',
      evidence: splits?.error || 'Song splits not read' });
  } else {
    const live = new Map(splits.items.map(split => [split.key, split]));
    const known = new Map(Object.entries(record.seen?.splits || {}));
    for (const split of splits.items) if (!known.has(split.key)) {
      known.set(split.key, { ...split, ...splitWork(split, record.oldWallet) });
    }
    for (const [key, info] of known) {
      const current = live.get(key);
      const ack = record.acks?.[key];
      const old = current && splitWork(current, record.oldWallet);
      const fresh = current && splitWork(current, record.newWallet);
      const verified = fresh && !old.ownsAlbum && !old.bps && (!info.ownsAlbum || fresh.ownsAlbum) &&
        (!info.bps || fresh.bps >= info.bps + (info.startingNewBps || 0));
      items.push({ key, kind: 'split', admin: true, label: `${info.kind === 'album' ? 'Album owner & split' : 'Song split'} · ${info.title}`,
        recipients: current?.recipients || [],
        status: verified ? 'done' : ack ? 'kept' : 'needs-admin',
        evidence: verified ? 'Base confirms the matching share or ownership on the new wallet'
          : ack ? `Steward recorded an exception ${ack.at}` : 'The matching share or ownership has not been verified on the new wallet' });
    }
  }
  if (evidence.adminWallet && evidence.adminWallet === record.oldWallet) {
    items.push({ key: 'identity:admin-role', label: 'Site admin role (configuration and contract roles)', admin: true,
      status: record.acks?.['identity:admin-role'] ? 'kept' : 'needs-admin',
      evidence: 'Admin authority never follows a migration automatically; change it in configuration and contracts' });
  }
  return { status: statusOf(items), items };
}

function discord(record, evidence) {
  const read = evidence.discord;
  if (!read || read.error) return { status: 'unavailable', error: read?.error || 'Discord links not read', items: [] };
  const original = record.seen?.discord?.id || read.old?.id;
  const matched = original ? read.new?.id === original : Boolean(read.new);
  const items = [
    { key: 'discord:old', label: `Discord unlinked from old wallet ${short(record.oldWallet)}`, status: read.old ? 'pending' : 'done',
      action: read.old ? 'unlink-old' : '', evidence: read.old ? `Still linked as ${read.old.displayName}` : 'No Discord link on the old wallet' },
    { key: 'discord:new', label: `Discord on new wallet ${short(record.newWallet)}`, status: matched || !original && !read.old ? 'done' : 'pending',
      action: matched || !original && !read.old ? '' : read.new ? 'unlink-new' : 'link-new',
      evidence: matched ? `Linked as ${read.new.displayName}` : read.new ? 'Unlink the different Discord account and relink the original account'
        : !original && !read.old ? 'No Discord link to carry over' : 'Relink the Discord account from the old wallet' },
  ];
  return { status: statusOf(items), items };
}

function statusOf(items) {
  if (items.some(item => item.status === 'unavailable')) return 'unavailable';
  return items.every(item => ['done', 'kept'].includes(item.status)) ? 'done' : 'active';
}

/** Judge every roadmap step from evidence. Steps after ownership stay locked until both signatures are verified. */
export function evaluateWalletMigration(record, evidence = {}) {
  if (!record) return null;
  const first = ownership(record);
  const builders = { nfts, identity, discord };
  const steps = MIGRATION_STEPS.map(step => {
    if (step.id === 'ownership') return { ...step, ...first };
    if (record.cancelledAt) return { ...step, status: 'locked', items: [] };
    return first.status !== 'done' ? { ...step, status: 'locked', items: [] } : { ...step, ...builders[step.id](record, evidence) };
  });
  const complete = !record.cancelledAt && steps.every(step => step.status === 'done');
  const current = steps.find(step => step.status !== 'done')?.id || null;
  return { steps, complete, current,
    summary: complete ? migrationSummary(steps) : null };
}

export function migrationSummary(steps) {
  const items = id => steps.find(step => step.id === id)?.items || [];
  return {
    nftsMoved: items('nfts').filter(item => item.status === 'done' && item.note !== 'left-elsewhere').length,
    nftsKept: items('nfts').filter(item => item.status === 'kept').length,
    identityForwarded: items('identity').some(item => item.key === 'identity:forwarding' && item.status === 'done'),
    registryUpdated: items('identity').filter(item => item.key.startsWith('identity:registry:') && item.status === 'done').length,
    splitsUpdated: items('identity').filter(item => item.kind === 'split' && item.status === 'done').length,
    discordLinked: items('discord').some(item => item.key === 'discord:new' && item.evidence?.startsWith('Linked as ')),
  };
}

/** Item keys the worker should remember so a resolved item stays visible (and verifiable) after it leaves the old wallet. */
export function migrationSightings(record, evidence = {}) {
  const seen = { nfts: { ...(record.seen?.nfts || {}) }, contributors: { ...(record.seen?.contributors || {}) },
    splits: { ...(record.seen?.splits || {}) }, ...(record.seen?.discord ? { discord: record.seen.discord } : {}) };
  if (!seen.discord && evidence.discord?.old?.id) seen.discord = { id: evidence.discord.old.id };
  const newBalances = new Map((evidence.holdings?.new || []).map(token => [nftKey(token), token.balance]));
  for (const token of evidence.holdings?.error ? [] : evidence.holdings?.old || []) {
    const key = nftKey(token);
    seen.nfts[key] ||= { contract: String(token.contract).toLowerCase(), tokenId: String(token.tokenId), name: token.name || '',
      startingOldBalance: String(token.balance), startingNewBalance: String(newBalances.get(key) || '0') };
  }
  if (evidence.contributors && !evidence.contributors.error) {
    for (const entry of registryEntries(evidence.contributors, record.oldWallet)) {
      seen.contributors[entry.github || entry.displayName || 'invited participant'] ||= { role: entry.role || entry.status || 'contributor' };
    }
  }
  for (const split of evidence.splits?.error ? [] : evidence.splits?.items || []) {
    const old = splitWork(split, record.oldWallet);
    if (old.bps || old.ownsAlbum) seen.splits[split.key] ||= {
      title: split.title, kind: split.kind, id: split.id, ...old, startingNewBps: splitWork(split, record.newWallet).bps,
    };
  }
  return seen;
}
