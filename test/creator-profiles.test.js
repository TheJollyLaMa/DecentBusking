const test = require('node:test');
const assert = require('node:assert/strict');
const { createRequire } = require('node:module');
const { Wallet } = createRequire(require('node:path').join(__dirname, '../discord-bot/package.json'))('ethers');

test('slow Profile payment loads survive periodic refresh and retain visible failure status', async () => {
  const { readFileSync } = require('node:fs');
  const { runInNewContext } = require('node:vm');
  const source = readFileSync(require('node:path').join(__dirname, '../js/creator-profile.mjs'), 'utf8');
  const loader = source.slice(source.indexOf("  const livePerformances = document.createElement('section');"),
    source.indexOf('  const link = (href, text)', source.indexOf('  const livePerformances')));
  const node = () => ({
    textContent: '', children: [], setAttribute() {}, append(...items) { this.children.push(...items); },
    replaceChildren(...items) { this.children = items; }, querySelector() { return null; }, querySelectorAll() { return []; }, contains() { return false; },
  });
  const carousel = [], inserted = [], disclosure = { parentElement: { insertBefore: item => inserted.push(item) } };
  let resolve, reject, calls = 0;
  const context = {
    document: { createElement: node, hidden: false },
    dialog: { open: true, querySelector: () => disclosure, addEventListener() {} },
    viewingOwnProfile: true, revision: 1, address: 'performer', config: () => ({ ipfsUploadServiceUrl: 'worker' }),
    window: { ethers: {} },
    createProfileInbox: ({ slots }) => { carousel.push(...slots); return { element: node(), setCards() {} }; }, activeReferralInvites: () => [], renderReferralInviteCard: () => ({}),
    renderLivePerformances: ({ container }) => {
      calls++;
      return new Promise((done, fail) => {
        resolve = () => { container.textContent = 'Verified booking and claim action'; done(); };
        reject = fail;
      });
    },
  };
  runInNewContext(`${loader}\nglobalThis.load = loadLivePayments;`, context);
  const section = carousel[0];
  const first = context.load(1);
  assert.match(section.children[0].textContent, /Live performances/);
  assert.match(section.children[1].textContent, /Checking/);
  await context.load(1, undefined, true);
  assert.equal(calls, 1, 'a periodic refresh must not invalidate or duplicate the active load');
  resolve();
  await first;
  assert.equal(section.children[2].textContent, 'Verified booking and claim action');
  const failed = context.load(1, undefined, true);
  reject(new Error('Booking service unavailable'));
  await failed;
  assert.match(section.children[1].textContent, /unavailable.*Retrying automatically/);
  assert.equal(section.children[2].textContent, 'Verified booking and claim action');
  const retry = context.load(1, undefined, true);
  resolve();
  await retry;
  assert.equal(section.children[1].textContent, '');
});

test('earnings and payment sections reuse collapsed profile dropdowns with padded bodies', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const html = fs.readFileSync(path.join(__dirname, '../index.html'), 'utf8');
  for (const attribute of ['data-profile-earnings', 'data-song-section', 'data-album-section']) {
    const section = html.match(new RegExp(`<details class="creator-dropdown" ${attribute}[^>]*>[\\s\\S]*?</details>`))?.[0];
    assert.ok(section, `${attribute} uses the existing profile dropdown`);
    assert.doesNotMatch(section.split('>')[0], /\bopen\b/);
    assert.match(section, /<summary><span[^>]*class="creator-dropdown-title"/);
    assert.match(section, /<div class="creator-dropdown-body/);
    if (attribute !== 'data-profile-earnings') assert.match(section, /creator-payment-body/);
  }
  assert.match(html, /<strong class="creator-earnings-total" data-earnings-total>—<\/strong><\/summary>/);
  const profile = fs.readFileSync(path.join(__dirname, '../js/creator-profile.mjs'), 'utf8');
  const reveal = profile.indexOf('songSplitForm.hidden = false;');
  const expand = profile.indexOf("dialog.querySelector('[data-song-section]').open = true;", reveal);
  const scroll = profile.indexOf('songSplitForm.scrollIntoView', reveal);
  assert.ok(reveal >= 0 && expand > reveal && scroll > expand, 'song selection expands the editor before scrolling to it');
});

