import { getAddress, isAddress, verifyMessage } from 'ethers';

export const ADMIN_SIGNATURE_MS = 5 * 60 * 1000;

// Same shape as the content-review owner authorization (js/content-review.mjs); kept in sync with js/dbusker-admin.mjs.
export function dbuskerAdminAuthorization({ address, origin, issuedAt, command }) {
  return ['DBusker steward dashboard v1', `Wallet: ${String(address).toLowerCase()}`, `Origin: ${origin}`,
    `Issued: ${issuedAt}`, `Command: ${JSON.stringify(command)}`].join('\n');
}

export function verifyOwnerCommand(body, { owner, origin, now = Date.now }) {
  const fail = (status, message) => Object.assign(new Error(message), { status });
  if (!owner) throw fail(503, 'DBusker steward dashboard is not configured.');
  const { address, issuedAt, command, signature } = body || {};
  if (typeof address !== 'string' || !isAddress(address) || typeof signature !== 'string' ||
      !command || typeof command !== 'object' || Array.isArray(command)) throw fail(400, 'Signed steward command required.');
  if (body.origin !== origin) throw fail(403, 'Signed for a different site.');
  const issued = Date.parse(issuedAt);
  if (!Number.isFinite(issued) || Math.abs(now() - issued) > ADMIN_SIGNATURE_MS) throw fail(401, 'Steward signature expired. Sign again.');
  let signer;
  try { signer = verifyMessage(dbuskerAdminAuthorization({ address, origin, issuedAt, command }), signature); }
  catch { throw fail(401, 'Steward signature could not be verified.'); }
  if (getAddress(signer) !== getAddress(address)) throw fail(401, 'Steward signature could not be verified.');
  if (getAddress(address) !== getAddress(owner)) throw fail(403, 'Only the DecentBusking owner wallet can open this panel.');
  return command;
}
