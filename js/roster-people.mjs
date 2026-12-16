export function rosterPeople(data = {}) {
  const wallet = value => /^0x[0-9a-f]{40}$/i.test(String(value || '')) ? value.toLowerCase() : '';
  return [...(data.contributors || []), ...(data.invitedParticipants || [])].map(entry => ({
    wallet: wallet(entry.walletAddress),
    // A migrated person keeps their records under the original address.
    wallets: [entry.walletAddress, ...(entry.previousWalletAddresses || [])].map(wallet).filter(Boolean),
    name: entry.displayName || entry.github || '',
    referredBy: wallet(entry.referredBy),
    referredByName: entry.referredByName || '',
  }));
}