test('creator profiles require wallet signatures and verified Discord confirmation before linking', async () => {
  const { createCreatorProfiles } = await import('../discord-bot/creator-profiles.js');
  const { buildCreatorAuthorizationMessage } = await import('../js/creator-profile-data.mjs');
  const wallet = Wallet.createRandom();
  const origin = 'https://busking.example';
  let snapshot = null;
  const store = createCreatorProfiles({ restore: async () => snapshot, save: async next => { snapshot = next; return 'ipfs://profile'; } });
  await store.initialize();
  const sign = async (action, profile = {}) => {
    const body = { action, profile, address: wallet.address, origin, nonce: require('node:crypto').randomUUID(), issuedAt: new Date().toISOString() };
    return { ...body, signature: await wallet.signMessage(buildCreatorAuthorizationMessage(body)) };
  };
  const body = await sign('save', { displayName: 'Creator', avatarURI: 'ipfs://bafyimage' });
  await store.update(body, origin);
  await assert.rejects(store.update(body, origin), /already used/);
  await assert.rejects(store.update({ ...await sign('save'), address: Wallet.createRandom().address }, origin), /does not match/);
  const link = store.startLink(await sign('link-discord'), origin);
  assert.equal(store.get(wallet.address).discord, undefined);
  await store.confirmDiscord(link.code, { id: '735090955560157185', username: 'creator', displayAvatarURL: () => 'https://cdn.discordapp.com/avatar.png' });
  assert.equal(store.get(wallet.address).discord.id, '735090955560157185');
  assert.equal(store.getByDiscordId('735090955560157185').address, wallet.address.toLowerCase());
  assert.equal(store.getByDiscordId('123'), null);
  assert.equal(store.getByDiscordId('735090955560157185').address, wallet.address.toLowerCase());
  assert.equal(store.getByDiscordId('123'), null);
  await assert.rejects(store.confirmDiscord(link.code, {}), /expired or invalid/);
  const reloaded = createCreatorProfiles({ restore: async () => snapshot, save: async () => 'ipfs://profile' });
  await reloaded.initialize();
  assert.equal(reloaded.get(wallet.address).displayName, 'Creator');
});

test('signed Discord unlink preserves the profile, cancels codes and permits a freshly verified link on another wallet', async () => {
  const { createCreatorProfiles } = await import('../discord-bot/creator-profiles.js');
  const { buildCreatorAuthorizationMessage, discordLinkRevision } = await import('../js/creator-profile-data.mjs');
  const oldWallet = Wallet.createRandom(), newWallet = Wallet.createRandom(), origin = 'https://busking.example';
  let snapshot, failSave = false;
  const options = { restore: async () => snapshot, save: async next => {
    if (failSave) throw new Error('Checkpoint unavailable');
    snapshot = structuredClone(next);
    return 'ipfs://profile';
  } };
  let store = createCreatorProfiles(options);
  await store.initialize();
  const sign = async (wallet, action, profile = {}) => {
    const body = { action, profile, address: wallet.address, origin,
      nonce: crypto.randomUUID(), issuedAt: new Date().toISOString() };
    if (action === 'unlink-discord') body.linkRevision = discordLinkRevision(store.get(wallet.address).discord);
    return { ...body, signature: await wallet.signMessage(buildCreatorAuthorizationMessage(body)) };
  };
  const user = { id: '735090955560157185', username: 'creator',
    displayAvatarURL: () => 'https://cdn.discordapp.com/avatar.png' };
  await store.update(await sign(oldWallet, 'save', { displayName: 'Creator', avatarURI: 'ipfs://avatar' }), origin);
  await store.confirmDiscord(store.startLink(await sign(oldWallet, 'link-discord'), origin).code, user);
  const stale = await sign(oldWallet, 'unlink-discord');
  await store.confirmDiscord(store.startLink(await sign(oldWallet, 'link-discord'), origin).code, user);
  await assert.rejects(store.unlinkDiscord(stale, origin), /Discord link changed/);
  const pending = store.startLink(await sign(oldWallet, 'link-discord'), origin);
  const other = store.startLink(await sign(newWallet, 'link-discord'), origin);
  await assert.rejects(store.confirmDiscord(other.code, user), /already linked to another wallet/);
  const unlink = await sign(oldWallet, 'unlink-discord');
  await assert.rejects(store.unlinkDiscord({ ...unlink, action: 'link-discord' }, origin), /authorization/);
  await assert.rejects(store.unlinkDiscord({ ...unlink, address: newWallet.address }, origin), /signature/);
  failSave = true;
  await assert.rejects(store.unlinkDiscord(unlink, origin), /Checkpoint unavailable/);
  assert.equal(store.get(oldWallet.address).discord.id, user.id);
  failSave = false;
  const confirmed = await sign(oldWallet, 'unlink-discord');
  await store.unlinkDiscord(confirmed, origin);
  await assert.rejects(store.unlinkDiscord(confirmed, origin), /already used/);
  await assert.rejects(store.confirmDiscord(pending.code, user), /expired or invalid/);
  assert.equal(store.get(oldWallet.address).discord, undefined);
  assert.equal(store.get(oldWallet.address).displayName, 'Creator');
  assert.equal(store.get(oldWallet.address).avatarURI, 'ipfs://avatar');
  store = createCreatorProfiles(options);
  await store.initialize();
  assert.equal(store.getByDiscordId(user.id), null);
  await assert.rejects(store.unlinkDiscord(confirmed, origin), /already used/);
  await store.confirmDiscord(store.startLink(await sign(newWallet, 'link-discord'), origin).code, user);
  assert.equal(store.getByDiscordId(user.id).address, newWallet.address.toLowerCase());
  assert.equal(store.get(newWallet.address).displayName, undefined, 'linking Discord is not profile migration');
});

