import 'dotenv/config';
import { createHash } from 'node:crypto';
import { mkdir, open, readFile, rename, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { CID } from 'multiformats/cid';
import * as Digest from 'multiformats/hashes/digest';
import { CHECKPOINT_MIRROR_MAX_BYTES } from './checkpoint-mirror.js';
import { assertMirrorableCheckpoint } from './checkpoint-mirror-client.js';
import { checkpointSavedAt, planCheckpointRetention } from './checkpoint-mirror-retention.js';

// Applies the owner-approved #499 policy to the operator mirror: archive every superseded checkpoint to a
// verified CAR file, then unpin it. Media, unknown pins and anything not proven a checkpoint stay pinned.
const RAW = 0x55;
const SHA256 = 0x12;
const RECENT_KEEP_MS = 48 * 60 * 60 * 1000;
const CAR_BLOCKS = 50_000;
const IDENTITY_FIELDS = ['schema', 'schemaVersion', 'routerAddress', 'chainId', 'startBlock', 'instanceId', 'wallet', 'application'];

export const DEFAULT_ARCHIVE_DIR = path.join(homedir(), 'DecentBusking-archive', 'checkpoints');

/** Groups versions of one store. Splitting a store is harmless (more is kept); merging two is not, so be specific. */
export function checkpointStoreKey(snapshot) {
  const shape = Object.keys(snapshot).filter(key => key !== '_checkpoint').sort().join(',');
  const identity = IDENTITY_FIELDS.filter(key => ['string', 'number'].includes(typeof snapshot[key]))
    .map(key => `${key}=${snapshot[key]}`).join(';');
  return `${shape}|${identity}|${snapshot._checkpoint?.historyStartedAt || '-'}`;
}

/** Returns { store, savedAt } only for a pin positively identified as a dated mirrored checkpoint. */
export function classifyCheckpointBlock(bytes) {
  if (bytes.length < 2 || bytes.length > CHECKPOINT_MIRROR_MAX_BYTES || bytes[0] !== 0x7b) return null;
  let snapshot;
  try {
    snapshot = JSON.parse(Buffer.from(bytes).toString('utf8'));
    assertMirrorableCheckpoint(snapshot);
  } catch { return null; }
  const savedAt = checkpointSavedAt(snapshot);
  return savedAt ? { store: checkpointStoreKey(snapshot), savedAt } : null;
}

/** Unpins only what is superseded under the policy and older than 48 h; everything else is kept. */
export function planMirrorCleanup(checkpoints, { now = Date.now() } = {}) {
  const stores = new Map();
  for (const entry of checkpoints) {
    if (!stores.has(entry.store)) stores.set(entry.store, []);
    stores.get(entry.store).push(entry);
  }
  const superseded = [];
  const summary = [];
  for (const [store, entries] of stores) {
    const plan = planCheckpointRetention(entries, { now });
    const retire = plan.superseded.filter(entry => now - entry.savedAt >= RECENT_KEEP_MS);
    for (const entry of retire) superseded.push(entry);
    summary.push({ store, total: entries.length, keep: entries.length - retire.length, unpin: retire.length });
  }
  summary.sort((a, b) => b.total - a.total);
  return { superseded, summary };
}

const varint = value => {
  const bytes = [];
  do { let byte = value & 0x7f; value = Math.floor(value / 128); if (value) byte |= 0x80; bytes.push(byte); } while (value);
  return Buffer.from(bytes);
};
const cborHead = (major, length) => {
  if (length < 24) return Buffer.from([(major << 5) | length]);
  if (length < 0x100) return Buffer.from([(major << 5) | 24, length]);
  if (length < 0x10000) { const b = Buffer.alloc(3); b[0] = (major << 5) | 25; b.writeUInt16BE(length, 1); return b; }
  const b = Buffer.alloc(5); b[0] = (major << 5) | 26; b.writeUInt32BE(length, 1); return b;
};

/** CARv1 header (dag-cbor `{ roots, version: 1 }`); every archived block is a root so `ipfs dag import` re-pins it. */
export function carHeader(roots) {
  const parts = [Buffer.from([0xa2]), cborHead(3, 5), Buffer.from('roots'), cborHead(4, roots.length)];
  for (const cid of roots) {
    const bytes = Buffer.concat([Buffer.from([0]), Buffer.from(cid.bytes)]);
    parts.push(Buffer.from([0xd8, 0x2a]), cborHead(2, bytes.length), bytes);
  }
  parts.push(cborHead(3, 7), Buffer.from('version'), Buffer.from([0x01]));
  const header = Buffer.concat(parts);
  return Buffer.concat([varint(header.length), header]);
}

export const carBlock = (cid, bytes) => Buffer.concat([varint(cid.bytes.length + bytes.length), Buffer.from(cid.bytes), bytes]);

const readVarint = (buffer, offset) => {
  let value = 0, shift = 0, byte;
  do {
    if (offset >= buffer.length) throw new Error('Truncated CAR varint');
    byte = buffer[offset++];
    value += (byte & 0x7f) * 2 ** shift;
    shift += 7;
  } while (byte & 0x80);
  return [value, offset];
};

/** Re-reads a CAR and recomputes every block's sha2-256; returns the set of CIDs proven restorable. */
export function verifyCarBytes(buffer) {
  let [length, offset] = readVarint(buffer, 0);
  offset += length;
  const verified = new Set();
  while (offset < buffer.length) {
    [length, offset] = readVarint(buffer, offset);
    const end = offset + length;
    if (end > buffer.length) throw new Error('Truncated CAR block');
    const [cid, data] = CID.decodeFirst(buffer.subarray(offset, end));
    if (cid.code !== RAW || cid.multihash.code !== SHA256) throw new Error(`Unexpected archived block ${cid}`);
    const digest = createHash('sha256').update(data).digest();
    if (!Buffer.from(cid.multihash.digest).equals(digest)) throw new Error(`Archived block ${cid} failed its hash check`);
    verified.add(cid.toV1().toString());
    offset = end;
  }
  return verified;
}

function kubo(ipfsApiUrl, fetchImpl) {
  const api = ipfsApiUrl.replace(/\/$/, '');
  const call = async (route, args = [], params = {}) => {
    const url = new URL(`${api}/api/v0/${route}`);
    for (const arg of args) url.searchParams.append('arg', arg);
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
    const response = await fetchImpl(url, { method: 'POST', signal: AbortSignal.timeout(120_000) });
    if (!response.ok) throw new Error(`Kubo ${route} failed (${response.status}): ${(await response.text()).slice(0, 200)}`);
    return response;
  };
  return {
    async recursivePins() { return Object.keys((await (await call('pin/ls', [], { type: 'recursive', quiet: 'true' })).json()).Keys || {}); },
    async block(cid) { return Buffer.from(await (await call('block/get', [cid])).arrayBuffer()); },
    async unpin(cids) { await call('pin/rm', cids, { recursive: 'true' }); },
  };
}

async function mapLimit(items, limit, fn) {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) { const index = next++; await fn(items[index], index); }
  }));
}

