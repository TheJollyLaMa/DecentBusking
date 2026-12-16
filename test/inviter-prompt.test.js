const test = require('node:test');
const assert = require('node:assert/strict');

const jolly = '0x807061df657a7697c04045da7d16d941861caabc';
const agency = '0xcaeed8422fb5682c298b7f0971906d446ffd4e7a';
const vacuum = '0x405bb3cdf23833bb27bad6629b7cd4f01688235f';
const fresh = '0x' + '12'.repeat(20);

test('the current wallet sees its journal inviter and cannot pick a historical self', async () => {
  const { inviterChoices, inviterFor, needsInviter } = await import('../js/inviter-prompt.mjs');
  const link = { recordWallet: vacuum, currentWallet: fresh };
  const state = { profileLinks: { [fresh]: link, [vacuum]: link }, inviters: [{ wallet: vacuum, referrer: agency }],
    campaigns: [{ template: 'musician-referral', status: 'published', startsAt: '2026-01-01', endsAt: '2027-01-01',
      curatedReferrers: [vacuum, agency] }], now: Date.parse('2026-06-01') };
  assert.equal(inviterFor(fresh, state).wallet, agency);
  assert.equal(needsInviter(fresh, state), false);
  assert.deepEqual(inviterChoices(fresh, state).map(c => c.wallet), [agency]);
});

test('founding roster supplies inviters until the public journal records one', async () => {
  const { rosterPeople, inviterFor } = await import('../js/inviter-prompt.mjs');
  const roster = rosterPeople(require('../contributor-accounts.json'));
  assert.deepEqual(inviterFor(jolly.toUpperCase().replace('0X', '0x'), { roster }),
    { wallet: agency, name: 'decentagency.eth', source: 'founding' });
  assert.equal(inviterFor(vacuum, { roster }).wallet, jolly);
  assert.equal(inviterFor(fresh, { roster }), null);
  assert.equal(inviterFor(vacuum, { roster, inviters: [{ wallet: vacuum, referrer: fresh, at: 'x' }] }).wallet, fresh);
});

test('inviter choices contain only open-campaign referrers, never the viewer or the whole roster', async () => {
  const { inviterChoices } = await import('../js/inviter-prompt.mjs');
  const roster = [{ wallet: jolly, name: 'TheJollyLaMa' }, { wallet: vacuum, name: 'withinthevacuum' }];
  const campaigns = [{ template: 'musician-referral', status: 'published', startsAt: '2026-01-01T00:00:00Z',
    endsAt: '2027-01-01T00:00:00Z', curatedReferrers: [fresh, vacuum] }];
  const choices = inviterChoices(vacuum, { roster, campaigns, now: Date.parse('2026-06-01T00:00:00Z') });
  assert.deepEqual(choices.map(c => c.wallet), [fresh]);
  const preview = inviterChoices(vacuum, { roster, campaigns, includeSelf: true, now: Date.parse('2026-06-01T00:00:00Z') });
  assert.deepEqual(preview.map(c => [c.wallet, Boolean(c.self)]), [[fresh, false], [vacuum, true]]);
});

test('this round shows only Jolly; a future campaign shows its selected referrer group', async () => {
  const { rosterPeople, inviterChoices } = await import('../js/inviter-prompt.mjs');
  const data = require('../contributor-accounts.json');
  const bobdub = '0xde21d925ee48ffaed8939ae8b75dd6e82310f8ea';
  const roster = rosterPeople(data);
  const campaigns = [
    { id: 'pilot', template: 'musician-referral', status: 'published', startsAt: '2026-01-01',
      endsAt: '2026-07-01', curatedReferrers: [jolly] },
    { id: 'next', template: 'musician-referral', status: 'published', startsAt: '2026-07-01',
      endsAt: '2027-01-01', curatedReferrers: [vacuum, bobdub] },
  ];
  assert.deepEqual(inviterChoices(fresh, { roster, campaigns, now: Date.parse('2026-06-01') }).map(c => c.wallet), [jolly]);
  const choices = inviterChoices(fresh, { roster, campaigns, now: Date.parse('2026-08-01') });
  assert.deepEqual(choices.map(c => c.wallet), [vacuum, bobdub]);
  assert.deepEqual(choices.find(person => person.wallet === bobdub), { wallet: bobdub, name: 'bobdub' });
  assert.equal(data.contributors.some(person => person.walletAddress?.toLowerCase() === bobdub), false);
  assert.deepEqual(inviterChoices(fresh, { roster, campaigns: [] }), []);
});