test('Discord unlink UI clears the code, refreshes the avatar and discards an earlier linked-profile response', async () => {
  const source = require('node:fs').readFileSync('js/creator-profile.mjs', 'utf8');
  const refresh = source.slice(source.indexOf('  const refreshLinkedProfile ='), source.indexOf('  const startDiscordLinkPolling ='));
  const unlink = source.slice(source.indexOf("  dialog.querySelector('[data-discord-unlink]')?.addEventListener"),
    source.indexOf("  dialog.querySelector('[data-profile-close]').addEventListener"));
  let click, finish;
  const events = [], messages = [];
  const context = {
    address: `0x${'1'.repeat(40)}`, revision: 1, profile: { discord: { displayName: 'Old Discord' } },
    discordLinkExpiryAt: Date.now() + 300000, discordCode: { textContent: 'old-code' },
    window: { confirm: () => true }, URLSearchParams, AbortSignal,
    document: { dispatchEvent: event => events.push(event.type) },
    CustomEvent: class { constructor(type) { this.type = type; } },
    service: () => 'https://worker.example', editable: () => true,
    dialog: { querySelector: () => ({ addEventListener: (_, handler) => { click = handler; } }) },
    fetch: () => new Promise(resolve => { finish = resolve; }),
    run: work => work(), request: async action => {
      assert.equal(action, 'unlink-discord');
      return { profile: { displayName: 'Creator' } };
    },
    clearDiscordLinkTimers() {}, display() { context.displays = (context.displays || 0) + 1; },
    message: text => messages.push(text),
  };
  require('node:vm').runInNewContext(refresh + unlink + '\nglobalThis.refresh = refreshLinkedProfile;', context);
  const pending = context.refresh();
  await click();
  assert.equal(context.profile.discord, undefined);
  assert.equal(context.discordCode.textContent, '');
  assert.equal(context.discordLinkExpiryAt, 0);
  assert.deepEqual(events, ['creator-discord-unlinked']);
  finish({ ok: true, json: async () => ({ discord: { displayName: 'Stale linked profile' } }) });
  assert.equal(await pending, false);
  assert.equal(context.profile.discord, undefined);
  assert.equal(context.displays, 1, 'stale responses cannot restore a removed Discord avatar');
});

test('a linked profile uses the cutover snapshot instead of later edits from the old wallet', async () => {
  const { createCreatorProfiles } = await import('../discord-bot/creator-profiles.js');
  const { buildCreatorAuthorizationMessage } = await import('../js/creator-profile-data.mjs');
  const old = Wallet.createRandom(), fresh = Wallet.createRandom(), origin = 'https://busking.example';
  const oldAddress = old.address.toLowerCase(), freshAddress = fresh.address.toLowerCase();
  const store = createCreatorProfiles({
    restore: async () => ({ schemaVersion: 2, profiles: { [oldAddress]: { displayName: 'At cutover' } } }),
    save: async () => 'ipfs://profile',
    linkedWallets: address => address === freshAddress ? [oldAddress] : [],
    linkedProfile: () => ({ displayName: 'At cutover' }),
  });
  await store.initialize();
  const updateName = async (wallet, displayName) => {
    const body = { action: 'save', address: wallet.address, origin, profile: { displayName },
      nonce: crypto.randomUUID(), issuedAt: new Date().toISOString() };
    await store.update({ ...body, signature: await wallet.signMessage(buildCreatorAuthorizationMessage(body)) }, origin);
  };
  await updateName(old, 'Old-wallet edit');
  assert.equal(store.get(oldAddress).displayName, 'Old-wallet edit');
  assert.equal(store.get(freshAddress).displayName, 'At cutover');
  await updateName(fresh, 'New-wallet edit');
  assert.equal(store.get(freshAddress).displayName, 'New-wallet edit');
});

