const test = require('node:test');
const assert = require('node:assert/strict');

test('network summary counts actual registrations and recent successes, never a fictional swarm', async () => {
  const { pinnerHealth, pinnerNetworkSummary } = await import('../js/pinner-network-view.mjs');
  const now = Date.parse('2026-11-26T10:00:00Z');
  const active = { status: 'active', lastVerifiedAt: new Date(now - 60000).toISOString(), qualified: true, lastCheck: { ok: true } };
  assert.deepEqual(pinnerNetworkSummary({ participants: [] }, now), { enrolled: 0, approved: 0, verified: 0, qualified: 0 });
  const stale = { ...active, lastVerifiedAt: '2026-11-20T10:00:00Z', qualified: false };
  const degraded = { ...active, lastCheck: { ok: false }, qualified: false };
  assert.equal(pinnerHealth(stale, now), 'unverified');
  assert.equal(pinnerHealth(degraded, now), 'degraded');
  assert.equal(pinnerHealth({ ...active, lastVerifiedAt: new Date(now + 60000).toISOString() }, now), 'unverified');
  assert.deepEqual(pinnerNetworkSummary({ participants: [active, stale, degraded, { status: 'pending' }, { status: 'suspended' }] }, now),
    { enrolled: 5, approved: 3, verified: 1, qualified: 1 });
});

test('cost estimate uses incremental electricity plus hosting and rejects invalid hours or costs', async () => {
  const { monthlyPinnerCost } = await import('../js/pinner-network-view.mjs');
  assert.ok(Math.abs(monthlyPinnerCost({ watts: 10, hoursPerDay: 24, pricePerKwh: 0.15, hosting: 0 }) - 1.08) < 0.00001);
  assert.equal(monthlyPinnerCost({ watts: '0', hoursPerDay: '24', pricePerKwh: '0.2', hosting: '5' }), 5);
  for (const changes of [{ watts: -1 }, { hoursPerDay: 25 }, { pricePerKwh: '' }, { hosting: 'NaN' }]) {
    assert.throws(() => monthlyPinnerCost({ watts: 10, hoursPerDay: 24, pricePerKwh: 0.15, hosting: 0, ...changes }), /nonnegative/);
  }
});

test('earnings projection splits the pot, adds hardware and internet, and finds break-even', async () => {
  const { projectPinnerEarnings } = await import('../js/pinner-network-view.mjs');
  const base = { weeklyPot: 24, pinners: 2, hardware: 260, internet: 60, internetShare: 50, watts: 0, hoursPerDay: 24, pricePerKwh: 0.15, otherMonthly: 4, months: 24 };
  const result = projectPinnerEarnings(base);
  assert.equal(result.weekly, 12);
  assert.equal(result.monthlyCost, 34);
  assert.equal(result.points.length, 25);
  assert.equal(result.points[0].net, -260);
  assert.ok(Math.abs(result.breakEvenMonth - 260 / 18) < 1e-9);
  assert.ok(Math.abs(result.final - (18 * 24 - 260)) < 1e-9);
  assert.equal(projectPinnerEarnings({ ...base, pinners: 6 }).breakEvenMonth, null);
  for (const changes of [{ pinners: 0 }, { internetShare: 101 }, { months: 1.5 }, { hardware: -1 }, { weeklyPot: '' }]) {
    assert.throws(() => projectPinnerEarnings({ ...base, ...changes }), /nonnegative/);
  }
});

test('IPFS station identity prefers ENS, falls back to Discord, and always has a readable name', async () => {
  const { stationIdentity } = await import('../js/pinner-identity.mjs');
  const wallet = '0x807061df657a7697c04045da7d16d941861caabc';
  const discord = { discord: { displayName: 'Vac', avatarURI: 'https://cdn.discordapp.com/a.png', bannerURI: 'https://cdn.discordapp.com/b.png' } };
  const withEns = stationIdentity(wallet, discord, { name: 'jolly.eth', avatarURI: 'ipfs://bafyavatar', bannerURI: '' }, 'https://gw.test/ipfs/');
  assert.equal(withEns.name, 'jolly.eth');
  assert.deepEqual(withEns.avatar, ['https://gw.test/ipfs/bafyavatar', 'https://cdn.discordapp.com/a.png']);
  assert.equal(withEns.banner, 'https://cdn.discordapp.com/b.png');
  const discordOnly = stationIdentity(wallet, discord, null);
  assert.equal(discordOnly.name, 'Vac');
  assert.deepEqual(discordOnly.avatar, ['https://cdn.discordapp.com/a.png']);
  const bare = stationIdentity(wallet, {}, null);
  assert.equal(bare.name, '0x8070…aabc');
  assert.deepEqual(bare.avatar, []);
  assert.equal(bare.banner, '');
});