test('a referrer who changed wallets keeps their name on the choice a newcomer sees', async () => {
  const { rosterPeople, inviterChoices } = await import('../js/inviter-prompt.mjs');
  const original = '0x29185eb8cfd22aa719529217bfbade61677e0ad2';
  const roster = rosterPeople({ contributors: [{ displayName: 'Jose Cabrera', walletAddress: '0xE4FA0660AA101c000Afd65feC97aa7Ec7a544533',
    previousWalletAddresses: ['0x29185eB8cfD22Aa719529217bFbadE61677e0Ad2'] }] });
  const campaigns = [{ id: 'open', template: 'musician-referral', status: 'published', startsAt: '2026-01-01', endsAt: '2027-01-01',
    curatedReferrers: [original] }];
  assert.deepEqual(inviterChoices(fresh, { roster, campaigns, now: Date.parse('2026-08-01') }), [{ wallet: original, name: 'Jose Cabrera' }]);
});

test('campaign links scope avatars to that campaign and hide closed or invalid offers', async () => {
  const { inviterChoices } = await import('../js/inviter-prompt.mjs');
  const open = { template: 'musician-referral', status: 'published',
    startsAt: '2026-01-01', endsAt: '2027-01-01' };
  const campaigns = [{ ...open, id: 'a', curatedReferrers: [jolly] },
    { ...open, id: 'b', curatedReferrers: [vacuum] },
    { ...open, id: 'paused', status: 'paused', curatedReferrers: [agency] },
    { ...open, id: 'bad-date', startsAt: 'invalid', curatedReferrers: [agency] }];
  const options = { campaigns, now: Date.parse('2026-06-01') };
  assert.deepEqual(inviterChoices(fresh, { ...options, campaignId: 'b' }).map(c => c.wallet), [vacuum]);
  assert.deepEqual(inviterChoices(fresh, { ...options, campaignId: 'paused' }), []);
  assert.deepEqual(inviterChoices(fresh, { ...options, campaignId: 'missing' }), []);
  assert.deepEqual(inviterChoices(fresh, options).map(c => c.wallet), [jolly, vacuum]);
});

test('invitation prefill keeps ENS links and reverse-resolves wallet links without overwriting edits', async () => {
  const { prefillInviterInput } = await import('../js/inviter-prompt.mjs');
  const input = { value: '' };
  await prefillInviterInput(input, 'thejollylama.eth', () => { throw new Error('Already a name'); });
  assert.equal(input.value, 'thejollylama.eth');
  await prefillInviterInput(input, jolly, async () => 'thejollylama.eth');
  assert.equal(input.value, 'thejollylama.eth');
  await prefillInviterInput(input, fresh, async () => null);
  assert.equal(input.value, fresh);
  let resolve;
  const pending = prefillInviterInput(input, jolly, () => new Promise(done => { resolve = done; }));
  input.value = 'another.eth';
  resolve('thejollylama.eth');
  await pending;
  assert.equal(input.value, 'another.eth');
  await assert.rejects(prefillInviterInput(input, jolly, async () => { throw new Error('Offline'); }), /Offline/);
  assert.equal(input.value, jolly);
});