test('creator profiles keep watchlists separate from profile updates and reject replayed watchlist signatures', async () => {
  const { createCreatorProfiles } = await import('../discord-bot/creator-profiles.js');
  const { buildCreatorAuthorizationMessage, buildCreatorWatchlistAuthorizationMessage } = await import('../js/creator-profile-data.mjs');
  const wallet = Wallet.createRandom();
  const origin = 'https://busking.example';
  let snapshot = null;
  const store = createCreatorProfiles({ restore: async () => snapshot, save: async next => { snapshot = next; return 'ipfs://profile'; } });
  await store.initialize();
  const sign = async body => ({
    ...body,
    signature: await wallet.signMessage(body.action.includes('watchlist')
      ? buildCreatorWatchlistAuthorizationMessage(body)
      : buildCreatorAuthorizationMessage(body)),
  });
  const profileBody = await sign({ address: wallet.address, origin, action: 'save', profile: { displayName: 'Listener' },
    nonce: require('node:crypto').randomUUID(), issuedAt: new Date().toISOString() });
  await store.update(profileBody, origin);
  const entry = { chainId: 8453, contractAddress: `0x${'1'.repeat(40)}`, tokenId: 17, title: 'Moonlit Signal', artist: 'Synth Artist', artworkURI: 'ipfs://art' };
  const add = await sign({ address: wallet.address, origin, action: 'save-watchlist', entry,
    nonce: require('node:crypto').randomUUID(), issuedAt: new Date().toISOString() });
  await store.updateWatchlist(add, origin);
  await assert.rejects(store.updateWatchlist(add, origin), /already used/);
  assert.equal(store.get(wallet.address).displayName, 'Listener');
  assert.equal(store.get(wallet.address).watchlist.length, 1);
  assert.equal(store.get(wallet.address).watchlist[0].title, 'Moonlit Signal');
  const duplicate = await sign({ address: wallet.address, origin, action: 'save-watchlist', entry,
    nonce: require('node:crypto').randomUUID(), issuedAt: new Date().toISOString() });
  await store.updateWatchlist(duplicate, origin);
  assert.equal(store.get(wallet.address).watchlist.length, 1);
  const remove = await sign({ address: wallet.address, origin, action: 'remove-watchlist', entry,
    nonce: require('node:crypto').randomUUID(), issuedAt: new Date().toISOString() });
  await store.updateWatchlist(remove, origin);
  assert.equal(store.get(wallet.address).watchlist.length, 0);
  await assert.rejects(store.updateWatchlist({ ...await sign({ address: Wallet.createRandom().address, origin, action: 'save-watchlist', entry,
    nonce: require('node:crypto').randomUUID(), issuedAt: new Date().toISOString() }), address: Wallet.createRandom().address }, origin), /does not match/);
  const reloaded = createCreatorProfiles({ restore: async () => snapshot, save: async () => 'ipfs://profile' });
  await reloaded.initialize();
  assert.equal(reloaded.get(wallet.address).displayName, 'Listener');
  assert.equal(reloaded.get(wallet.address).watchlist.length, 0);
});

test('creator images prefer verified ENS, then uploaded IPFS, then Discord', async () => {
  const { creatorPresentation, creatorImageURL, resolveCreatorENS } = await import('../js/creator-profile-data.mjs');
  const discord = { displayName: 'Discord', avatarURI: 'https://cdn.discordapp.com/avatar.png' };
  const ens = { name: 'thejollylama.eth', avatarURI: 'https://example.com/ens.png', bannerURI: 'https://example.com/banner.png' };
  assert.equal(creatorPresentation({}).name, 'Profile');
  assert.equal(creatorPresentation({}, ens).name, 'thejollylama.eth');
  assert.equal(creatorPresentation({ discord }, ens).avatarURI, ens.avatarURI);
  assert.deepEqual(creatorPresentation({ discord, avatarURI: 'ipfs://bafyimage' }, ens).avatars,
    { ens: ens.avatarURI, discord: discord.avatarURI, uploaded: 'ipfs://bafyimage' });
  assert.equal(creatorPresentation({ discord, avatarURI: 'ipfs://bafyimage' }, ens).avatarURI, ens.avatarURI);
  assert.equal(creatorPresentation({ discord, avatarURI: 'ipfs://bafyimage' }, { name: 'thejollylama.eth', avatarURI: 'javascript:alert(1)' }).avatarURI, 'ipfs://bafyimage');
  assert.equal(creatorPresentation({ discord }).avatarURI, discord.avatarURI);
  assert.deepEqual(creatorPresentation({ discord, avatarURI: 'ipfs://bafyimage' }, { name: 'x.eth', avatarURI: 'javascript:alert(1)' }).avatarCandidates,
    ['ipfs://bafyimage', discord.avatarURI]);
  assert.deepEqual(creatorPresentation({ bannerURI: 'ipfs://bafybanner' }, ens).bannerCandidates, [ens.bannerURI, 'ipfs://bafybanner']);
  assert.equal(creatorImageURL('javascript:alert(1)'), '');
  assert.equal(creatorImageURL('ipfs://bafyimage'), 'https://gateway.pinata.cloud/ipfs/bafyimage');
  const address = Wallet.createRandom().address;
  assert.equal(await resolveCreatorENS(address, { lookupAddress: async () => 'fake.eth', resolveName: async () => Wallet.createRandom().address }), null);
});

