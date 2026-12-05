export function rosterPeople(data = {}) {
  const wallet = value => /^0x[0-9a-f]{40}$/i.test(String(value || '')) ? value.toLowerCase() : '';
  return [...(data.contributors || []), ...(data.invitedParticipants || [])].map(entry => ({
    wallet: wallet(entry.walletAddress),
    name: entry.displayName || entry.github || '',
    referredBy: wallet(entry.referredBy),
    referredByName: entry.referredByName || '',
  }));
}
