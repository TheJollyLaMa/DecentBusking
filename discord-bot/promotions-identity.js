// Promotion rows and work references keep their historical keys. A linked profile
// can act on exactly one such ledger, never silently merge two independent ones.
export function promotionIdentities(state, resolve, address) {
  const keys = new Set();
  const external = new Set(state.campaigns.filter(c => c.application).map(c => c.id));
  for (const c of state.campaigns) if (!c.application) {
    for (const w of [...(c.curatedReferrers || []), ...(c.supporterToken?.eligibleWallets || [])]) keys.add(w);
  }
  for (const m of state.members) if (!external.has(m.campaignId)) { keys.add(m.wallet); if (m.referrer) keys.add(m.referrer); }
  for (const c of state.claims) if (!c.application && c.subjectWallet) keys.add(c.subjectWallet);
  for (const i of state.inviters || []) { keys.add(i.wallet); keys.add(i.referrer); }
  const cache = new Map();
  const read = wallet => {
    const identity = resolve(wallet);
    const originWallet = address(identity?.originWallet), currentWallet = address(identity?.currentWallet);
    const wallets = [...new Set(identity.wallets.map(address))].sort();
    if (![wallet, originWallet, currentWallet].every(w => wallets.includes(w))) throw new Error('Invalid promotion profile identity');
    const conflict = wallets.some(w => w !== originWallet && keys.has(w));
    return { originWallet, currentWallet, wallets, recordWallet: conflict ? null : originWallet };
  };
  function get(wallet) {
    if (!resolve) return { originWallet: wallet, currentWallet: wallet, wallets: [wallet], recordWallet: wallet };
    if (!cache.has(wallet)) cache.set(wallet, read(wallet));
    return cache.get(wallet);
  }
  function key(wallet) {
    const profile = get(wallet);
    if (!profile.recordWallet) throw new Error('Conflicting promotion records on linked wallets; steward review required');
    return profile.recordWallet;
  }
  return { get, key, hasRecord: wallet => keys.has(wallet),
    assertUnchanged() {
      for (const [wallet, before] of cache) if (JSON.stringify(read(wallet)) !== JSON.stringify(before)) {
        throw new Error('Wallet migration changed during this action; refresh and sign again');
      }
    },
    publicLinks() {
      const links = {};
      if (resolve) for (const wallet of new Set([...keys, ...cache.keys()])) {
        const profile = get(wallet);
        if (profile.wallets.length > 1) for (const alias of profile.wallets) links[alias] = {
          recordWallet: profile.recordWallet, currentWallet: profile.currentWallet };
      }
      return links;
    },
  };
}
