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

test('weekly DVert facts fail visibly when the public GitHub source is unavailable', async () => {
  const { collectPosterDigest } = await import('../discord-bot/community-poster.js');
  await assert.rejects(collectPosterDigest({
    date: '2026-12-14', subject: 'agency', getPromotions: async () => promotions,
    getLiveBookings: async () => bookings, strict: true,
    fetchImpl: async () => new Response('unavailable', { status: 503 }),
  }), /GitHub weekly update lookup failed \(503\)/);
});

test('Runway still generation can resume a timed-out task without submitting another task', async () => {
  const { generateRunwayArt } = await import('../discord-bot/community-poster.js');
  let starts = 0, polls = 0;
  const fetchImpl = async url => {
    if (String(url).endsWith('/organization')) return Response.json({ creditBalance: 208 });
    if (String(url).endsWith('/text_to_image')) { starts++; return Response.json({ id: 'runway-task-123' }); }
    if (String(url).endsWith('/tasks/runway-task-123')) {
      polls++;
      return Response.json(polls === 1 ? { status: 'RUNNING', progress: 0.7 }
        : { status: 'SUCCEEDED', progress: 1, output: ['https://runway.example/still.png'] });
    }
    if (String(url) === 'https://runway.example/still.png') return new Response('png', { headers: { 'content-type': 'image/png' } });
    throw new Error(`Unexpected Runway URL: ${url}`);
  };
  let task;
  await assert.rejects(generateRunwayArt({ apiKey: 'fixture', promptText: 'A still', fetchImpl, timeoutMs: 1,
    sleep: async () => new Promise(resolve => setTimeout(resolve, 2)),
    onTask: value => { task = value; } }), /Runway task runway-task-123 timed out/);
  const updates = [];
  const art = await generateRunwayArt({ apiKey: 'fixture', promptText: 'A still', fetchImpl, timeoutMs: 100,
    sleep: async () => {}, resumeTaskId: task.taskId, balanceBefore: task.balanceBefore,
    onProgress: update => updates.push(update) });
  assert.equal(starts, 1);
  assert.equal(art.taskId, 'runway-task-123');
  assert.equal(art.bytes.toString(), 'png');
  assert.deepEqual(updates, [{ taskId: 'runway-task-123', status: 'SUCCEEDED', progress: 1 }]);
});

test('Runway resumes a silent first-to-last move after a polling interruption without buying another video', async () => {
  const { generateRunwayVideo } = await import('../discord-bot/community-poster.js');
  const requests = [], updates = [];
  let polls = 0;
  const fetchImpl = async (url, init) => {
    if (url.endsWith('/organization')) return Response.json({ creditBalance: 222 });
    if (url.endsWith('/image_to_video')) {
      requests.push(JSON.parse(init.body));
      return Response.json({ id: 'move-1' });
    }
    if (url.endsWith('/tasks/move-1')) {
      if (++polls === 1) return Response.json({ status: 'RUNNING', progress: 0.79 });
      if (polls === 2) throw new Error('Connection interrupted');
      return Response.json({ status: 'SUCCEEDED', progress: 1, output: ['https://runway.example/move.mp4'] });
    }
    if (url === 'https://runway.example/move.mp4') return new Response('motion');
    throw new Error(`Unexpected Runway URL: ${url}`);
  };
  let taskId;
  const config = { apiKey: 'fixture', seconds: 8, fetchImpl, sleep: async () => {},
    onTask: task => { taskId = task.taskId; }, onProgress: job => updates.push(job.progress) };
  await assert.rejects(generateRunwayVideo({ ...config, promptImage: 'first.jpg', lastImage: 'last.jpg', promptText: 'Drift' }),
    /Connection interrupted/);
  const result = await generateRunwayVideo({ ...config, resumeTaskId: taskId, resumeMotion: true });
  assert.equal(requests.length, 1);
  assert.equal(requests[0].audio, false);
  assert.deepEqual(requests[0].promptImage, [{ uri: 'first.jpg', position: 'first' }, { uri: 'last.jpg', position: 'last' }]);
  assert.deepEqual(updates, [0.79, 1]);
  assert.deepEqual([result.taskId, result.creditsSpent, result.bytes.toString()], ['move-1', 72, 'motion']);
});

