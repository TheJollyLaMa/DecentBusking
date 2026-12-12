import 'dotenv/config';
import { pathToFileURL } from 'node:url';
import { CID } from 'multiformats/cid';
import { CHECKPOINT_MIRROR_MAX_BYTES, checkpointContentCid } from './checkpoint-mirror.js';
import { ensureLocalRecursivePin } from './ipfs.js';
import { validatePlaylistShowSnapshot } from './playlist-show.js';
import { validateHypeSnapshot } from './top-ten-hype.js';
import { deserializeAnnouncements } from './radio-announcements.js';
import { validatePromotionCheckpoint } from './promotions.js';
import { validateCalendarRewardCheckpoint } from './calendar-rewards.js';
import { isDmtvRadioCheckpoint } from './dmtv-queue.js';
import { validDmtvEvidence } from './dmtv-escrow.js';
import { validateTipLedgerCheckpoint } from './tip-ledger.js';
import { validatePinnerCheckpoint, validatePinnerReceipt, validatePinnerChecks } from '../js/pinner-rewards.mjs';

/** Throws unless `snapshot` is a checkpoint shape this mirror accepts (also used to classify pins for retention). */
export function assertMirrorableCheckpoint(snapshot) {
  if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) {
    throw new Error('Unsupported checkpoint snapshot (expected a JSON object)');
  }
  const playbackJournal = Array.isArray(snapshot.records) && snapshot.records.every(record =>
    record && typeof record.requestId === 'string' && record.requestId.length > 0 &&
    ['pending', 'playing', 'played', 'fulfilled'].includes(record.state));
  const batchJournal = snapshot.schemaVersion === 2 && Number.isSafeInteger(snapshot.nextBlock) &&
    snapshot.nextBlock >= 0 && Array.isArray(snapshot.batches) && snapshot.batches.every(batch =>
      batch && /^\d+$/.test(batch.batchId) && ['pending', 'settled', 'refunded'].includes(batch.status) &&
      Array.isArray(batch.songIds) && batch.songIds.length >= 1 && batch.songIds.length <= 24 &&
      batch.songIds.every(id => /^0x[0-9a-fA-F]{64}$/.test(id)) &&
      Array.isArray(batch.laneIds) && batch.laneIds.length === batch.songIds.length &&
      batch.laneIds.every(id => typeof id === 'string' && /^\d+$/.test(id)));
  let scheduledCheckpoint = false;
  if (snapshot.schema === 'pinner-network/v1') {
    validatePinnerCheckpoint(snapshot);
    scheduledCheckpoint = true;
  } else if (snapshot.schema === 'pinner-rewards/v1') {
    validatePinnerReceipt(snapshot, snapshot.routerAddress);
    scheduledCheckpoint = true;
  } else if (snapshot.schema === 'pinner-checks/v1') {
    validatePinnerChecks(snapshot);
    scheduledCheckpoint = true;
  }
  if (snapshot.schema === 1 && Array.isArray(snapshot.entries)) {
    validateCalendarRewardCheckpoint(snapshot);
    scheduledCheckpoint = true;
  }
  let tipLedgerCheckpoint = false;
  if (snapshot.schemaVersion === 1 && 'anchorHash' in snapshot) {
    validateTipLedgerCheckpoint(snapshot);
    tipLedgerCheckpoint = true;
  }
  if (snapshot.schemaVersion === 1) {
    if (Array.isArray(snapshot.campaigns)) {
      validatePromotionCheckpoint(snapshot);
      scheduledCheckpoint = true;
    } else if (Array.isArray(snapshot.occurrences)) {
      validatePlaylistShowSnapshot(snapshot);
      scheduledCheckpoint = true;
    } else if ('instanceId' in snapshot) {
      validateHypeSnapshot(snapshot);
      scheduledCheckpoint = true;
    } else if ('deliveries' in snapshot) {
      deserializeAnnouncements(snapshot);
      scheduledCheckpoint = true;
    } else if (Array.isArray(snapshot.bookings)) {
      scheduledCheckpoint = Number.isSafeInteger(snapshot.revision) && snapshot.revision >= 0 &&
        (snapshot.escrowScannedThrough === null || (Number.isSafeInteger(snapshot.escrowScannedThrough) && snapshot.escrowScannedThrough >= 0)) &&
        snapshot.bookings.every(booking => booking && typeof booking.id === 'string' &&
          /^[a-z0-9:_-]{1,100}$/.test(booking.id) && /^0x[0-9a-fA-F]{40}$/.test(booking.wallet));
    }
  }
  if (!(snapshot.schemaVersion === 1 && (Array.isArray(snapshot.playlist) || playbackJournal)) &&
      !batchJournal && !scheduledCheckpoint && !tipLedgerCheckpoint &&
      !isDmtvRadioCheckpoint(snapshot) && !validDmtvEvidence(snapshot)) {
    throw new Error(unsupportedCheckpointSummary(snapshot));
  }
}

