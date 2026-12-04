const address = value => typeof value === 'string' && /^0x[0-9a-f]{40}$/i.test(value) && !/^0x0{40}$/i.test(value)
  ? value.toLowerCase() : '';

// Invitation only. Never resolve a steward signature, session wallet, private
// review owner, spending record or payment destination through this function.
export function invitationGrant(wallet, invitations, profileIdentity) {
  const signer = address(wallet);
  if (!signer) return null;
  const profile = profileIdentity(signer);
  const linked = profile?.wallets?.map(address);
  if (!linked?.length || linked.includes('') || !linked.includes(signer) ||
      !linked.includes(address(profile.originWallet)) || !linked.includes(address(profile.currentWallet))) {
    throw new Error('Unverified wallet identity');
  }
  if (address(profile.currentWallet) !== signer) return null;
  return linked.find(account => invitations.has(account)) || null;
}

export function identityEndpoint(value) {
  if (!value) return '';
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash ||
      !url.pathname.endsWith('/api/wallet-migration/identity')) throw new Error('Invalid DBusker profile identity URL');
  return url.href;
}

export async function fetchProfileIdentity(endpoint, address, fetchImpl = fetch) {
  const url = new URL(endpoint);
  url.searchParams.set('address', address);
  const response = await fetchImpl(url, { cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(4000) });
  if (!response.ok) throw new Error('Wallet identity service unavailable');
  return response.json();
}