/**
 * Dry-run by default. With `apply`, writes verified CAR archives plus a manifest before unpinning anything.
 * Restore any archive with `ipfs dag import <file>.car` (it re-pins every archived checkpoint).
 */
export async function runMirrorCleanup({ ipfsApiUrl = 'http://127.0.0.1:5001', archiveDir = DEFAULT_ARCHIVE_DIR,
  apply = false, now = Date.now(), fetchImpl = fetch, log = () => {} } = {}) {
  const node = kubo(ipfsApiUrl, fetchImpl);
  const pins = await node.recursivePins();
  const candidates = pins.filter(value => {
    try { const cid = CID.parse(value); return cid.code === RAW && cid.multihash.code === SHA256; } catch { return false; }
  });
  log(`${pins.length} recursive pins; classifying ${candidates.length} single-block pins`);
  const checkpoints = [];
  await mapLimit(candidates, 16, async cid => {
    const found = classifyCheckpointBlock(await node.block(cid));
    if (found) checkpoints.push({ cid: CID.parse(cid).toV1().toString(), ...found });
  });
  const { superseded, summary } = planMirrorCleanup(checkpoints, { now });
  const report = { generatedAt: new Date(now).toISOString(), apply, pins: pins.length, singleBlockPins: candidates.length,
    checkpoints: checkpoints.length, untouched: pins.length - checkpoints.length, unpin: superseded.length, stores: summary };
  if (!apply || !superseded.length) return report;

  const stamp = report.generatedAt.replace(/[:.]/g, '-');
  const runDir = path.join(archiveDir, stamp);
  await mkdir(runDir, { recursive: true });
  superseded.sort((a, b) => a.savedAt - b.savedAt);
  const storeIds = new Map(summary.map((entry, index) => [entry.store, index]));
  const manifest = { ...report, restore: 'ipfs dag import <archive>.car', archives: [] };
  for (let start = 0; start < superseded.length; start += CAR_BLOCKS) {
    const chunk = superseded.slice(start, start + CAR_BLOCKS);
    const file = path.join(runDir, `checkpoints-${String(start / CAR_BLOCKS + 1).padStart(3, '0')}.car`);
    const handle = await open(`${file}.partial`, 'w');
    try {
      await handle.write(carHeader(chunk.map(entry => CID.parse(entry.cid))));
      for (const entry of chunk) {
        const bytes = await node.block(entry.cid);
        const cid = CID.parse(entry.cid);
        const digest = Digest.create(SHA256, createHash('sha256').update(bytes).digest());
        if (!CID.createV1(RAW, digest).equals(cid)) throw new Error(`Kubo returned the wrong bytes for ${entry.cid}`);
        await handle.write(carBlock(cid, bytes));
      }
      await handle.sync();
    } finally { await handle.close(); }
    await rename(`${file}.partial`, file);
    const verified = verifyCarBytes(await readFile(file));
    const missing = chunk.filter(entry => !verified.has(entry.cid));
    if (missing.length || verified.size !== chunk.length) throw new Error(`${path.basename(file)} did not verify; nothing unpinned`);
    manifest.archives.push({ file: path.basename(file), blocks: chunk.length,
      sha256: createHash('sha256').update(await readFile(file)).digest('hex'),
      // [cid, index into `stores`, savedAt]
      checkpoints: chunk.map(({ cid, store, savedAt }) => [cid, storeIds.get(store), new Date(savedAt).toISOString()]) });
    log(`archived and verified ${path.basename(file)} (${chunk.length} checkpoints)`);
  }
  await writeFile(path.join(runDir, 'manifest.json'), `${JSON.stringify(manifest, null, 1)}\n`);
  const archived = new Set(manifest.archives.flatMap(archive => archive.checkpoints.map(([cid]) => cid)));
  const retire = superseded.map(entry => entry.cid).filter(cid => archived.has(cid));
  for (let start = 0; start < retire.length; start += 200) {
    await node.unpin(retire.slice(start, start + 200));
    if (start % 20_000 === 0) log(`unpinned ${Math.min(start + 200, retire.length)}/${retire.length}`);
  }
  return { ...report, unpinned: retire.length, archiveDir: runDir };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const archiveArg = process.argv.find(arg => arg.startsWith('--archive-dir='));
  runMirrorCleanup({ ipfsApiUrl: process.env.IPFS_API_URL || 'http://127.0.0.1:5001',
    archiveDir: archiveArg ? archiveArg.split('=')[1] : process.env.CHECKPOINT_ARCHIVE_DIR || DEFAULT_ARCHIVE_DIR,
    apply: process.argv.includes('--apply'), log: message => console.error(`[checkpoint-cleanup] ${message}`) })
    .then(result => console.log(JSON.stringify(result, null, 1)))
    .catch(error => { console.error(`[checkpoint-cleanup] ${error.message}`); process.exitCode = 1; });
}