test('musician care survives checkpoints, retries, corrections and unrelated profile saves', async () => {
  const { createCreatorProfiles } = await import('../discord-bot/creator-profiles.js');
  const { buildCreatorAuthorizationMessage, buildMusicianCareAuthorizationMessage, musicianCareTotals } = await import('../js/creator-profile-data.mjs');
  const wallet = Wallet.createRandom(), origin = 'https://busking.example';
  let snapshot, writes = 0;
  const options = { restore: async () => structuredClone(snapshot),
    save: async next => { snapshot = structuredClone(next); writes++; return 'ipfs://care-checkpoint'; } };
  let store = createCreatorProfiles(options);
  await store.initialize();
  const entry = (activity, amount) => ({ id: crypto.randomUUID(), activity, amount,
    unit: activity === 'water' ? 'glasses' : 'seconds', timestamp: new Date().toISOString(), timeZone: 'Pacific/Honolulu' });
  const sign = async (value, action = 'add-musician-care') => {
    const body = { address: wallet.address, origin, action, entry: value, visibility: 'public',
      nonce: crypto.randomUUID(), issuedAt: new Date().toISOString() };
    return { ...body, signature: await wallet.signMessage(buildMusicianCareAuthorizationMessage(body)) };
  };
  const water = entry('water', 1), request = await sign(water);
  await Promise.all([store.updateMusicianCare(request, origin), store.updateMusicianCare(request, origin)]);
  assert.equal(writes, 1);
  for (const [activity, amount] of [['water', 1], ['breathwork', 300], ['chanting', 120], ['vocal', 180]]) {
    await store.updateMusicianCare(await sign(entry(activity, amount)), origin);
  }
  store = createCreatorProfiles(options);
  await store.initialize();
  await store.updateMusicianCare(await sign(water), origin);
  assert.equal(writes, 5, 'a retried event does not rewrite or double-count after restart');
  assert.deepEqual(musicianCareTotals(store.get(wallet.address).musicianCare),
    { water: 2, breathwork: 300, chanting: 120, vocal: 180 });
  const profileBody = { address: wallet.address, origin, action: 'save', profile: { displayName: 'Musician', musicianCare: { entries: [] } },
    nonce: crypto.randomUUID(), issuedAt: new Date().toISOString() };
  await store.update({ ...profileBody, signature: await wallet.signMessage(buildCreatorAuthorizationMessage(profileBody)) }, origin);
  assert.equal(store.get(wallet.address).musicianCare.entries.length, 5);
  const undo = await sign(water, 'remove-musician-care');
  await store.updateMusicianCare(undo, origin);
  await store.updateMusicianCare(undo, origin);
  store = createCreatorProfiles(options);
  await store.initialize();
  await store.updateMusicianCare(request, origin);
  assert.equal(musicianCareTotals(store.get(wallet.address).musicianCare).water, 1, 'replayed add cannot resurrect an undone entry');
  const recorded = store.get(wallet.address).musicianCare.entries[0];
  assert.deepEqual(recorded.source, { app: 'decentbusking', surface: 'bignuten-widget' });
  assert.equal(recorded.timeZone, 'Pacific/Honolulu');
  assert.ok(recorded.removedAt);
  assert.equal(store.get(wallet.address).displayName, 'Musician');
  await assert.rejects(store.updateMusicianCare(await sign({ ...water, activity: 'breathwork', unit: 'seconds' }), origin), /different activity/);
});

