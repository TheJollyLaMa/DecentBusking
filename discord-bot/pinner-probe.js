import { execFile, spawn } from 'node:child_process';
import { createHash, randomInt } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { BlockList, isIP } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { promisify } from 'node:util';
import kubo from 'kubo';
import { CID } from 'multiformats/cid';
import { base36 } from 'multiformats/bases/base36';
import { base58btc } from 'multiformats/bases/base58';
import { decode } from 'multiformats/hashes/digest';

const run = promisify(execFile);
class PinnerUnavailableError extends Error {}
class PinnerRoutingError extends Error {}
const unavailable = (error, signal) => error instanceof PinnerUnavailableError || signal.aborted ||
  error?.code === 'ABORT_ERR' || (error?.killed && error?.signal === 'SIGTERM') ||
  /deadline exceeded|timed? out|timeout|failed to dial|dial backoff|all dials failed|no good addresses|connection refused|block.*not found/i.test(String(error?.stderr || ''));
const blocked = new BlockList();
for (const [ip, prefix] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.168.0.0', 16],
  ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4]]) {
  blocked.addSubnet(ip, prefix, 'ipv4');
}
const globalV6 = new BlockList();
globalV6.addSubnet('2000::', 3, 'ipv6');
for (const [ip, prefix] of [['2001::', 32], ['2001:db8::', 32], ['2002::', 16]]) blocked.addSubnet(ip, prefix, 'ipv6');

export function normalizePinnerPeerId(value) {
  if (typeof value !== 'string' || value.length < 40 || value.length > 128) throw new Error('Enter a valid IPFS peer ID');
  let hash;
  if (/^[1-9A-HJ-NP-Za-km-z]+$/.test(value) && (value.startsWith('Qm') || value.startsWith('12D3'))) {
    hash = decode(base58btc.decode(`z${value}`));
  } else {
    const cid = CID.parse(value, value.startsWith('k') ? base36.decoder : undefined);
    if (cid.code !== 0x72) throw new Error('Peer ID must use the libp2p-key codec');
    hash = cid.multihash;
  }
  if (![0, 0x12].includes(hash.code)) throw new Error('Unsupported IPFS peer identity');
  return base58btc.encode(hash.bytes).slice(1);
}

function publicEndpoint(kind, ip, transport, port, quic) {
  const version = kind === 'ip4' ? 4 : 6;
  return isIP(ip) === version && Number(port) >= 1 && Number(port) <= 65535 && (transport === 'udp') === Boolean(quic) &&
    !blocked.check(ip, version === 4 ? 'ipv4' : 'ipv6') && (version === 4 || globalV6.check(ip, 'ipv6'));
}

function publicPeerAddress(value, peerId) {
  const match = /^\/(ip4|ip6)\/([^/]+)\/(tcp|udp)\/(\d{1,5})(\/quic-v1)?(?:\/p2p\/([^/]+))?$/.exec(value);
  if (!match) return null;
  const [, kind, ip, transport, port, quic, peer] = match;
  if ((peer && normalizePinnerPeerId(peer) !== peerId) || !publicEndpoint(kind, ip, transport, port, quic)) return null;
  return `${value.replace(/\/p2p\/[^/]+$/, '')}/p2p/${peerId}`;
}

function publicRelayAddress(value, peerId) {
  const match = /^\/(ip4|ip6)\/([^/]+)\/(tcp|udp)\/(\d{1,5})(\/quic-v1)?\/p2p\/([^/]+)\/p2p-circuit(?:\/p2p\/([^/]+))?$/.exec(value);
  if (!match) return null;
  const [, kind, ip, transport, port, quic, relayPeer, peer] = match;
  let relay;
  try {
    relay = normalizePinnerPeerId(relayPeer);
    if (relay === peerId || (peer && normalizePinnerPeerId(peer) !== peerId)) return null;
  } catch { return null; }
  if (!publicEndpoint(kind, ip, transport, port, quic)) return null;
  return `/${kind}/${ip}/${transport}/${port}${quic || ''}/p2p/${relay}/p2p-circuit/p2p/${peerId}`;
}

function checkAddressList(values) {
  if (!Array.isArray(values) || values.length > 100 || values.some(value => typeof value !== 'string' || value.length > 1024)) {
    throw new Error('Invalid IPFS peer addresses');
  }
}

