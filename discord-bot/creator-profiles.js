import { randomBytes } from 'node:crypto';
import { verifyMessage } from 'ethers';
import { buildCreatorAuthorizationMessage, discordLinkRevision, buildCreatorWatchlistAuthorizationMessage, buildCreatorPlaylistAuthorizationMessage,
  buildCreatorPlaylistCopyAuthorizationMessage, normalizeCreatorProfile, normalizeCreatorWatchlistEntry, normalizeNamedPlaylist,
  buildMusicianCareAuthorizationMessage, normalizeMusicianCareEntry, normalizeMusicianCareState, musicianCareTotals } from '../js/creator-profile-data.mjs';
import { nftIdentity } from '../js/nft-loader.js';

export function createCreatorProfiles({ restore, save, now = () => Date.now(), linkedWallets = () => [], forwardedTo = () => null,
  linkedProfile = () => ({}) }) {
  let ready = false;
  let profiles = {};
  let playlists = {};
  let task = Promise.resolve();
  const challenges = new Map();
  const consumed = new Map();
  const requireReady = () => { if (!ready) throw new Error('Creator profiles are restoring'); };
  const serialize = operation => {
    const result = task.then(operation);
    task = result.catch(() => {});
    return result;
  };
  const persist = async (next, nextPlaylists = playlists) => {
    const playlistNonces = Object.fromEntries([...consumed].filter(([, expiry]) => expiry > now()));
    const uri = await save({ schemaVersion: 2, profiles: next, playlists: nextPlaylists, playlistNonces });
    if (typeof uri !== 'string' || !uri.startsWith('ipfs://')) throw new Error('Profile checkpoint did not confirm');
    profiles = next;
    playlists = nextPlaylists;
  };
  const watchlistKey = entry => nftIdentity(entry);
  const normalizeWatchlist = entries => entries.map(entry => {
    const normalized = normalizeCreatorWatchlistEntry(entry);
    return { ...normalized, nftId: watchlistKey(normalized), savedAt: typeof entry.savedAt === 'string' ? entry.savedAt : new Date(now()).toISOString() };
  }).filter((entry, index, list) => list.findIndex(candidate => candidate.nftId === entry.nftId) === index);
  const currentWatchlist = address => normalizeWatchlist(profiles[address]?.watchlist || []);
  const currentCare = address => normalizeMusicianCareState(profiles[address]?.musicianCare ?? { version: 1, entries: [] });
  const requireCurrent = address => {
    if (forwardedTo(address)) throw new Error('This profile moved. Sign with its new wallet.');
  };
  const withEditor = playlist => ({ ...playlist, editorWallet: forwardedTo(playlist.maker) || playlist.maker });
  const profileRecord = address => {
    const owned = Object.values(playlists).map(record => latestRevision(record))
      .filter(playlist => playlist?.maker === address).map(withEditor).sort((a, b) => a.name.localeCompare(b.name));
    const saved = Array.isArray(profiles[address]?.playlists) ? profiles[address].playlists : [];
    return { ...profiles[address], watchlist: currentWatchlist(address), madePlaylists: owned, playlists: saved,
      musicianCare: currentCare(address) };
  };
  const resolvedRecord = address => {
    const own = profileRecord(address);
    const linked = linkedWallets(address).filter(wallet => wallet !== address);
    const forward = forwardedTo(address);
    if (!linked.length) return forward ? { ...own, forwardedTo: forward } : own;
    const olds = linked.map(profileRecord);
    const merged = { ...own, linkedWallets: linked };
    const snapshot = linkedProfile(address);
    for (const field of ['displayName', 'bio', 'avatarURI', 'bannerURI']) {
      if (merged[field] === undefined && snapshot[field]) merged[field] = snapshot[field];
    }
    const unique = (items, key) => {
      const seen = new Set();
      return items.filter(item => !seen.has(key(item)) && seen.add(key(item)));
    };
    const inherited = (field, ownItems, key) => profiles[address]?.migratedLibrary?.[field] ? ownItems :
      unique([...ownItems, ...((field === 'musicianCare' ? snapshot.musicianCare?.entries : snapshot[field]) || [])], key);
    merged.watchlist = inherited('watchlist', own.watchlist, item => item.nftId);
    merged.madePlaylists = unique([...own.madePlaylists, ...olds.flatMap(record => record.madePlaylists)], item => item.id);
    merged.playlists = inherited('playlists', own.playlists, item => `${item.id}:${item.revision}`);
    merged.musicianCare = { version: 1, entries: inherited('musicianCare', own.musicianCare.entries, item => item.id) };
    if (forward) merged.forwardedTo = forward;
    return merged;
  };
  const latestRevision = record => record?.revisions?.[record.revisions.length - 1] || null;
  const authorizePlaylist = (body, origin, action, copy = false) => {
    requireReady();
    const expiresAt = Date.parse(body.expiresAt);
    if (!/^0x[0-9a-fA-F]{40}$/.test(body.address || '') || body.action !== action ||
        typeof body.nonce !== 'string' || !/^[a-zA-Z0-9-]{16,80}$/.test(body.nonce) ||
        !Number.isFinite(expiresAt) || expiresAt <= now() || expiresAt > now() + 300000) {
      throw new Error('Invalid or expired playlist authorization');
    }
    for (const [key, expiry] of consumed) if (expiry < now()) consumed.delete(key);
    const address = body.address.toLowerCase();
    const playlist = copy ? { id: body.playlistId, revision: body.revision } : normalizeNamedPlaylist(body.playlist);
    const message = copy
      ? buildCreatorPlaylistCopyAuthorizationMessage({ ...body, address, origin, expiresAt: body.expiresAt })
      : buildCreatorPlaylistAuthorizationMessage({ ...body, address, origin, playlist, expiresAt: body.expiresAt });
    if (verifyMessage(message, body.signature).toLowerCase() !== address) throw new Error('Playlist signature does not match wallet');
    const key = `${address}:${body.nonce}`;
    if (consumed.has(key)) throw new Error('Playlist authorization already used');
    consumed.set(key, expiresAt);
    return { address, playlist };
  };
  const libraryWrite = (address, field, value) => ({ ...profiles[address], [field]: value,
    ...(linkedWallets(address).length ? { migratedLibrary: { ...profiles[address]?.migratedLibrary, [field]: true } } : {}),
    updatedAt: new Date(now()).toISOString() });
  const playlistListCount = address => {
    const { madePlaylists, playlists: saved } = resolvedRecord(address);
    return madePlaylists.length + saved.length;
  };
  const authorize = (body, origin, action) => {
    requireReady();
    const issuedAt = Date.parse(body.issuedAt);
    if (!/^0x[0-9a-fA-F]{40}$/.test(body.address || '') || body.action !== action ||
        typeof body.nonce !== 'string' || !/^[a-zA-Z0-9-]{16,80}$/.test(body.nonce) ||
        !Number.isFinite(issuedAt) || Math.abs(now() - issuedAt) >= 300000) {
      throw new Error('Invalid or expired creator authorization');
    }
    for (const [key, expiry] of consumed) if (expiry < now()) consumed.delete(key);
    const profile = normalizeCreatorProfile(body.profile);
    const address = body.address.toLowerCase();
    const recovered = verifyMessage(buildCreatorAuthorizationMessage({ ...body, origin, profile }), body.signature).toLowerCase();
    if (recovered !== address) throw new Error('Creator signature does not match wallet');
    const key = `${address}:${body.nonce}`;
    if (consumed.has(key)) throw new Error('Creator authorization already used');
    consumed.set(key, issuedAt + 300000);
    return { address, profile };
  };
  const authorizeWatchlist = (body, origin, action) => {
    requireReady();
    if (!/^0x[0-9a-fA-F]{40}$/.test(body.address || '') || body.action !== action ||
        typeof body.nonce !== 'string' || !/^[a-zA-Z0-9-]{16,80}$/.test(body.nonce) ||
        !Number.isFinite(Date.parse(body.issuedAt)) || Math.abs(now() - Date.parse(body.issuedAt)) > 300000) {
      throw new Error('Invalid or expired watchlist authorization');
    }
    for (const [key, expiry] of consumed) if (expiry < now()) consumed.delete(key);
    const entry = normalizeCreatorWatchlistEntry(body.entry);
    const address = body.address.toLowerCase();
    const recovered = verifyMessage(buildCreatorWatchlistAuthorizationMessage({ ...body, origin, entry }), body.signature).toLowerCase();
    if (recovered !== address) throw new Error('Watchlist signature does not match wallet');
    const key = `${address}:${body.nonce}`;
    if (consumed.has(key)) throw new Error('Watchlist authorization already used');
    consumed.set(key, now() + 300000);
    return { address, entry };
  };
  return {
    initialize: () => serialize(async () => {
      if (ready) return;
      const snapshot = await restore();
      if (snapshot && (![1, 2].includes(snapshot.schemaVersion) || !snapshot.profiles || Array.isArray(snapshot.profiles) ||
          (snapshot.playlists && (typeof snapshot.playlists !== 'object' || Array.isArray(snapshot.playlists))))) throw new Error('Invalid creator checkpoint');
      profiles = snapshot?.profiles || {};
      playlists = snapshot?.playlists || {};
      for (const [key, expiry] of Object.entries(snapshot?.playlistNonces || {})) {
        if (Number.isFinite(expiry) && expiry > now()) consumed.set(key, expiry);
      }
      for (const [address, profile] of Object.entries(profiles)) {
        profiles[address] = { ...profile, watchlist: currentWatchlist(address) };
        if (profile.musicianCare) currentCare(address);
      }
      ready = true;
    }),
    get(address) {
      requireReady();
      if (!/^0x[0-9a-fA-F]{40}$/.test(address || '')) throw new Error('Invalid creator wallet');
      return structuredClone({ address: address.toLowerCase(), ...resolvedRecord(address.toLowerCase()) });
    },
    findPlaylistRevision(address, songIds) {
      requireReady();
      const wallet = String(address).toLowerCase();
      const makers = new Set([wallet, ...linkedWallets(wallet)]);
      const candidates = [
        ...Object.values(playlists).filter(record => makers.has(record.maker)).flatMap(record => record.revisions),
        ...resolvedRecord(wallet).playlists,
      ].filter(playlist => playlist.songIds.length === songIds.length &&
        playlist.songIds.every((id, index) => id.toLowerCase() === songIds[index].toLowerCase()));
      const unique = [...new Map(candidates.map(item => [`${item.id}:${item.revision}`, item])).values()];
      return unique.length === 1 ? structuredClone(unique[0]) : null;
    },
    getByDiscordId(discordId) {
      requireReady();
      if (!/^\d{16,22}$/.test(discordId || '')) return null;
      const match = Object.entries(profiles).find(([, profile]) => profile.discord?.id === discordId);
      return match ? structuredClone({ address: match[0], ...profileRecord(match[0]) }) : null;
    },
    update: (body, origin) => serialize(async () => {
      const { address, profile } = authorize(body, origin, 'save');
      requireCurrent(address);
      await persist({ ...profiles, [address]: { ...profiles[address], ...profile, watchlist: currentWatchlist(address), updatedAt: new Date(now()).toISOString() } });
      return { ok: true, profile: { address, ...resolvedRecord(address) } };
    }),
    updateWatchlist: (body, origin) => serialize(async () => {
      const action = body.action === 'remove-watchlist' ? 'remove-watchlist' : 'save-watchlist';
      const { address, entry } = authorizeWatchlist(body, origin, action);
      requireCurrent(address);
      const watchlist = resolvedRecord(address).watchlist;
      const key = watchlistKey(entry);
      const next = action === 'remove-watchlist'
        ? watchlist.filter(item => item.nftId !== key)
        : [{ ...entry, nftId: key, savedAt: watchlist.find(item => item.nftId === key)?.savedAt || new Date(now()).toISOString() },
          ...watchlist.filter(item => item.nftId !== key)];
      await persist({ ...profiles, [address]: libraryWrite(address, 'watchlist', next) });
      return { ok: true, profile: { address, ...resolvedRecord(address) } };
    }),
    updateMusicianCare: (body, origin) => serialize(async () => {
      requireReady();
      if (!/^0x[0-9a-fA-F]{40}$/.test(body.address || '') ||
          !['add-musician-care', 'remove-musician-care'].includes(body.action) ||
          body.visibility !== 'public' || typeof body.nonce !== 'string' ||
          !/^[a-zA-Z0-9-]{16,80}$/.test(body.nonce) || !Number.isFinite(Date.parse(body.issuedAt)) ||
          Math.abs(now() - Date.parse(body.issuedAt)) > 300000) {
        throw new Error('Invalid or expired public musician-care authorization.');
      }
      const address = body.address.toLowerCase(), entry = normalizeMusicianCareEntry(body.entry);
      const message = buildMusicianCareAuthorizationMessage({ ...body, address, origin, entry });
      if (verifyMessage(message, body.signature).toLowerCase() !== address) throw new Error('Musician-care signature does not match wallet.');
      requireCurrent(address);
      if (Date.parse(entry.timestamp) > now() + 60000) throw new Error('Musician-care entry is dated in the future.');
      const care = resolvedRecord(address).musicianCare, existing = care.entries.find(item => item.id === entry.id);
      if (existing && JSON.stringify(normalizeMusicianCareEntry(existing)) !== JSON.stringify(entry)) {
        throw new Error('This musician-care entry ID already identifies a different activity.');
      }
      if (body.action === 'remove-musician-care' && !existing) throw new Error('Musician-care entry not found.');
      // Stable IDs make retries safe even when the checkpoint succeeded but its HTTP response was lost.
      if ((body.action === 'add-musician-care' && existing) ||
          (body.action === 'remove-musician-care' && existing.removedAt)) {
        return { ok: true, profile: { address, ...resolvedRecord(address) } };
      }
      const musicianCare = { version: 1, entries: body.action === 'add-musician-care'
        ? [...care.entries, { ...entry, removedAt: null }]
        : care.entries.map(item => item.id === entry.id ? { ...item, removedAt: new Date(now()).toISOString() } : item) };
      musicianCareTotals(musicianCare);
      await persist({ ...profiles, [address]: libraryWrite(address, 'musicianCare', musicianCare) });
      return { ok: true, profile: { address, ...resolvedRecord(address) } };
    }),
    discoverPlaylists(query = '') {
      requireReady();
      const normalizedQuery = String(query || '').trim().toLocaleLowerCase();
      return Object.values(playlists).map(latestRevision).filter(playlist => playlist &&
        (!normalizedQuery || playlist.name.toLocaleLowerCase().includes(normalizedQuery)))
        .map(playlist => structuredClone({ ...withEditor(playlist), songCount: playlist.songIds.length }))
        .sort((a, b) => a.name.localeCompare(b.name) || a.maker.localeCompare(b.maker) || a.id.localeCompare(b.id));
    },
    async savePlaylist(body, origin) {
      return serialize(async () => {
        const action = body.action;
        if (action !== 'create-playlist' && action !== 'update-playlist') throw new Error('Invalid playlist action');
        const { address, playlist } = authorizePlaylist(body, origin, action);
        requireCurrent(address);
        const record = playlists[playlist.id];
        if (action === 'create-playlist') {
          if (playlist.maker !== address) throw new Error('Only the maker can create this playlist');
          if (record) throw new Error('Playlist ID already exists');
          if (playlist.revision !== 1) throw new Error('A new playlist must start at revision 1');
          if (playlistListCount(address) >= 20) throw new Error('A profile can save at most 20 playlists');
          const nextPlaylists = { ...playlists, [playlist.id]: { maker: address, revisions: [playlist] } };
          await persist({ ...profiles, [address]: { ...profiles[address], updatedAt: new Date(now()).toISOString() } }, nextPlaylists);
          return { ok: true, playlist: structuredClone(playlist) };
        } else {
          if (!record || record.maker !== playlist.maker || (forwardedTo(record.maker) || record.maker) !== address)
            throw new Error('Only the maker can edit this playlist with the current profile wallet');
          const previous = latestRevision(record);
          if (playlist.revision !== previous.revision + 1) throw new Error('Playlist revision is stale');
          const nextPlaylists = { ...playlists, [playlist.id]: { ...record, revisions: [...record.revisions, playlist] } };
          await persist({ ...profiles, [address]: { ...profiles[address], updatedAt: new Date(now()).toISOString() } }, nextPlaylists);
        }
        return { ok: true, playlist: structuredClone(playlist) };
      });
    },
    savePlaylistCopy(body, origin) {
      return serialize(async () => {
        if (body.action !== 'save-playlist-copy' && body.action !== 'remove-playlist-copy') throw new Error('Invalid saved playlist action');
        const { address, playlist: reference } = authorizePlaylist(body, origin, body.action, true);
        requireCurrent(address);
        const record = playlists[reference.id];
        const revision = record?.revisions?.find(item => item.revision === reference.revision);
        if (!revision) throw new Error('Playlist revision not found');
        const ownerProfile = resolvedRecord(address);
        const current = ownerProfile.playlists;
        const key = `${reference.id}:${reference.revision}`;
        const next = body.action === 'remove-playlist-copy'
          ? current.filter(item => `${item.id}:${item.revision}` !== key)
          : current.some(item => `${item.id}:${item.revision}` === key) ? current
            : [...current, { ...revision, savedAt: new Date(now()).toISOString(), attribution: { maker: revision.maker, playlistId: revision.id, revision: revision.revision } }];
        if (next.length > current.length && next.length + ownerProfile.madePlaylists.length > 20) throw new Error('A profile can save at most 20 playlists');
        await persist({ ...profiles, [address]: libraryWrite(address, 'playlists', next) });
        return { ok: true, profile: { address, ...resolvedRecord(address) } };
      });
    },
    startLink(body, origin) {
      const { address } = authorize(body, origin, 'link-discord');
      requireCurrent(address);
      for (const [code, challenge] of challenges) if (challenge.expiresAt <= now() || challenge.address === address) challenges.delete(code);
      if (challenges.size >= 1000) throw new Error('Too many pending profile links');
      const code = randomBytes(12).toString('hex');
      challenges.set(code, { address, expiresAt: now() + 300000 });
      return { code, expiresAt: new Date(now() + 300000).toISOString() };
    },
    unlinkDiscord: (body, origin) => serialize(async () => {
      const { address } = authorize(body, origin, 'unlink-discord');
      const current = discordLinkRevision(profiles[address]?.discord);
      if (!current || body.linkRevision !== current) throw new Error('Discord link changed or is missing; refresh before unlinking');
      const next = { ...profiles[address], updatedAt: new Date(now()).toISOString() };
      delete next.discord;
      await persist({ ...profiles, [address]: next });
      for (const [code, challenge] of challenges) if (challenge.address === address) challenges.delete(code);
      return { ok: true, profile: { address, ...profileRecord(address) } };
    }),
    confirmDiscord: (code, user) => serialize(async () => {
      requireReady();
      const challenge = challenges.get(code);
      if (!challenge || challenge.expiresAt <= now()) throw new Error('Discord link code expired or invalid');
      requireCurrent(challenge.address);
      if (!/^\d{16,22}$/.test(user.id || '')) throw new Error('Discord identity unavailable');
      const existing = profiles[challenge.address]?.discord;
      if (existing && existing.id !== user.id) throw new Error('Wallet already linked to another Discord account');
      if (Object.entries(profiles).some(([address, profile]) => address !== challenge.address && profile.discord?.id === user.id)) {
        throw new Error('Discord account already linked to another wallet');
      }
      const discord = { id: user.id, displayName: user.globalName || user.username,
        avatarURI: user.displayAvatarURL({ extension: 'png', size: 1024 }),
        bannerURI: user.bannerURL?.({ extension: 'png', size: 1024 }) || '', verifiedAt: new Date(now()).toISOString(),
        linkRevision: randomBytes(16).toString('hex') };
      await persist({ ...profiles, [challenge.address]: { ...profiles[challenge.address], discord } });
      challenges.delete(code);
      return { ok: true };
    }),
  };
}