test('musician care rejects tampering and never advances totals before a confirmed checkpoint', async () => {
  const { createCreatorProfiles } = await import('../discord-bot/creator-profiles.js');
  const { buildMusicianCareAuthorizationMessage, normalizeMusicianCareEntry } = await import('../js/creator-profile-data.mjs');
  const wallet = Wallet.createRandom(), origin = 'https://busking.example';
  let confirm = false;
  const store = createCreatorProfiles({ restore: async () => null, save: async () => confirm ? 'ipfs://care' : null });
  await store.initialize();
  const entry = { id: crypto.randomUUID(), activity: 'water', amount: 1, unit: 'glasses',
    timestamp: new Date().toISOString(), timeZone: 'UTC' };
  const body = { address: wallet.address, origin, action: 'add-musician-care', entry, visibility: 'public',
    nonce: crypto.randomUUID(), issuedAt: new Date().toISOString() };
  const signed = { ...body, signature: await wallet.signMessage(buildMusicianCareAuthorizationMessage(body)) };
  await assert.rejects(store.updateMusicianCare({ ...signed, entry: { ...entry, activity: 'breathwork', unit: 'seconds' } }, origin), /does not match/);
  await assert.rejects(store.updateMusicianCare(signed, 'https://another.example'), /does not match/);
  await assert.rejects(store.updateMusicianCare({ ...signed, address: Wallet.createRandom().address }, origin), /does not match/);
  await assert.rejects(store.updateMusicianCare({ ...signed, visibility: 'private' }, origin), /authorization/);
  await assert.rejects(store.updateMusicianCare({ ...signed, issuedAt: '2000-01-01T00:00:00.000Z' }, origin), /expired/);
  for (const change of [{ unit: 'mL' }, { amount: -1 }, { amount: 1.5 }, { amount: 2 }, { activity: 'unknown' }, { timeZone: 'Not/AZone' }]) {
    assert.throws(() => normalizeMusicianCareEntry({ ...entry, ...change }), /Invalid|invalid/);
  }
  await assert.rejects(store.updateMusicianCare(signed, origin), /checkpoint did not confirm/);
  assert.equal(store.get(wallet.address).musicianCare.entries.length, 0);
  confirm = true;
  await store.updateMusicianCare(signed, origin);
  await store.updateMusicianCare(signed, origin);
  assert.equal(store.get(wallet.address).musicianCare.entries.length, 1);
  const malformed = createCreatorProfiles({ restore: async () => ({ schemaVersion: 2,
    profiles: { [wallet.address.toLowerCase()]: { musicianCare: { version: 1, entries: [entry] } } } }), save: async () => { throw Error('Must not overwrite'); } });
  await assert.rejects(malformed.initialize(), /provenance/);
});

test('profile care summary shows confirmed totals and explicit unavailable state, not invented zeroes', async () => {
  const { renderMusicianCareSummary } = await import('../js/creator-profile.mjs');
  const { normalizeMusicianCareEntry } = await import('../js/creator-profile-data.mjs');
  const nodes = new Map(), container = { querySelector(selector) {
    if (!nodes.has(selector)) nodes.set(selector, {});
    return nodes.get(selector);
  } };
  const entry = normalizeMusicianCareEntry({ id: crypto.randomUUID(), activity: 'water', amount: 1,
    unit: 'glasses', timestamp: new Date().toISOString(), timeZone: 'UTC' });
  renderMusicianCareSummary(container, { musicianCare: { version: 1, entries: [entry] } });
  assert.equal(container.querySelector('[data-profile-care-water]').textContent, '1 glass');
  assert.equal(container.querySelector('[data-profile-care-totals]').hidden, false);
  renderMusicianCareSummary(container, { musicianCare: { version: 1, entries: [{ ...entry, removedAt: new Date().toISOString() }] } });
  assert.equal(container.querySelector('[data-profile-care-water]').textContent, '0 glasses');
  renderMusicianCareSummary(container, {});
  assert.equal(container.querySelector('[data-profile-care-totals]').hidden, true);
  assert.match(container.querySelector('[data-profile-care-status]').textContent, /unavailable/);
});

test('ENS profile reads avatar and optional banner only after forward verification', async () => {
  const { resolveCreatorENS } = await import('../js/creator-profile-data.mjs');
  const address = Wallet.createRandom().address;
  const records = [];
  const profile = await resolveCreatorENS(address, { lookupAddress: async () => 'thejollylama.eth', resolveName: async () => address,
    getResolver: async () => ({ getAvatar: async () => 'https://example.com/avatar.png',
      getText: async key => { records.push(key); return key === 'banner' ? 'ipfs://bafybanner' : ''; } }) });
  assert.equal(profile.name, 'thejollylama.eth');
  assert.equal(profile.avatarURI, 'https://example.com/avatar.png');
  assert.equal(profile.bannerURI, 'ipfs://bafybanner');
  assert.deepEqual(records, ['banner', 'header']);
});