export async function resolvePinnerAddresses(peerId, { fetchImpl = fetch, signal = AbortSignal.timeout(15000) } = {}) {
  peerId = normalizePinnerPeerId(peerId);
  const response = await fetchImpl(`https://delegated-ipfs.dev/routing/v1/peers/${peerId}`, {
    headers: { accept: 'application/json' }, redirect: 'error', signal,
  });
  if (response.status === 404) return [];
  if (!response.ok) throw new Error(`Pinner peer-routing service unavailable (${response.status})`);
  const text = await response.text();
  if (text.length > 131072) throw new Error('Pinner peer-routing response exceeds the limit');
  const value = JSON.parse(text);
  if (!Array.isArray(value.Peers) || value.Peers.length > 100) throw new Error('Invalid pinner peer-routing response');
  const addresses = [];
  for (const peer of value.Peers) {
    if (normalizePinnerPeerId(peer.ID) !== peerId || !Array.isArray(peer.Addrs)) continue;
    for (const address of peer.Addrs.slice(0, 100)) {
      const safe = typeof address === 'string' ? publicPeerAddress(address, peerId) : null;
      if (safe) addresses.push(safe);
    }
  }
  return [...new Set(addresses)].slice(0, 4);
}

export function normalizePinnerAddresses(values, peerId) {
  checkAddressList(values);
  peerId = normalizePinnerPeerId(peerId);
  return [...new Set(values.map(value => publicPeerAddress(value, peerId)).filter(Boolean))].slice(0, 4);
}

// Relay circuits only introduce the verifier to the registered peer. They are never
// stored, and blocks are fetched only after hole punching opens a direct connection.
export function normalizePinnerRelayAddresses(values, peerId) {
  checkAddressList(values);
  peerId = normalizePinnerPeerId(peerId);
  return [...new Set(values.map(value => publicRelayAddress(value, peerId)).filter(Boolean))].slice(0, 4);
}

export function verifyPinnerBlock(cid, bytes) {
  const expected = CID.parse(cid).multihash;
  if (expected.code !== 0x12 || !createHash('sha256').update(bytes).digest().equals(Buffer.from(expected.digest))) {
    throw new PinnerUnavailableError('Pinner block does not match its CID');
  }
}

const PRIVATE_ADDRESS_FILTERS = ['/ip4/10.0.0.0/ipcidr/8', '/ip4/100.64.0.0/ipcidr/10', '/ip4/127.0.0.0/ipcidr/8',
  '/ip4/169.254.0.0/ipcidr/16', '/ip4/172.16.0.0/ipcidr/12', '/ip4/192.168.0.0/ipcidr/16', '/ip6/fc00::/ipcidr/7', '/ip6/fe80::/ipcidr/10'];

