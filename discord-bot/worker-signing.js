import { Transaction, Wallet } from 'ethers';

// One signing lane per account prevents reward sends racing DJuke/DVert nonces.
export function createWorkerSigningCoordinator({ enabled = false, makeWallet = (key, provider) => new Wallet(key, provider),
  now = () => Date.now(), recoveryGraceMs = 180_000, recoveryCheckMs = 30_000, log = console } = {}) {
  const lanes = new Map();
  const laneFor = signer => {
    const key = signer.address.toLowerCase();
    if (!lanes.has(key)) lanes.set(key, {queue:Promise.resolve(), blocked:null, held:null, checkedAt:-Infinity});
    return lanes.get(key);
  };
  // An ambiguous broadcast stays paused until the chain shows its nonce cannot carry a second action:
  // mined, taken by another transaction, or unused and absent past the grace period (the next send reuses it).
  const recover = async (signer, lane) => {
    const held = lane.held;
    if (!held || lane.blocked !== held.reason || now() - lane.checkedAt < recoveryCheckMs) return;
    lane.checkedAt = now();
    const {provider, hash, nonce} = held;
    const count = async tag => Number(BigInt(await provider.send('eth_getTransactionCount', [signer.address, tag])));
    let outcome = await provider.getTransactionReceipt(hash) ? 'mined' : null;
    if (!outcome) {
      const [latest, pending] = await Promise.all([count('latest'), count('pending')]);
      if (latest > nonce) outcome = await provider.getTransactionReceipt(hash) ? 'mined' : 'superseded';
      else if (pending === nonce && now() - held.at >= recoveryGraceMs && !await provider.getTransaction(hash)) outcome = 'dropped';
    }
    if (!outcome || lane.held !== held) return;
    lane.blocked = null;
    lane.held = null;
    log.warn(`[worker-signing] Resumed ${signer.address}: ambiguous transaction ${hash} (nonce ${nonce}) was ${outcome}.`);
  };
  const exclusive = (signer, action) => {
    const lane = laneFor(signer);
    const task = lane.queue.then(async () => {
      if (lane.held) await recover(signer, lane).catch(error => log.warn(`[worker-signing] Recovery check deferred: ${error.shortMessage || error.message}`));
      if (lane.blocked) throw new Error(`Worker signing paused: ${lane.blocked}`);
      return action();
    });
    lane.queue = task.then(() => undefined, () => undefined);
    return task;
  };
  const block = (signer, reason) => {
    const lane = laneFor(signer);
    lane.blocked = reason;
    lane.held = null;
  };
  const unblock = (signer, reason) => {
    const lane = laneFor(signer);
    if (lane.blocked === reason) { lane.blocked = null; lane.held = null; }
  };
  return {
    exclusive, block, unblock,
    wallet(key, provider) {
      const signer = makeWallet(key, provider);
      if (!enabled) return signer;
      const original = signer.sendTransaction.bind(signer);
      // Wallet.sendTransaction signs immediately before broadcasting, so a missing signature proves nothing was sent.
      const sign = typeof signer.signTransaction === 'function' ? signer.signTransaction.bind(signer) : null;
      let signed = null;
      if (sign) signer.signTransaction = async transaction => (signed = await sign(transaction));
      signer.sendTransaction = transaction => exclusive(signer, async () => {
        let tx;
        signed = null;
        try {
          const nonce = Number(BigInt(await provider.send('eth_getTransactionCount', [signer.address, 'pending'])));
          tx = await original({...transaction, nonce:transaction.nonce ?? nonce});
          await tx.wait(1);
          return tx;
        } catch (error) {
          // Known mined reverts/replacements have consumed their nonce; ambiguous sends must stop.
          const receipt = error.receipt;
          if ((!receipt || ![0, 1].includes(receipt.status)) && error.action !== 'estimateGas' && (!sign || signed || tx)) {
            const sent = signed ? Transaction.from(signed) : null;
            const hash = sent?.hash || tx?.hash, nonce = sent?.nonce ?? tx?.nonce;
            const lane = laneFor(signer);
            if (hash && Number.isSafeInteger(nonce)) {
              lane.blocked = `ambiguous transaction ${hash} (nonce ${nonce}); resumes automatically once the chain settles it`;
              lane.held = {provider, hash, nonce, at:now(), reason:lane.blocked};
              lane.checkedAt = now();
            } else {
              block(signer, tx?.hash || 'an ambiguous worker transaction; reconcile before restart');
            }
            log.warn(`[worker-signing] Paused ${signer.address}: ${lane.blocked} (${error.shortMessage || error.message})`);
          }
          throw error;
        }
      });
      return signer;
    },
  };
}