export function createLocalCheckpointMirrorClient({ serviceUrl, secret, ipfsApiUrl = 'http://127.0.0.1:5001', fetchImpl = fetch }) {
  const remote = new URL(serviceUrl);
  const local = new URL(ipfsApiUrl);
  if (remote.protocol !== 'https:' && !(remote.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(remote.hostname))) {
    throw new Error('Mirror service must use HTTPS or loopback HTTP');
  }
  if (!['http:', 'https:'].includes(local.protocol) || !['127.0.0.1', 'localhost', '[::1]'].includes(local.hostname)) {
    throw new Error('Local mirror must use loopback Kubo');
  }
  if (typeof secret !== 'string' || Buffer.byteLength(secret) < 32) throw new Error('Dedicated mirror secret is required');
  const base = serviceUrl.replace(/\/$/, '');
  const api = ipfsApiUrl.replace(/\/$/, '');
  const post = async (route, body) => {
    const response = await fetchImpl(`${base}/api/checkpoint-mirror/${route}`, { method: 'POST',
      headers: { authorization: `Bearer ${secret}`, 'content-type': 'application/json' },
      body: JSON.stringify(body || {}), redirect: 'error', signal: AbortSignal.timeout(60000) });
    if (!response.ok) throw new Error(`Checkpoint mirror service returned ${response.status}`);
    return response.json();
  };
  return async function poll() {
    const { job } = await post('claim');
    if (!job) return { idle: true };
    if (typeof job.jobId !== 'string' || typeof job.contentBase64 !== 'string' ||
      job.contentBase64.length > Math.ceil(CHECKPOINT_MIRROR_MAX_BYTES / 3) * 4) {
      throw new Error('Invalid checkpoint mirror job');
    }
    const bytes = Buffer.from(job.contentBase64, 'base64');
    if (bytes.length < 1 || bytes.length > CHECKPOINT_MIRROR_MAX_BYTES) throw new Error('Checkpoint mirror payload exceeds limit');
    const expectedCid = CID.parse(job.expectedCid).toV1().toString();
    if (await checkpointContentCid(bytes) !== expectedCid) throw new Error('Checkpoint payload CID mismatch');
    assertMirrorableCheckpoint(JSON.parse(bytes.toString('utf8')));
    const form = new FormData();
    form.append('file', new Blob([bytes], { type: 'application/json' }), 'decentbusking-jukeloop-state.json');
    const response = await fetchImpl(`${api}/api/v0/add?cid-version=1&raw-leaves=true&chunker=size-262144&pin=false`,
      { method: 'POST', body: form, signal: AbortSignal.timeout(30000) });
    if (!response.ok) throw new Error(`Local checkpoint import failed (${response.status})`);
    const result = JSON.parse((await response.text()).trim().split('\n').at(-1));
    if (CID.parse(result.Hash).toV1().toString() !== expectedCid) throw new Error('Kubo returned a different checkpoint CID');
    await ensureLocalRecursivePin({ cid: expectedCid, ipfsApiUrl, fetchImpl });
    await post('ack', { jobId: job.jobId, cid: expectedCid, recursivePinned: true });
    return { idle: false, cid: expectedCid, bytes: bytes.length };
  };
}

function unsupportedCheckpointSummary(snapshot) {
  const keys = Object.keys(snapshot).sort().slice(0, 20);
  const schema = Number.isSafeInteger(snapshot.schema) ? `schema=${snapshot.schema}` : null;
  const version = Number.isSafeInteger(snapshot.schemaVersion) ? `schemaVersion=${snapshot.schemaVersion}` : null;
  return `Unsupported checkpoint snapshot (${[schema, version].filter(Boolean).join(' ') || 'unversioned'}; keys=${keys.join(',') || 'none'})`;
}

async function main() {
  const poll = createLocalCheckpointMirrorClient({ serviceUrl: process.env.PUBLIC_WORKER_URL,
    secret: process.env.CHECKPOINT_MIRROR_SECRET, ipfsApiUrl: process.env.IPFS_API_URL || 'http://127.0.0.1:5001' });
  if (!process.argv.includes('--watch')) { console.log(JSON.stringify(await poll())); return; }
  const run = async () => {
    const started = Date.now();
    let delay = 5000;
    try {
      const result = await poll();
      if (!result.idle) console.log(`[checkpoint-mirror] Verified local pin ${result.cid}`);
      // Drain queued checkpoints immediately; an idle long-poll already waited server-side.
      delay = !result.idle || Date.now() - started >= 5000 ? 0 : 5000;
    } catch (error) { console.error(`[checkpoint-mirror] ${error.message}`); }
    setTimeout(run, delay);
  };
  await run();
  if (process.env.CHECKPOINT_RETENTION !== 'off') scheduleDailyCleanup();
}

// Daily #499 retention: archive superseded checkpoints to verified CARs, then unpin them.
function scheduleDailyCleanup() {
  const day = 24 * 60 * 60 * 1000;
  const cleanup = async () => {
    try {
      const { runMirrorCleanup } = await import('./checkpoint-mirror-cleanup.js');
      const result = await runMirrorCleanup({ ipfsApiUrl: process.env.IPFS_API_URL || 'http://127.0.0.1:5001',
        archiveDir: process.env.CHECKPOINT_ARCHIVE_DIR || undefined, apply: true });
      console.log(`[checkpoint-mirror] Retention kept ${result.checkpoints - (result.unpinned || 0)} checkpoints, archived and unpinned ${result.unpinned || 0}`);
    } catch (error) { console.error(`[checkpoint-mirror] Retention skipped: ${error.message}`); }
    setTimeout(cleanup, day);
  };
  setTimeout(cleanup, 10 * 60 * 1000);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}