test('a move with art references films on Kling 4.0, rounds its reserve up and reports what Runway billed', async () => {
  const { generateRunwayVideo } = await import('../discord-bot/community-poster.js');
  const requests = [];
  let balance = 275, outcome = { status: 'SUCCEEDED', progress: 1, output: ['https://runway.example/art.mp4'], cost: { credits: 126 } };
  const fetchImpl = async (url, init) => {
    if (url.endsWith('/organization')) return Response.json({ creditBalance: balance });
    if (url.endsWith('/image_to_video')) {
      requests.push(JSON.parse(init.body));
      return Response.json({ id: 'art-move' });
    }
    if (url.endsWith('/tasks/art-move')) return Response.json(outcome);
    if (url === 'https://runway.example/art.mp4') return new Response('motion');
    throw new Error(`Unexpected Runway URL: ${url}`);
  };
  const move = { apiKey: 'fixture', seconds: 8, fetchImpl, sleep: async () => {}, promptImage: 'first.jpg', lastImage: 'last.jpg',
    promptText: 'Snow becomes the emblem', references: ['art-a.jpg', 'art-b.jpg'] };
  await assert.rejects(generateRunwayVideo(move), /would dip under the 150-credit reserve/, '8 s × 15.7 rounds up to 126, so it needs 276');
  assert.equal(requests.length, 0);
  balance = 276;
  const result = await generateRunwayVideo(move);
  assert.deepEqual(requests, [{ model: 'kling_4', promptImage: [{ uri: 'first.jpg', position: 'first' },
    { uri: 'last.jpg', position: 'last' }], references: [{ uri: 'art-a.jpg' }, { uri: 'art-b.jpg' }],
  promptText: 'Snow becomes the emblem', ratio: 'auto_720p', duration: 8 }]);
  assert.deepEqual([result.creditsSpent, result.creditsBilled], [126, 126]);
  outcome = { status: 'FAILED', failure: 'Invalid input', cost: { credits: 0 } };
  await assert.rejects(generateRunwayVideo(move), error => error.creditsBilled === 0 && /Runway task FAILED: Invalid input/.test(error.message));
});