// Every probe has an empty repo and exactly one authenticated peer; cached blocks,
// Pinata, discovery, bootstrap peers and content-routing fallbacks cannot satisfy it.
// With relay addresses, the probe listens so DCUtR can upgrade a relayed introduction
// to a direct connection; blocks are still requested only from that direct peer.
export async function probeKuboPeer({ peerAddress, rediscover, rootCid, ownershipCid, executable = kubo.path({ autoDownload: false }),
  choose = randomInt, timeoutMs = 45000, peerId, relayAddress = [], addressFilters = PRIVATE_ADDRESS_FILTERS }) {
  CID.parse(rootCid);
  const relays = [...relayAddress];
  if (relays.length && !peerId) throw new Error('Relay-assisted pinner probes require the registered peer ID');
  const directory = await mkdtemp(join(tmpdir(), 'dbusk-pinner-probe-'));
  const env = { PATH: process.env.PATH, HOME: directory, IPFS_PATH: directory };
  const signal = AbortSignal.timeout(timeoutMs);
  const command = (args, encoding = 'utf8', timeout) => run(executable, args, { env, signal, encoding, timeout, maxBuffer: 2097152 });
  let daemon, stopped;
  try {
    await command(['init', '--profile=test']);
    const configPath = join(directory, 'config');
    const config = JSON.parse(await readFile(configPath, 'utf8'));
    config.Bootstrap = [];
    config.Discovery.MDNS.Enabled = false;
    config.Routing.Type = 'none';
    if (config.AutoConf) config.AutoConf.Enabled = false;
    // Kubo normally suppresses initial wants to unfamiliar public peers. In this
    // empty, outbound-only repo the registered peer is the only possible target.
    config.Internal ??= {};
    config.Internal.Bitswap ??= {};
    config.Internal.Bitswap.BroadcastControl ??= {};
    config.Internal.Bitswap.BroadcastControl.Enable = false;
    if (relays.length) {
      config.Addresses.Swarm = ['/ip4/0.0.0.0/tcp/0', '/ip4/0.0.0.0/udp/0/quic-v1'];
      config.AutoTLS = { ...config.AutoTLS, Enabled: false };
      config.Swarm = { ...config.Swarm, AddrFilters: addressFilters, DisableNatPortMap: true, EnableHolePunching: true,
        RelayClient: { ...config.Swarm.RelayClient, Enabled: true }, RelayService: { ...config.Swarm.RelayService, Enabled: false } };
    } else {
      config.Addresses.Swarm = [];
    }
    config.Addresses.Gateway = '';
    config.Addresses.API = `/unix${join(directory, 'api.sock')}`;
    await writeFile(configPath, JSON.stringify(config));
    signal.throwIfAborted();
    daemon = spawn(executable, ['daemon', '--routing=none'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
    stopped = new Promise(resolve => daemon.once('close', resolve));
    await new Promise((resolve, reject) => {
      if (signal.aborted) { reject(new Error('Pinner probe startup timed out')); return; }
      const abort = () => reject(new Error('Pinner probe startup timed out'));
      signal.addEventListener('abort', abort, { once: true });
      const finish = (error) => {
        signal.removeEventListener('abort', abort);
        error ? reject(error) : resolve();
      };
      daemon.once('error', finish);
      daemon.once('exit', () => finish(new Error('Isolated pinner probe exited during startup')));
      let output = '';
      daemon.stdout.on('data', bytes => {
        output = (output + bytes.toString()).slice(-4096);
        if (output.includes('Daemon is ready')) finish();
      });
      daemon.stderr.resume();
    });
    const started = Date.now();
    let path = 'direct';
    try {
      const tried = new Set();
      const connect = async addresses => {
        const remaining = [...new Set(addresses)].filter(address => !tried.has(address));
        const dialMs = rediscover ? Math.min(10000, Math.floor(14000 / Math.max(1, remaining.length))) : 10000;
        for (const address of remaining) {
          tried.add(address);
          try { await command(['swarm', 'connect', address], 'utf8', dialMs); return true; }
          catch (error) {
            if (signal.aborted || daemon.exitCode !== null || !unavailable(error, signal)) throw error;
          }
        }
        return false;
      };
      let connected = await connect(Array.isArray(peerAddress) ? peerAddress : [peerAddress]);
      if (!connected && rediscover) {
        // Same peer, same isolated repo and proof; an address lookup is not a content provider.
        let addresses = [];
        try { addresses = await rediscover(AbortSignal.any([signal, AbortSignal.timeout(6000)])); }
        catch (cause) {
          if (!relays.length) throw new PinnerRoutingError('Pinner address rediscovery unavailable; no availability result was recorded', { cause });
        }
        connected = await connect(addresses);
      }
      const peers = async () => JSON.parse((await command(['swarm', 'peers', '--enc=json'])).stdout).Peers || [];
      if (!connected && relays.length) {
        let introduced = false;
        const holePunch = async () => {
          for (let attempt = 0; attempt < 2; attempt++) {
            let circuit = false;
            for (const address of relays) {
              try { await command(['swarm', 'connect', address], 'utf8', 8000); circuit = true; break; }
              catch (error) { if (signal.aborted || daemon.exitCode !== null) throw error; }
            }
            if (!circuit) return;
            introduced = true;
            for (let poll = 0; poll < 10; poll++) {
              if ((await peers()).some(peer => peer.Peer === peerId && !String(peer.Addr).includes('/p2p-circuit'))) return true;
              await sleep(1000, undefined, { signal });
            }
            // A fresh introduction lets both sides retry DCUtR with newly observed addresses.
            await command(['swarm', 'disconnect', `/p2p/${peerId}`]).catch(error => { if (signal.aborted) throw error; });
            await sleep(2000, undefined, { signal });
          }
        };
        try { connected = await holePunch() === true; }
        catch (error) { if (!signal.aborted) throw error; }
        if (!connected) {
          return { ok: false, blockCid: '', latencyMs: Date.now() - started, path: introduced ? 'relay' : 'none',
            reason: introduced ? 'Relay reached the peer, but hole punching did not open a direct connection'
              : 'Registered IPFS peer is not reachable directly or through its relays' };
        }
        path = 'hole-punch';
      }
      if (!connected) return { ok: false, blockCid: '', latencyMs: Date.now() - started, reason: 'Registered IPFS peer is not reachable' };
      if (relays.length) {
        for (const other of new Set((await peers()).map(peer => peer.Peer).filter(peer => peer !== peerId))) {
          await command(['swarm', 'disconnect', `/p2p/${other}`]).catch(error => { if (signal.aborted) throw error; });
        }
      }
      if (ownershipCid) {
        const { stdout: bytes } = await command(['block', 'get', ownershipCid], 'buffer');
        verifyPinnerBlock(ownershipCid, bytes);
      }
      let cid = rootCid;
      const depth = choose(1, 5);
      for (let step = 0; step <= depth; step++) {
        const { stdout: bytes } = await command(['block', 'get', cid], 'buffer');
        verifyPinnerBlock(cid, bytes);
        if (step === depth) break;
        const { stdout } = await command(['refs', cid]);
        const links = stdout.trim().split(/\s+/).filter(Boolean);
        if (!links.length) break;
        cid = CID.parse(links[choose(links.length)]).toString();
      }
      if (relays.length) {
        const totals = JSON.parse((await command(['bitswap', 'stat', '--enc=json'])).stdout);
        const ledger = JSON.parse((await command(['bitswap', 'ledger', peerId, '--enc=json'])).stdout);
        if (!Number.isSafeInteger(totals.DataReceived) || !Number.isSafeInteger(ledger.Recv)) throw new Error('Bitswap accounting unavailable');
        if (ledger.Recv === 0 || totals.DataReceived !== ledger.Recv) {
          return { ok: false, blockCid: '', latencyMs: Date.now() - started, path, reason: 'Verified blocks did not all come from the registered peer' };
        }
        return { ok: true, blockCid: cid, latencyMs: Date.now() - started, path };
      }
      return { ok: true, blockCid: cid, latencyMs: Date.now() - started };
    } catch (error) {
      if (error instanceof PinnerRoutingError) throw error;
      if (daemon.exitCode !== null) throw new Error('Isolated pinner probe stopped unexpectedly', { cause: error });
      if (!unavailable(error, signal)) throw new Error('Pinner probe infrastructure failed; no availability result was recorded', { cause: error });
      return { ok: false, blockCid: '', latencyMs: Date.now() - started, ...(relays.length ? { path } : {}),
        reason: 'Peer could not serve the selected IPFS blocks' };
    }
  } finally {
    if (daemon && daemon.exitCode === null) {
      daemon.kill('SIGTERM');
      const timer = setTimeout(() => daemon.kill('SIGKILL'), 3000);
      await stopped;
      clearTimeout(timer);
    }
    await rm(directory, { recursive: true, force: true });
  }
}

export function createPinnerProbe({ fetchImpl = fetch } = {}) {
  const executable = kubo.path({ autoDownload: false });
  return {
    initialize: () => run(executable, ['version'], { timeout: 15000 }),
    async check({ peerId, rootCid, ownershipCid, peerAddresses = [], relayAddresses = [], relayOnly = false }) {
      const current = normalizePinnerAddresses(peerAddresses, peerId);
      const relays = normalizePinnerRelayAddresses(relayAddresses, peerId);
      const target = normalizePinnerPeerId(peerId);
      const lookup = signal => resolvePinnerAddresses(peerId, { fetchImpl, signal });
      if (relayOnly && relays.length) {
        return probeKuboPeer({ peerId: target, peerAddress: [], relayAddress: relays, rootCid, ownershipCid, executable, timeoutMs: 60000 });
      }
      let addresses = current;
      if (!addresses.length) {
        try { addresses = await lookup(); }
        catch (error) { if (!relays.length) throw error; }
      }
      if (!addresses.length && !relays.length) return { ok: false, blockCid: '', latencyMs: 0, reason: 'No public TCP or QUIC address is advertised by this peer' };
      return probeKuboPeer({ peerId: target, peerAddress: addresses, relayAddress: relays, rediscover: current.length ? lookup : undefined,
        rootCid, ownershipCid, executable, ...(relays.length ? { timeoutMs: 90000 } : {}) });
    },
  };
}