test('collaborator editor validates exact basis points, duplicate wallets and credit titles', async () => {
  const { parseCreatorSplits } = await import('../js/creator-profile.mjs');
  const first = Wallet.createRandom().address, second = Wallet.createRandom().address;
  assert.deepEqual(parseCreatorSplits(`${first}, 70.25, Performer\n${second}, 29.75, Producer`).shares, [7025, 2975]);
  assert.throws(() => parseCreatorSplits(`${first}, 50, Performer\n${first}, 50, Producer`), /distinct/);
  assert.throws(() => parseCreatorSplits(`${first}, 99.999, Performer`), /wallet, percentage/);
});

test('creator HTTP endpoints enforce allowed origins and signed updates without exposing link challenges publicly', async () => {
  const { createCreatorProfiles } = await import('../discord-bot/creator-profiles.js');
  const { createWorkerRequestHandler } = await import('../discord-bot/ipfs-worker.js');
  const { buildCreatorAuthorizationMessage, buildMusicianCareAuthorizationMessage, discordLinkRevision } = await import('../js/creator-profile-data.mjs');
  const wallet = Wallet.createRandom(), origin = 'https://busking.example';
  const profiles = createCreatorProfiles({ restore: async () => null, save: async () => 'ipfs://saved' });
  await profiles.initialize();
  const server = require('node:http').createServer(createWorkerRequestHandler({ allowedOrigins: [origin], ownerWallet: wallet.address, creatorProfiles: profiles }));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const authorization = { address: wallet.address, origin, action: 'save', nonce: require('node:crypto').randomUUID(),
      issuedAt: new Date().toISOString(), profile: { displayName: 'Creator' } };
    const signature = await wallet.signMessage(buildCreatorAuthorizationMessage(authorization));
    const body = JSON.stringify({ ...authorization, signature });
    const blocked = await fetch(`${base}/api/creator/profile`, { method: 'POST', headers: { origin: 'https://untrusted.example', 'content-type': 'application/json' }, body });
    assert.equal(blocked.status, 400);
    const saved = await fetch(`${base}/api/creator/profile`, { method: 'POST', headers: { origin, 'content-type': 'application/json' }, body });
    assert.equal(saved.status, 200);
    assert.equal(saved.headers.get('access-control-allow-origin'), origin);
    const response = await fetch(`${base}/api/creator/profile?address=${wallet.address}`);
    const profile = await response.json();
    assert.equal(profile.displayName, 'Creator');
    assert.equal(profile.code, undefined);
    assert.equal(profile.signature, undefined);
    const care = { ...authorization, action: 'add-musician-care', visibility: 'public',
      entry: { id: crypto.randomUUID(), activity: 'breathwork', amount: 300, unit: 'seconds',
        timestamp: new Date().toISOString(), timeZone: 'UTC' } };
    const careBody = JSON.stringify({ ...care, signature: await wallet.signMessage(buildMusicianCareAuthorizationMessage(care)) });
    const deniedCare = await fetch(`${base}/api/creator/musician-care`, { method: 'POST',
      headers: { origin: 'https://untrusted.example', 'content-type': 'application/json' }, body: careBody });
    assert.equal(deniedCare.status, 400);
    const savedCare = await fetch(`${base}/api/creator/musician-care`, { method: 'POST',
      headers: { origin, 'content-type': 'application/json' }, body: careBody });
    assert.equal(savedCare.status, 200);
    assert.equal((await savedCare.json()).profile.musicianCare.entries[0].amount, 300);
    const publicCare = await fetch(`${base}/api/creator/profile?address=${wallet.address}`);
    assert.equal((await publicCare.json()).musicianCare.entries[0].activity, 'breathwork');
    const discordAuthorization = { ...authorization, action: 'link-discord', nonce: crypto.randomUUID() };
    const discordLink = profiles.startLink({ ...discordAuthorization,
      signature: await wallet.signMessage(buildCreatorAuthorizationMessage(discordAuthorization)) }, origin);
    await profiles.confirmDiscord(discordLink.code, { id: '735090955560157185', username: 'creator',
      displayAvatarURL: () => 'https://cdn.discordapp.com/avatar.png' });
    const unlink = { ...authorization, action: 'unlink-discord', nonce: crypto.randomUUID(),
      linkRevision: discordLinkRevision(profiles.get(wallet.address).discord) };
    const unlinkBody = JSON.stringify({ ...unlink, signature: await wallet.signMessage(buildCreatorAuthorizationMessage(unlink)) });
    const deniedUnlink = await fetch(`${base}/api/creator/unlink-discord`, { method: 'POST',
      headers: { origin: 'https://untrusted.example', 'content-type': 'application/json' }, body: unlinkBody });
    assert.equal(deniedUnlink.status, 400);
    const unlinked = await fetch(`${base}/api/creator/unlink-discord`, { method: 'POST',
      headers: { origin, 'content-type': 'application/json' }, body: unlinkBody });
    assert.equal(unlinked.status, 200);
    const unlinkResult = await unlinked.json();
    assert.equal(unlinkResult.profile.discord, undefined);
    assert.equal(unlinkResult.profile.displayName, 'Creator');
  } finally {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
});

