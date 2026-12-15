// Read the verified promotion checkpoint only. Never prepare, release or mark a
// payment complete while inspecting a migration. "Done" refers to portability
// of the obligation, not to payment unless there is a settled receipt.
export function promotionMigrationItems({ state, oldWallet, newWallet, identities, pinnedWallet,
  supporterEarners, basket, tokenKey, canRoute, nextWallet, identityConfigured, now }) {
  const items = [];
  function add(key, label, ok, evidence, blocksLink = false) {
    items.push({ key: `promotions:${key}`, label, status: ok ? 'done' : 'blocked', evidence, ...(blocksLink && { blocksLink: true }) });
  }
  const src = identities.get(oldWallet), dest = identities.get(newWallet);
  const collision = identities.hasRecord(newWallet) || !src.recordWallet || !dest.recordWallet ||
    (src.currentWallet !== oldWallet && src.currentWallet !== newWallet) ||
    (dest.wallets.length > 1 && dest.originWallet !== src.originWallet);
  add('profile', 'Promotion identity and referrals', identityConfigured && !collision,
    collision ? 'The destination has independent promotion records or another profile link. Do not combine the ledgers.'
      : !identityConfigured ? 'Promotion identity lookup is not configured.'
        : 'No competing destination ledger. Memberships, inviter links, votes and claims keep their original keys.',
    collision || !identityConfigured);
  for (const campaign of state.campaigns) {
    const claims = state.claims.filter(c => c.campaignId === campaign.id);
    const label = detail => `${campaign.title} · ${detail}`;
    function payout(key, detail, original, pinned, status, hash) {
      if (original !== oldWallet && pinned !== oldWallet) return;
      const historical = ['paid', 'delivered'].includes(status);
      const fixed = pinned || (campaign.application || historical || status.endsWith('-pending') ? original : '');
      const route = fixed || nextWallet(original, campaign);
      const portable = fixed ? route === newWallet : canRoute && [oldWallet, newWallet].includes(route);
      add(`${campaign.id}:${key}`, label(detail), historical || portable,
        historical ? `Settled to ${route} in ${hash}. Original receipt retained.`
          : fixed ? `${status}; bound to ${route}. ${portable ? 'Destination retained.' : 'Reconcile the original obligation; do not reissue it.'}`
            : `${status}; not prepared. Work reference retained. ${canRoute ? `The independent payout resolver is checked at preparation (currently ${route}).` : 'No migration-aware payout resolver configured.'}`);
    }
    for (const claim of claims.filter(c => c.status !== 'rejected')) {
      if (!claim.legs) payout(`claim:${claim.id}`, 'reward', claim.wallet, pinnedWallet(claim, null, claim.wallet), claim.status, claim.txHash);
      else for (const leg of claim.legs.filter(l => l.kind === 'wallet')) {
        payout(`claim:${claim.id}:${leg.id}`, leg.id, leg.recipient, pinnedWallet(claim, leg, leg.recipient), leg.status, leg.txHash);
      }
    }
    for (const award of [...(campaign.giftAwards || []), ...(campaign.bonusAwards || [])]) {
      if (award.status !== 'supporter-only') payout(`gift:${award.id}:${award.wallet}`, 'gift', award.wallet,
        pinnedWallet(award, null, award.wallet), award.status, award.txHash);
      if (award.ensName && award.wallet === oldWallet) {
        const delivered = award.ensName.status === 'delivered';
        add(`${campaign.id}:ens:${award.id}:${award.wallet}`, label('mainnet ENS gift'), delivered,
          delivered ? `Registered to ${award.ensName.owner} in ${award.ensName.registerTxHash}.`
            : `${award.ensName.status}; mainnet registration still names ${oldWallet}. Busking Base payout forwarding does not transfer ENS ownership.`);
      }
    }
    const earners = new Set([...supporterEarners(state, campaign), ...(campaign.supporterToken?.eligibleWallets || []),
      ...(campaign.supporterToken?.deliveries || []).map(d => d.wallet)]);
    for (const earner of earners) for (const token of basket(campaign) || []) {
      const key = tokenKey(token);
      const d = campaign.supporterToken?.deliveries?.find(item => item.wallet === earner && (item.tokenKey || tokenKey()) === key);
      payout(`supporter:${key}:${earner}`, `Supporter #${token.tokenId}`, earner, d ? d.preparedWallet || d.wallet : '',
        d?.status || 'owed', d?.txHash);
    }
    if (campaign.application && now <= Date.parse(campaign.claimDeadline) && !['archived', 'draft'].includes(campaign.status) &&
        state.members.some(m => m.campaignId === campaign.id && m.wallet === oldWallet) &&
        !claims.some(c => c.wallet === oldWallet && c.status === 'paid')) {
      // A registration with no votes or claims has earned nothing to strand on the original wallet.
      const engaged = (state.votes || []).some(v => v.campaignId === campaign.id && v.wallet === oldWallet) ||
        claims.some(c => c.status !== 'rejected' && [c.wallet, c.subjectWallet].includes(oldWallet));
      add(`${campaign.id}:external`, label('Canopy participation'), !engaged, engaged
        ? 'Canopy membership and signing authority stay on the original wallet.'
        : 'Registered on the original wallet with no votes or claims. Nothing is carried over; register the new wallet after this migration completes.');
    }
  }
  return { items };
}
