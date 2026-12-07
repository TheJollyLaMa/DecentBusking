import { isAddress, ZeroAddress } from 'ethers';
import { LONG_FORM_TYPES, LONG_FORM_REPLACEMENT_TYPES, LONG_FORM_FEE_UNITS,
  LONG_FORM_SLOT_SECONDS, longFormDomain } from '../js/djuke-longform.mjs';

const ESCROW_HELD = 1;
import { recordingDurationReason } from '../js/radio-duration.mjs';
import { BASE_USDC } from './djuke.js';

export function createLongFormQuotes({ checkout, djuke, signer, readGasQuote, getTrack, now = Date.now }) {
  let ready = null;
  const check = () => ready ||= (async () => {
    if (Number((await signer.provider.getNetwork()).chainId) !== 8453 ||
        (await checkout.djuke()).toLowerCase() !== djuke.target.toLowerCase() ||
        await djuke.CONTRACT_VERSION() !== '0.5' ||
        (await checkout.paymentToken()).toLowerCase() !== BASE_USDC.toLowerCase() ||
        (await checkout.fundRouter()).toLowerCase() !== (await djuke.fundRouter()).toLowerCase() ||
        await checkout.SURCHARGE() !== LONG_FORM_FEE_UNITS ||
        (await djuke.gasWorker()).toLowerCase() !== (await signer.getAddress()).toLowerCase()) {
      throw new Error('Long-form checkout configuration does not match Base DJuke');
    }
  })().catch(error => { ready = null; throw error; });
  const quote = async ({ listener, songId, requestId }) => {
    if (!isAddress(listener) || listener === ZeroAddress || !/^0x[0-9a-f]{64}$/i.test(songId || '')) {
      throw new Error('Invalid long-form checkout identity');
    }
    await check();
    if (await checkout.paused()) throw new Error('Long-form checkout is paused');
    const track = getTrack(songId);
    if (!track) throw new Error('Recording is not eligible for radio checkout');
    if (requestId !== undefined && requestId !== null) {
      if (!/^\d+$/.test(requestId)) throw new Error('Invalid replacement request');
      if ((await checkout.requestOwners(requestId)).toLowerCase() !== listener.toLowerCase()) throw new Error('Not long-form request owner');
      const request = await djuke.getRequest(requestId);
      if (request.fulfilled || request.payer.toLowerCase() !== checkout.target.toLowerCase()) throw new Error('Request is no longer replaceable');
      const reason = recordingDurationReason(track, { longForm: track.durationSeconds > 600 });
      if (reason) throw new Error(reason);
      const authorization = { listener, requestId, songId, revision: request.revision.toString(),
        deadline: Math.floor(now() / 1000) + 120 };
      return { ...authorization, checkoutAddress: checkout.target,
        signature: await signer.signTypedData(longFormDomain(checkout.target), LONG_FORM_REPLACEMENT_TYPES, authorization) };
    }
    const reason = recordingDurationReason(track, { longForm: true });
    if (reason) throw new Error(reason);
    const quote = await readGasQuote({ listener: checkout.target, songId });
    const authorization = { listener, songId, maxPrice: quote.maxPrice, nonce: quote.nonce, deadline: quote.deadline };
    return { ...quote, listener, coreListener: checkout.target, checkoutAddress: checkout.target,
      surchargeUnits: String(LONG_FORM_FEE_UNITS), maxSlotSeconds: LONG_FORM_SLOT_SECONDS,
      authorization: await signer.signTypedData(longFormDomain(checkout.target), LONG_FORM_TYPES, authorization) };
  };
  return Object.assign(quote, { checkConfiguration: check });
}

// The $3 surcharge stays in the checkout escrow until DJuke fulfills the slot; this moves it on from there.
export function createLongFormEscrowSettler({ checkout, djuke, log = console }) {
  let running = null;
  const confirm = async (transaction, action) => {
    if ((await transaction.wait())?.status !== 1) throw new Error(`Long-form ${action} failed: ${transaction.hash}`);
    return transaction.hash;
  };
  const sweep = () => running ||= (async () => {
    const released = [];
    for (const requestId of await checkout.heldRequests()) {
      try {
        if (!(await djuke.getRequest(requestId)).fulfilled) continue;
        const hash = await confirm(await checkout.releaseSurcharge(requestId), 'surcharge release');
        released.push(String(requestId));
        log.info?.(`[djuke] Long-form ${requestId} played; $3 surcharge released to Playback/Top10 (${hash}).`);
      } catch (error) {
        log.warn(`[djuke] Long-form ${requestId} surcharge release deferred: ${error.shortMessage || error.message}`);
      }
    }
    return released;
  })().finally(() => { running = null; });
  const refundUndeliverable = async requestId => {
    if (Number((await checkout.escrows(requestId)).status) !== ESCROW_HELD) return null;
    if ((await djuke.getRequest(requestId)).fulfilled) return null;
    const hash = await confirm(await checkout.refundSurcharge(requestId), 'surcharge refund');
    log.warn(`[djuke] Long-form ${requestId} could not be delivered; $3 surcharge refunded to the listener (${hash}).`);
    return hash;
  };
  return { sweep, refundUndeliverable };
}
