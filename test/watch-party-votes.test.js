const test = require('node:test');
const assert = require('node:assert/strict');

let createWatchPartyVotes;
test.before(async () => { ({ createWatchPartyVotes } = await import('../discord-bot/watch-party-votes.js')); });

const start = Date.parse('2026-12-15T20:00:00Z');
const party = (id, startUtc) => ({ id, type: 'watch_party', youtubeId: 'dQw4w9WgXcQ', videoTitle: 'Song',
  startUtc: new Date(startUtc).toISOString(), endUtc: new Date(startUtc + 3600_000).toISOString() });
const A = 'listener-aaaaaaaaaaaaaa';
const B = 'listener-bbbbbbbbbbbbbb';

function votes(events, clock, saved = []) {
  return createWatchPartyVotes({ getEvents: () => events, now: () => clock.now, save: async s => saved.push(s), saveDelayMs: 60_000 });
}

test('a listener can vote, change and clear; this airing and all time stay in step', async () => {
  const clock = { now: start + 60_000 };
  const service = votes([party('wp-1', start)], clock);
  await service.vote({ eventId: 'wp-1', voterId: A, vote: 1 });
  await service.vote({ eventId: 'wp-1', voterId: B, vote: 1 });
  let result = await service.vote({ eventId: 'wp-1', voterId: A, vote: -1 });
  assert.deepEqual([result.thisTime, result.allTime, result.yourVote], [{ up: 1, down: 1 }, { up: 1, down: 1, plays: 1 }, -1]);
  result = await service.vote({ eventId: 'wp-1', voterId: A, vote: 0 });
  assert.deepEqual(result.thisTime, { up: 1, down: 0 });
  assert.equal((await service.tally({ eventId: 'wp-1', voterId: B })).yourVote, 1);
});

test('votes only count during the airing and its half-hour afterglow', async () => {
  const clock = { now: start - 60_000 };
  const service = votes([party('wp-1', start)], clock);
  await assert.rejects(service.vote({ eventId: 'wp-1', voterId: A, vote: 1 }), { statusCode: 400 });
  clock.now = start + 3600_000 + 31 * 60_000;
  await assert.rejects(service.vote({ eventId: 'wp-1', voterId: A, vote: 1 }), { statusCode: 400 });
  await assert.rejects(service.vote({ eventId: 'missing', voterId: A, vote: 1 }), { statusCode: 400 });
});

test('a repeat airing shows its own count beside the earlier airings, and survives a restart', async () => {
  const clock = { now: start + 60_000 };
  const events = [party('wp-1', start), party('wp-2', start + 86_400_000), party('wp-3', start + 2 * 86_400_000)];
  const saved = [];
  const first = votes(events, clock, saved);
  await first.vote({ eventId: 'wp-1', voterId: A, vote: 1 });
  clock.now += 86_400_000;
  await first.recordAiring('wp-2');
  await first.vote({ eventId: 'wp-2', voterId: A, vote: -1 });
  await first.flush();
  const second = createWatchPartyVotes({ getEvents: () => events, now: () => clock.now, restore: async () => saved.at(-1) });
  const result = await second.tally({ eventId: 'wp-2' });
  assert.deepEqual([result.thisTime, result.before], [{ up: 0, down: 1 }, { up: 1, down: 0, plays: 1 }]);
  await second.recordAiring('wp-3');
  assert.deepEqual(await second.leaderboard(), [{ videoKey: 'youtube:dQw4w9WgXcQ', title: 'Song', up: 1, down: 1, plays: 3, score: 0 }]);
});