async function inbox({ artLimit = 2, art = async () => ({ bytes: Buffer.from('art'), type: 'image/png', taskId: 't', creditsSpent: 8, balanceAfter: 744 }),
  posted = {}, editPosted = null, balance = 752, usage = null } = {}) {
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
    readBalance: async () => balance, ...(usage ? { readUsage: usage } : {}), getPostedMessageId: async date => posted[date] || null, editPosted,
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

test('a long admin direction reaches Runway whole, ending included, within the 1000-character prompt', async () => {
  const f = await inbox();
  f.time(saturdayAfterNoon);
  const direction = `Pinners tend a glowing IPFS constellation; ${'swirling light '.repeat(30)}and USDC, ETH and supporter tokens rain down.`;
  assert.ok(direction.length > 400 && direction.length <= 600);
  await f.poster.generate('2026-12-14', { subject: 'custom', tweak: direction });
  const prompt = f.artCalls[0].promptText;
  assert.ok(prompt.includes(direction), 'the whole direction, including its last sentence, is in the prompt');
  assert.doesNotMatch(prompt, /phone booth/, 'the direction replaces the default scene');
  assert.ok(prompt.length <= 1000);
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

test('the posted Monday poster can be revised: hide a campaign, follow a new direction, and update Discord in place', async () => {
  const edits = [];
  const seeded = { campaigns: [...promotions.campaigns,
    { status: 'published', title: 'Seed Referral Campaign', endsAt: '2026-12-13T13:00:00.000Z', template: 'referral', asset: 'eth' }] };
  const f = await inbox({ posted: { '2026-12-07': '1579497890693251195' },
    editPosted: async (date, approved) => { edits.push([date, approved]); return '1579497890693251195'; } });
  const original = promotions.campaigns;
  promotions.campaigns = seeded.campaigns;
  try {
    const view = await f.poster.inbox();
    assert.deepEqual(view.targets.map(t => [t.date, t.kind]), [['2026-12-14', 'upcoming'], ['2026-12-07', 'live']]);
    assert.equal(view.week, '2026-12-14', 'the upcoming poster stays the default');
    const direction = 'IPFS pinners and referrals rain USDC, ETH and supporter tokens on the Decent people';
    await f.poster.command({ action: 'refresh', date: '2026-12-07', subject: 'custom', tweak: direction,
      hidden: ['Seed Referral Campaign'] });
    for (let i = 0; i < 50 && (await f.poster.inbox('2026-12-07')).generating; i++) await new Promise(r => setTimeout(r, 10));
    const live = await f.poster.inbox('2026-12-07');
    assert.equal(live.kind, 'live');
    assert.equal(live.poster.status, 'draft');
    assert.deepEqual(live.poster.digest.campaigns.map(c => c.title), ['Primordial Pins Reward Campaign']);
    assert.ok(live.poster.digest.campaignOptions.includes('Seed Referral Campaign'), 'hidden campaigns stay toggleable');
    assert.doesNotMatch(f.html.at(-1), /Seed Referral|Live at the Corner/);
    assert.match(f.artCalls.at(-1).promptText, /Scene \(follow closely\): IPFS pinners/);
    assert.doesNotMatch(f.artCalls.at(-1).promptText, /phone booth/, 'a direction replaces the default scene');
    assert.deepEqual(live.poster.spend, { credits: 8, images: 1, copyTokens: 0 });
    await assert.rejects(f.poster.command({ action: 'deny', date: '2026-12-07' }), /stays up/);
    await f.poster.command({ action: 'approve', date: '2026-12-07' });
    assert.equal(edits.length, 1);
    assert.equal(edits[0][0], '2026-12-07');
    assert.ok(fs.existsSync(edits[0][1].file));
    assert.equal((await f.poster.inbox('2026-12-07')).poster.status, 'posted');
    await assert.rejects(f.poster.command({ action: 'approve', date: '2026-12-07' }), /already the one in Discord/);
    await assert.rejects(f.poster.command({ action: 'refresh', date: '2026-11-30' }), /can no longer be changed/);
  } finally {
    promotions.campaigns = original;
  }
});

test('word edits are free, keep the art, and the inbox reports Runway costs and repaints left', async () => {
  const f = await inbox({ artLimit: 4, balance: 182 });
  f.time(saturdayAfterNoon);
  await f.poster.generate('2026-12-14');
  const before = await f.poster.inbox();
  assert.equal(before.costs.creditsPerArt, 8);
  assert.equal(before.costs.repaintsLeft, 3, '4-image limit minus 1 used, and 744 credits easily covers it');
  const edited = await f.poster.command({ action: 'edit', text: { headline: 'Rain on the Pinners', tagline: 'Pin, refer, earn.',
    highlights: ['Pinners earn ETH', '', 'Referrals bring the crowd'] } });
  assert.equal(edited.versions, 2);
  assert.equal(edited.copy.headline, 'Rain on the Pinners');
  assert.deepEqual(edited.copy.highlights, ['Pinners earn ETH', 'Referrals bring the crowd']);
  assert.equal(f.artCalls.length, 1, 'no Runway call for a word edit');
  assert.match(f.html.at(-1), /data:image\/png;base64,YXJ0/, 'the previous Runway art is reused');
  assert.deepEqual(edited.spend, { credits: 8, images: 1, copyTokens: 0 });
  await assert.rejects(f.poster.command({ action: 'edit', text: { headline: ' ' } }), /headline cannot be empty/);
});

test('poster art is tagged for Runway and the inbox shows Runway\'s own ledger, including outside repaints', async () => {
  const usageCalls = [];
  const f = await inbox({ artLimit: 4, posted: { '2026-12-07': 'msg-1' }, usage: async options => {
    usageCalls.push(options);
    return { through: '2026-12-09', total: 188, byPoster: { '2026-12-07': 16 } };
  } });
  f.time(Date.parse('2026-12-09T22:30:00Z'));
  await f.poster.command({ action: 'refresh', date: '2026-12-07', tweak: 'IPFS pinners' });
  assert.deepEqual(f.artCalls[0].tags, ['app:decentbusking', 'poster:2026-12-07']);
  const { costs } = await f.poster.inbox('2026-12-07');
  assert.deepEqual(costs.ledger, { from: '2026-11-30', through: '2026-12-09', poster: 16, all: 188, error: null });
  assert.deepEqual(usageCalls.at(-1), { apiKey: 'runway', startDate: '2026-11-30', beforeDate: '2026-12-10', fetchImpl: usageCalls.at(-1).fetchImpl });
  const failing = await inbox({ usage: async () => { throw new Error('Runway usage check failed (503)'); } });
  assert.match((await failing.poster.inbox()).costs.ledger.error, /503/);
});

test('readRunwayUsage totals every model and splits spend by poster tag', async () => {
  const { readRunwayUsage } = await import('../discord-bot/community-poster.js');
  let sent;
  const usage = await readRunwayUsage({ apiKey: 'k', startDate: '2026-11-30', beforeDate: '2026-12-10', fetchImpl: async (url, init) => {
    sent = { url, body: JSON.parse(init.body) };
    return { ok: true, json: async () => ({
      results: [{ date: '2026-12-08', usedCredits: [{ model: 'gen4_image', amount: 120 }] },
        { date: '2026-12-09', usedCredits: [{ model: 'gen4_image', amount: 16 }, { model: 'gen4_turbo', amount: 50 }] }],
      resultsByTag: [{ date: '2026-12-08', usedCredits: [{ tag: null, amount: 120 }] },
        { date: '2026-12-09', usedCredits: [{ tag: 'poster:2026-12-07', amount: 16 }, { tag: null, amount: 50 }] }] }) };
  } });
  assert.match(sent.url, /\/organization\/usage$/);
  assert.equal(sent.body.groupBy, 'tag:poster');
  assert.deepEqual(usage, { through: '2026-12-09', total: 186, byPoster: { '2026-12-07': 16 } });
});

test('repaints left respects the credit reserve', async () => {
  const f = await inbox({ artLimit: 4, balance: 170 });
  assert.equal((await f.poster.inbox()).costs.repaintsLeft, 2, '(170 - 150) / 8 = 2');
});

test('a revision edits the posted Discord message in place without a new ping and drops an empty live board', async () => {
  const { createCommunityReminder, buildCommunityReminder } = await import('../discord-bot/community-reminder.js');
  const edits = [];
  const message = { edit: async payload => { edits.push(payload); return message; } };
  const channel = { id: '943117480883265539', name: 'themessagebox', guild: { id: '943117480883265536' },
    isTextBased: () => true, permissionsFor: () => ({ has: () => true }), send: async () => ({}),
    messages: { fetch: async id => { assert.equal(id, '1579497890693251195'); return message; } } };
  const client = { user: { id: 'bot' }, isReady: () => true, channels: { fetch: async () => channel } };
  const reminder = createCommunityReminder({ store: { restore: async () => ({ schemaVersion: 1, channelId: '943117480883265539',
      deliveries: [{ date: '2026-12-07', status: 'sent', nonce: 'a'.repeat(24), createdAt: 1, messageId: '1579497890693251195' }] }),
    save: async () => 'ipfs://receipt' }, getClient: () => client, canAnnounce: () => true,
    siteUrl: 'https://thejollylama.github.io/DecentBusking/', now: () => Date.parse('2026-12-09T22:00:00Z'), log: { log() {}, error() {} } });
  assert.equal(await reminder.postedMessageId('2026-12-07'), '1579497890693251195');
  assert.equal(await reminder.postedMessageId('2026-12-14'), null);
  const approved = { file: '/tmp/poster.png', copy: { headline: 'Rain on the Pinners', tagline: 'Pin, refer, earn.' },
    digest: { campaigns: [{ title: 'Primordial Pins Reward Campaign', ends: 'Dec 21' }], live: [] } };
  assert.equal(await reminder.editPosted('2026-12-07', approved), '1579497890693251195');
  assert.deepEqual(edits[0].allowedMentions, { parse: [] });
  assert.deepEqual(edits[0].attachments, []);
  assert.equal(edits[0].files[0].attachment, '/tmp/poster.png');
  assert.deepEqual(edits[0].embeds[0].fields.map(f => f.name), ['💸 Earn this week']);
  await assert.rejects(reminder.editPosted('2026-12-14', approved), /no posted Monday message/);
  const withLive = buildCommunityReminder('2026-12-14', 'https://thejollylama.github.io/DecentBusking/',
    { ...approved, digest: { ...approved.digest, live: [{ performer: 'withinthevacuum', when: 'Fri 8:00 PM' }] } });
  assert.equal(withLive.embeds[0].fields.length, 2);
});