test('curated campaign names are retained when the wallet also appears in the roster', async () => {
  const { inviterChoices } = await import('../js/inviter-prompt.mjs');
  const choices = inviterChoices(fresh, {
    campaigns: [{ template: 'musician-referral', status: 'published',
      startsAt: '2026-01-01', endsAt: '2027-01-01',
      curatedReferrers: [jolly], curatedReferrerNames: { [jolly]: 'thejollylama.eth' } }],
    roster: [{ wallet: jolly, name: 'TheJollyLaMa' }], now: Date.parse('2026-06-01'),
  });
  assert.equal(choices[0].name, 'thejollylama.eth');
});

test('clicking the campaign avatar restores its ENS input repeatedly without signing until confirmation', async t => {
  const { openInviterPrompt } = await import('../js/inviter-prompt.mjs');
  const { _resetEnsClientCache } = await import('../js/ens-client.mjs?v=20261016-ens-worker');
  const previous = { window: global.window, location: global.location, fetch: global.fetch };
  t.after(() => { Object.assign(global, previous); _resetEnsClientCache(); });
  _resetEnsClientCache();
  global.window = { _wallet: { address: fresh }, DecentConfig: { ipfsUploadServiceUrl: 'https://worker.example' } };
  global.location = { search: '?inviter=1&ref=thejollylama.eth' };
  const avatar = 'https://images.example/jolly.png';
  const campaign = { id: 'pilot', template: 'musician-referral', status: 'published',
    startsAt: '2020-01-01', endsAt: '2099-01-01', curatedReferrers: [jolly] };
  global.fetch = async url => {
    const path = String(url);
    if (path.endsWith('contributor-accounts.json')) return { ok: true, json: async () => require('../contributor-accounts.json') };
    if (path.endsWith('/api/promotions')) return { ok: true, json: async () => ({ campaigns: [campaign] }) };
    if (path.includes('/api/ens/lookup?')) return { ok: true, json: async () => ({ results: { [jolly]: 'thejollylama.eth' } }) };
    if (path.includes('/api/ens/records?')) return { ok: true, json: async () => ({ avatar, texts: {} }) };
    throw new Error(`Unexpected request: ${path}`);
  };
  const node = () => ({ children: [], dataset: {}, value: '', listeners: {}, attributes: {},
    classList: { add() {} }, append(...items) { this.children.push(...items); },
    replaceChildren(...items) { this.children = items; },
    setAttribute(key, value) { this.attributes[key] = value; },
    addEventListener(type, fn) { this.listeners[type] = fn; },
    close() {}, remove() {}, showModal() {} });
  const selectors = Object.fromEntries(['.inviter-chips', '[name="other"]', '.inviter-confirm',
    '.inviter-status', '.inviter-info-text', '.inviter-info', '.inviter-skip', '.inviter-guide', 'form']
    .map(selector => [selector, node()]));
  const events = [];
  const doc = { body: node(), dispatchEvent: event => events.push(event),
    createElement(tag) {
      const element = node();
      if (tag === 'dialog') element.querySelector = selector => selectors[selector];
      return element;
    } };
  const result = openInviterPrompt({ record: false, doc });
  await new Promise(resolve => setImmediate(resolve));
  const chips = selectors['.inviter-chips'].children;
  assert.equal(chips.length, 1);
  const chip = chips[0], input = selectors['[name="other"]'];
  assert.equal(chip.children[0].children[0].src, avatar);
  input.value = 'wrong.eth';
  input.listeners.input();
  chip.listeners.click();
  assert.equal(input.value, 'thejollylama.eth');
  assert.equal(chip.attributes['aria-checked'], 'true');
  chip.listeners.click();
  assert.equal(input.value, 'thejollylama.eth');
  assert.equal(selectors['.inviter-confirm'].disabled, false);
  input.value = '';
  input.listeners.input();
  assert.equal(selectors['.inviter-confirm'].disabled, true);
  chip.listeners.click();
  assert.equal(input.value, 'thejollylama.eth');
  assert.equal(events.length, 0, 'selection alone does not save attribution');
  await selectors.form.listeners.submit({ preventDefault() {} });
  assert.equal(await result, jolly);
  assert.equal(events[0].detail.referrer, jolly);
});

