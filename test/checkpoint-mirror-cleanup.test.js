const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const DAY = 24 * 60 * 60 * 1000;
const now = Date.parse('2026-12-12T17:00:00Z');
const load = () => import('../discord-bot/checkpoint-mirror-cleanup.js');
const booking = (savedAt, extra = {}) => ({ schemaVersion: 1, revision: 0, bookings: [], escrowScannedThrough: savedAt / 1000,
  ...extra, _checkpoint: { savedAt: new Date(savedAt).toISOString(), historyStartedAt: '2026-10-22T13:26:46.506Z' } });

async function rawCid(bytes) {
  const { CID } = await import('../discord-bot/node_modules/multiformats/dist/src/cid.js');
  const { sha256 } = await import('../discord-bot/node_modules/multiformats/dist/src/hashes/sha2.js');
  return CID.createV1(0x55, await sha256.digest(bytes)).toString();
}

async function fakeKubo(entries, { corrupt } = {}) {
  const blocks = new Map();
  for (const value of entries) {
    const bytes = Buffer.from(typeof value === 'string' ? value : JSON.stringify(value));
    blocks.set(await rawCid(bytes), bytes);
  }
  const pinned = new Set(blocks.keys());
  const unpinned = [];
  let reads = 0;
  const fetchImpl = async url => {
    const route = url.pathname.replace('/api/v0/', '');
    const args = url.searchParams.getAll('arg');
    if (route === 'pin/ls') return new Response(JSON.stringify({ Keys: Object.fromEntries([...pinned].map(cid => [cid, { Type: 'recursive' }])) }));
    if (route === 'block/get') {
      reads++;
      const bytes = blocks.get(args[0]);
      return new Response(corrupt && reads > blocks.size ? Buffer.from('{"tampered":true}') : bytes);
    }
    if (route === 'pin/rm') { for (const cid of args) { pinned.delete(cid); unpinned.push(cid); } return new Response('{}'); }
    return new Response('unknown', { status: 404 });
  };
  return { fetchImpl, blocks, pinned, unpinned };
}

test('only dated mirrored checkpoints are classified; media and other JSON stay untouched (#499)', async () => {
  const { classifyCheckpointBlock } = await load();
  assert.ok(classifyCheckpointBlock(Buffer.from(JSON.stringify(booking(now)))));
  assert.equal(classifyCheckpointBlock(Buffer.from(JSON.stringify({ name: 'Song', image: 'ipfs://bafy', animation_url: 'ipfs://bafy' }))), null);
  assert.equal(classifyCheckpointBlock(Buffer.from([0xff, 0xd8, 0xff, 0xe0])), null, 'JPEG');
  const undated = booking(now); delete undated._checkpoint;
  assert.equal(classifyCheckpointBlock(Buffer.from(JSON.stringify(undated))), null);
});

test('cleanup keeps latest, daily, monthly and the last 48 h, and never merges stores (#499)', async () => {
  const { planMirrorCleanup, checkpointStoreKey } = await load();
  const a = checkpointStoreKey(booking(now));
  const b = checkpointStoreKey({ ...booking(now), routerAddress: '0x' + '1'.repeat(40) });
  assert.notEqual(a, b);
  const entries = [
    { cid: 'latest', store: a, savedAt: now - 1000 },
    { cid: 'recent', store: a, savedAt: now - 2000 },
    { cid: 'day-newest', store: a, savedAt: now - 3 * DAY },
    { cid: 'day-older', store: a, savedAt: now - 3 * DAY - 1000 },
    { cid: 'other-store', store: b, savedAt: now - 3 * DAY - 2000 },
  ];
  const { superseded } = planMirrorCleanup(entries, { now });
  assert.deepEqual(superseded.map(entry => entry.cid), ['day-older']);
});

test('apply archives superseded checkpoints to a CAR that verifies, then unpins only those (#499)', async () => {
  const { runMirrorCleanup, verifyCarBytes } = await load();
  const archiveDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mirror-cleanup-'));
  const old = [booking(now - 5 * DAY), booking(now - 5 * DAY - 1000), booking(now - 5 * DAY - 2000)];
  const kubo = await fakeKubo([...old, booking(now - 1000), '{"name":"metadata"}', 'not json']);
  const result = await runMirrorCleanup({ archiveDir, apply: true, now, fetchImpl: kubo.fetchImpl });
  assert.equal(result.unpinned, 2);
  assert.equal(kubo.pinned.size, 4, 'latest, day keeper, metadata and media stay pinned');
  const manifest = JSON.parse(fs.readFileSync(path.join(result.archiveDir, 'manifest.json'), 'utf8'));
  const car = fs.readFileSync(path.join(result.archiveDir, manifest.archives[0].file));
  const verified = verifyCarBytes(car);
  assert.deepEqual([...verified].sort(), [...kubo.unpinned].sort());
  for (const cid of verified) assert.ok(kubo.blocks.has(cid));
  fs.rmSync(archiveDir, { recursive: true });
});

test('a block that fails its hash check stops the run before anything is unpinned (#499)', async () => {
  const { runMirrorCleanup, verifyCarBytes, carHeader, carBlock } = await load();
  const archiveDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mirror-cleanup-'));
  const kubo = await fakeKubo([booking(now - 5 * DAY), booking(now - 5 * DAY - 1000), booking(now - 1000)], { corrupt: true });
  await assert.rejects(runMirrorCleanup({ archiveDir, apply: true, now, fetchImpl: kubo.fetchImpl }), /wrong bytes/);
  assert.equal(kubo.unpinned.length, 0);
  const { CID } = await import('../discord-bot/node_modules/multiformats/dist/src/cid.js');
  const cid = CID.parse(await rawCid(Buffer.from('a')));
  assert.throws(() => verifyCarBytes(Buffer.concat([carHeader([cid]), carBlock(cid, Buffer.from('b'))])), /hash check/);
  fs.rmSync(archiveDir, { recursive: true });
});