test('creator earnings loading prefers the worker index before the on-chain log fallback', async () => {
  const { collectCreatorEarnings } = await import('../js/creator-profile.mjs');
  const order = [];
  const result = await collectCreatorEarnings({
    ethers: { Contract: class {}, Interface: class {} },
    address: '0x' + '1'.repeat(40),
    serviceUrl: 'https://worker.example',
    publicProvider: {},
    fetchImpl: async () => { order.push('worker'); throw new Error('offline'); },
    readContracts: async () => [{ label: 'Base proof', status: 'paid', asset: 'USDC', units: 1n }],
    fetchWorker: async () => { order.push('worker'); throw new Error('offline'); },
    scanLogs: async () => { order.push('logs'); return { complete: true, entries: [] }; },
  });
  assert.deepEqual(order, ['worker', 'logs']);
  assert.equal(result.logs.complete, true);
  assert.equal(result.viewEntries.length, 1);
});

test('creator earnings still show indexed payouts when DJuke balance reads fail', async () => {
  const { collectCreatorEarnings } = await import('../js/creator-profile.mjs');
  const result = await collectCreatorEarnings({
    ethers: { Contract: class {}, Interface: class {} },
    address: '0x' + '1'.repeat(40),
    serviceUrl: 'https://worker.example',
    publicProvider: {},
    readContracts: async () => { throw new Error('contract is not allow-listed'); },
    fetchWorker: async () => ({ ready: true, entries: [] }),
    scanLogs: async () => { throw new Error('should not scan'); },
  });
  assert.deepEqual(result.viewEntries, []);
  assert.equal(result.logs.complete, true);
  assert.match(result.note, /DJuke song-play balances could not be read/);
});
test('song-play receipts replace the aggregate artistLedger line and receipts add up row by row', async () => {
  const { mergeLedgerReceipts, buildEarningsReceipt } = await import('../js/creator-profile.mjs');
  const contract = '0x5d07489163feBCdB39C9F579CCC36dff5A067FF9';
  const view = [
    { key: `${contract}:ledger`, label: 'DJuke v0.3 song plays', status: 'paid', asset: 'USDC', units: 450000n, proofLabel: 'artistLedger' },
    { key: `${contract}:credits`, label: 'DJuke v0.3 song plays', status: 'unclaimed', asset: 'USDC', units: 1n },
  ];
  const receipts = { kind: 'song-play', contract, label: 'DJuke v0.3 song plays', asset: 'USDC', units: 450000n, transactions: [
    { hash: '0x' + '2'.repeat(64), units: '225000', blockNumber: 20, url: 'https://basescan.org/tx/0x2', title: 'Second' },
    { hash: '0x' + '1'.repeat(64), units: '225000', blockNumber: 10, url: 'https://basescan.org/tx/0x1', title: 'First' },
  ] };
  const merged = mergeLedgerReceipts(view, [receipts]);
  assert.deepEqual(merged.viewEntries.map(entry => entry.status), ['unclaimed']);
  assert.equal(merged.note, '');
  assert.match(mergeLedgerReceipts(view, [{ ...receipts, units: 225000n }]).note, /contract ledger reports 0\.45 USDC/);

  const make = tag => {
    const el = { tag, children: [], _text: '', append(...nodes) { this.children.push(...nodes.map(node => typeof node === 'string' ? { _text: node, children: [] } : node)); } };
    Object.defineProperty(el, 'textContent', { get() { return this._text + this.children.map(child => child.textContent ?? child._text).join(''); }, set(value) { this._text = value; } });
    return el;
  };
  const find = (node, tag) => [...(node.tag === tag ? [node] : []), ...node.children.flatMap(child => find(child, tag))];
  const receipt = buildEarningsReceipt(receipts, { createElement: make });
  const [body] = find(receipt, 'tbody');
  const rows = find(body, 'tr').map(row => row.children.map(cell => cell.textContent));
  assert.deepEqual(rows.map(row => [row[0], row[2], row[3], row[4]]), [
    ['2', 'Second', '0.23 USDC', '0.45 USDC'],
    ['1', 'First', '0.23 USDC', '0.23 USDC'],
  ]);
  assert.equal(find(body, 'a')[0].href, 'https://basescan.org/tx/0x2');
  assert.match(find(receipt, 'tfoot')[0].textContent, /Total · 2 payouts0\.45 USDC/);
});