test('campaign referrers without ENS still get their linked Discord name and avatar', async t => {
  const { referrerLabel } = await import('../js/inviter-prompt.mjs');
  const { _resetEnsClientCache } = await import('../js/ens-client.mjs?v=20261016-ens-worker');
  const previous = { window: global.window, fetch: global.fetch };
  t.after(() => { Object.assign(global, previous); _resetEnsClientCache(); });
  _resetEnsClientCache();
  global.window = { DecentConfig: { ipfsUploadServiceUrl: 'https://worker.example' } };
  const avatar = 'https://images.example/vacuum.png';
  global.fetch = async url => {
    const path = String(url);
    if (path.includes('/api/ens/lookup?')) return { ok: true, json: async () => ({ results: { [vacuum]: null } }) };
    if (path.endsWith('/api/promotions')) return { ok: true, json: async () => ({}) };
    assert.ok(path.includes(`/api/creator/profile?address=${vacuum}`), path);
    return { ok: true, json: async () => ({ discord: { displayName: 'withinthevacuum', avatarURI: avatar } }) };
  };
  const found = await referrerLabel(vacuum);
  assert.equal(found.wallet, vacuum);
  assert.equal(found.label, 'withinthevacuum');
  assert.equal(found.avatar, avatar);
  assert.deepEqual(found.avatars, [avatar]);
});

test('referrers without an ENS or profile picture show their Canopy avatar, then their first release’s cover art', async t => {
  const { referrerLabel } = await import('../js/inviter-prompt.mjs');
  const { _resetEnsClientCache } = await import('../js/ens-client.mjs?v=20261016-ens-worker');
  const previous = { window: global.window, fetch: global.fetch };
  t.after(() => { Object.assign(global, previous); _resetEnsClientCache(); });
  _resetEnsClientCache();
  const painter = '0x' + '34'.repeat(20), musician = '0x' + '56'.repeat(20);
  global.window = { DecentConfig: { ipfsUploadServiceUrl: 'https://worker.example', ipfsGateway: 'https://gw.example/ipfs/' } };
  const pages = [];
  global.fetch = async url => {
    const path = String(url);
    const json = body => ({ ok: true, json: async () => body });
    if (path.includes('/api/ens/lookup?')) return json({ results: {} });
    if (path.endsWith('/api/promotions')) return json({});
    if (path.includes('/api/creator/profile?')) return json({});
    if (path.endsWith('/decent-creators.json')) return json({ creators: [
      { record: { consent: true, wallet: painter, avatar: 'https://ipfs.io/ipfs/bafkpainter' } },
      { record: { consent: false, wallet: musician, avatar: 'https://images.example/unpublished.png' } }] });
    assert.ok(path.includes('/api/nfts?'), path);
    const params = new URL(path).searchParams;
    pages.push([params.get('wallet'), params.get('offset')]);
    // Newest first; the last page holds their first own release after two older songs that only credit them.
    return json({ total: 27, nfts: params.get('offset') === '0' ? [{ tokenId: 90, creator: musician, image: 'ipfs://bafknewest' }]
      : [{ tokenId: 3, creator: musician, image: 'ipfs://bafkfirst' }, { tokenId: 2, creator: jolly, image: 'ipfs://bafkcredited' },
        { tokenId: 1, creator: jolly, image: 'ipfs://bafkcreditedolder' }] });
  };
  assert.deepEqual((await referrerLabel(painter)).avatars,
    ['https://gw.example/ipfs/bafkpainter', 'https://ipfs.io/ipfs/bafkpainter'], 'retired gateways fall back to the site gateway first');
  const artist = await referrerLabel(musician, { name: 'Musician' });
  assert.equal(artist.avatar, 'https://gw.example/ipfs/bafkfirst');
  assert.deepEqual(artist.avatars, ['bafkfirst', 'bafknewest', 'bafkcreditedolder', 'bafkcredited'].map(cid => `https://gw.example/ipfs/${cid}`));
  assert.deepEqual(pages, [[musician, '0'], [musician, '2']]);
});

