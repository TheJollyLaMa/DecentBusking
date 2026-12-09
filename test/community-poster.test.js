const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createRequire } = require('node:module');
const botRequire = createRequire(path.join(__dirname, '../discord-bot/package.json'));
const { Collection } = botRequire('discord.js');

const saturdayAfterNoon = Date.parse('2026-12-12T18:00:00Z');
const promotions = { campaigns: [
  { status: 'published', title: 'Primordial Pins Reward Campaign', endsAt: '2026-12-21T17:00:00.000Z' },
  { status: 'published', title: 'Hold the Canopy · test', endsAt: '2026-12-21T17:00:00.000Z' },
  { status: 'published', title: 'Expired Referral', endsAt: '2026-12-01T17:00:00.000Z' },
  { status: 'archived', title: 'Old Pins', endsAt: '2026-12-30T17:00:00.000Z' },
] };
const bookings = { bookings: [
  { status: 'paid', displayName: 'withinthevacuum', title: 'Friday Live', startUtc: '2026-12-19T01:00:00.000Z' },
  { status: 'draft', displayName: 'Unpaid', title: 'Draft', startUtc: '2026-12-18T01:00:00.000Z' },
] };

async function inbox({ artLimit = 2, art = async () => ({ bytes: Buffer.from('art'), type: 'image/png', taskId: 't' }) } = {}) {
  const { createCommunityPoster } = await import('../discord-bot/community-poster.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'poster-'));
  let time = Date.parse('2026-12-10T15:00:00Z');
  const artCalls = [];
  const html = [];
  const poster = createCommunityPoster({ dir, siteUrl: 'https://thejollylama.github.io/DecentBusking',
    getPromotions: async () => promotions, getLiveBookings: async () => bookings,
    runwayApiKey: 'runway', weeklyArtLimit: artLimit,
    fetchImpl: async () => ({ ok: true, json: async () => ({ items: [
      { title: 'Add paid long-form DJuke slots', repository_url: 'https://api.github.com/repos/TheJollyLaMa/DecentBusking' }] }) }),
    generateArt: async options => { artCalls.push(options); return art(options); },
    render: async markup => { html.push(markup); return Buffer.from('png'); },
    now: () => time, log: { log() {}, warn() {}, error() {} } });
  await poster.ready;
  return { poster, dir, artCalls, html, time: value => { time = value; } };
}

test('posterWeek drafts Saturday noon ET and rolls to next Monday after the delivery window', async () => {
  const { posterWeek } = await import('../discord-bot/community-poster.js');
  const week = posterWeek(Date.parse('2026-12-09T20:00:00Z'));
  assert.equal(week.date, '2026-12-14');
  assert.equal(new Date(week.draftAt).toISOString(), '2026-12-12T17:00:00.000Z');
  assert.equal(new Date(week.postAt).toISOString(), '2026-12-14T14:00:00.000Z');
  assert.equal(posterWeek(Date.parse('2026-12-14T14:30:00Z')).date, '2026-12-14');
  assert.equal(posterWeek(Date.parse('2026-12-14T15:00:00Z')).date, '2026-12-21');
});

test('drafts appear only after Saturday noon, carry real campaigns and paid shows, and wait for approval', async () => {
  const f = await inbox();
  await f.poster.tick();
  assert.equal((await f.poster.inbox()).poster, null);
  f.time(saturdayAfterNoon);
  await f.poster.tick();
  const { poster } = await f.poster.inbox();
  assert.equal(poster.status, 'draft');
  assert.deepEqual(poster.digest.campaigns.map(c => c.title), ['Primordial Pins Reward Campaign']);
  assert.deepEqual(poster.digest.live.map(b => b.performer), ['withinthevacuum']);
  assert.match(f.html[0], /Primordial Pins Reward Campaign/);
  assert.doesNotMatch(f.html[0], /Hold the Canopy|Expired Referral|Unpaid/);
  assert.equal(poster.artSource, 'runway');
  assert.match(f.artCalls[0].promptText, /no text/i);
  assert.deepEqual(await f.poster.badge(), { awaiting: 1, week: '2026-12-14' });
  assert.equal(await f.poster.approvedFor('2026-12-14'), null);
  await f.poster.command({ action: 'approve' });
  const approved = await f.poster.approvedFor('2026-12-14');
  assert.ok(fs.existsSync(approved.file));
  assert.equal((await f.poster.badge()).awaiting, 0);
  await f.poster.command({ action: 'deny' });
  assert.equal(await f.poster.approvedFor('2026-12-14'), null);
  await f.poster.tick();
  assert.equal(f.artCalls.length, 1, 'a denied week is not regenerated automatically');
});

test('refresh applies the admin prompt, and Runway spend stops at the weekly cap with fallback art', async () => {
  const f = await inbox({ artLimit: 1 });
  f.time(saturdayAfterNoon);
  await f.poster.generate('2026-12-14', { subject: 'custom', tweak: 'feature the phone booth' });
  await f.poster.generate('2026-12-14');
  assert.equal(f.artCalls.length, 1);
  assert.match(f.artCalls[0].promptText, /feature the phone booth/);
  const { poster, artBudget } = await f.poster.inbox();
  assert.equal(poster.artSource, 'library');
  assert.deepEqual(artBudget, { limit: 1, used: 1 });
  assert.equal(poster.versions, 2);
  await assert.rejects(f.poster.generate('2026-12-14', { subject: 'custom', tweak: '' }), /custom subject needs a prompt/);
});

test('Runway failures still produce a reviewable draft with fallback art', async () => {
  const f = await inbox({ art: async () => { throw new Error('reserve reached'); } });
  f.time(saturdayAfterNoon);
  await f.poster.tick();
  const { poster } = await f.poster.inbox();
  assert.equal(poster.status, 'draft');
  assert.equal(poster.artSource, 'library');
});

test('Monday reminder posts only the approved poster and skips unapproved weeks', async () => {
  const { createCommunityReminder } = await import('../discord-bot/community-reminder.js');
  const channel = { id: '943117480883265539', name: 'themessagebox', guild: { id: '943117480883265536' },
    isTextBased: () => true, permissionsFor: () => ({ has: () => true }),
    messages: { fetch: async () => new Collection() }, sends: [],
    send: async payload => { channel.sends.push(payload); return { id: '123456789012345678' }; } };
  const client = { user: { id: 'bot' }, isReady: () => true, channels: { fetch: async () => channel } };
  let approved = null;
  const posted = [];
  const writes = [];
  const reminder = createCommunityReminder({ store: { restore: async () => null,
      save: async state => { writes.push(state); return 'ipfs://receipt'; } },
    getClient: () => client, canAnnounce: () => true, siteUrl: 'https://thejollylama.github.io/DecentBusking/',
    getPoster: async () => approved, onPosted: async (...args) => posted.push(args),
    now: () => Date.parse('2026-12-14T14:05:00Z'), log: { log() {}, error() {} } });
  await reminder.ready;
  await reminder.tick();
  assert.equal(channel.sends.length, 0);
  assert.equal(writes.length, 0);
  approved = { file: '/tmp/poster.png', copy: { headline: 'Busk the Cosmos', tagline: 'Come play.' },
    digest: { campaigns: [{ title: 'Primordial Pins Reward Campaign', ends: 'Dec 21' }],
      live: [{ performer: 'withinthevacuum', when: 'Fri 8:00 PM' }] } };
  await reminder.tick();
  assert.equal(channel.sends.length, 1);
  const [message] = channel.sends;
  assert.match(message.content, /^@everyone \*\*Busk the Cosmos\*\*/);
  assert.equal(message.files[0].attachment, '/tmp/poster.png');
  assert.match(message.embeds[0].fields[0].value, /Primordial Pins Reward Campaign — ends Dec 21/);
  assert.match(message.embeds[0].fields[1].value, /withinthevacuum — Fri 8:00 PM ET/);
  assert.equal(message.embeds[0].footer.text, 'decent-community-monday:2026-12-14');
  assert.deepEqual(posted, [['2026-12-14', '123456789012345678']]);
});