test('referral links show the campaign in DCal for closed campaigns and for wallets that need no inviter', async t => {
  const { watchReferralLanding } = await import('../js/inviter-prompt.mjs');
  const previous = { window: global.window, fetch: global.fetch };
  t.after(() => Object.assign(global, previous));
  global.window = { DecentConfig: { ipfsUploadServiceUrl: 'https://worker.example' } };
  const pilot = { id: 'pilot', template: 'musician-referral', status: 'published', startsAt: '2020-01-01', endsAt: '2099-01-01', curatedReferrers: [vacuum] };
  global.fetch = async url => ({ ok: true, json: async () => String(url).endsWith('/api/promotions') ? { campaigns: [pilot] } : {} });
  const events = [];
  const doc = { addEventListener() {}, dispatchEvent: event => events.push(event), createElement() { throw new Error('No card expected'); } };
  await watchReferralLanding({ doc, search: `?promotion=closed-campaign&ref=${jolly}` });
  global.window._wallet = { address: jolly };
  await watchReferralLanding({ doc, search: `?promotion=pilot&ref=${vacuum}` });
  assert.deepEqual(events.map(event => [event.type, event.detail.campaignId]),
    [['open-radio-schedule', 'closed-campaign'], ['open-radio-schedule', 'pilot']]);
});

test('DBusker nudges a first-time Discord uploader once, and stays quiet when the inviter is known', async () => {
  const { createInviterNudge } = await import('../discord-bot/inviter-nudge.js');
  let inviters = [];
  const nudge = createInviterNudge({ siteUrl: 'https://busk.example/app', getState: async () => ({ inviters }),
    getLinked: id => id === '1' ? { address: fresh } : id === '2' ? { address: jolly } : null,
    foundingInvitees: () => new Set([jolly]) });
  const reply = await nudge({ author: { id: '1' } });
  assert.equal(reply.components[0].components[0].url, 'https://busk.example/app/?inviter=1');
  assert.equal(await nudge({ author: { id: '1' } }), null);
  assert.equal(await nudge({ author: { id: '2' } }), null);
  inviters = [{ wallet: fresh }];
  const again = createInviterNudge({ siteUrl: 'https://busk.example', getState: async () => ({ inviters }),
    getLinked: () => ({ address: fresh }), foundingInvitees: () => new Set() });
  assert.equal(await again({ author: { id: '1' } }), null);
  assert.ok(await createInviterNudge({ siteUrl: 'https://busk.example', getState: async () => null,
    getLinked: () => null, foundingInvitees: () => new Set() })({ author: { id: '3' } }));
});

test('every wallet needs a recorded inviter except the root admin and founding roots', async () => {
  const { rosterPeople, needsInviter } = await import('../js/inviter-prompt.mjs');
  const roster = rosterPeople(require('../contributor-accounts.json'));
  const admin = wallet => wallet === jolly;
  assert.equal(needsInviter(fresh, { roster, admin }), true);
  assert.equal(needsInviter(fresh, { roster, admin, inviters: [{ wallet: fresh, referrer: jolly }] }), false);
  assert.equal(needsInviter(jolly, { roster, admin: () => false }), false, 'founding roster inviter counts');
  assert.equal(needsInviter(fresh, { roster, admin: wallet => wallet === fresh }), false);
  assert.equal(needsInviter(agency, { roster, admin }), false, 'the founding root has nobody above it');
  assert.equal(needsInviter(jolly, { roster, admin, journalOnly: true }), true, 'invitation links still show the card to the admin');
});
