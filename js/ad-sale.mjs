// Sale terms for a collaborative DVert: how many editions exist, how many go into the one shared pool, the price,
// and each collaborator's fixed share. Every ad chooses its own figures. On Base only.
export const POOLED_SALE = Object.freeze({
  chainId: 8453,
  sale: '0x01718253239f2C94913da8Ace63CbA0B64668791',
  usdc: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
  royaltyBps: 1000,
  // decentagency.eth: receives the optional donation of editions (tokens only, never a share of income).
  agency: '0xcAeEd8422fB5682C298B7F0971906d446fFd4e7a',
  agencyDonationBps: 1000,
  buyerRights: 'Collectible edition with permission to display and promote the finished ad. No copyright, source files or share of income.',
});
export const AD_SALE_LIMITS = Object.freeze({ maxSupply: 1_000_000, maxPayees: 20, maxPriceUsdc: 1_000_000 });

const wholeNumber = (value, min, max) => Number.isSafeInteger(value) && value >= min && value <= max;

/** USDC amount as base units (6 decimals) from a plain decimal string such as "10" or "2.50". */
export function usdcUnits(value) {
  const text = String(value ?? '').trim();
  if (!/^\d{1,7}(\.\d{1,6})?$/.test(text)) throw new Error('Enter the price in USDC, for example 10 or 2.50');
  const [whole, fraction = ''] = text.split('.');
  const units = BigInt(whole) * 1_000_000n + BigInt(fraction.padEnd(6, '0'));
  if (units <= 0n || units > BigInt(AD_SALE_LIMITS.maxPriceUsdc) * 1_000_000n) throw new Error('Enter a price above zero');
  return units;
}

export function normalizeAdSale(value) {
  if (!value || typeof value !== 'object') throw new Error('Enter the sale figures');
  const { supply, pool } = value;
  if (!wholeNumber(supply, 2, AD_SALE_LIMITS.maxSupply)) throw new Error(`Total editions must be 2 to ${AD_SALE_LIMITS.maxSupply.toLocaleString('en-US')}`);
  if (!wholeNumber(pool, 1, supply - 1)) throw new Error('Editions for sale must leave at least one for the collaborators');
  const priceUsdc = String(value.priceUsdc ?? '').trim();
  usdcUnits(priceUsdc);
  if (!Array.isArray(value.shares) || !value.shares.length || value.shares.length > AD_SALE_LIMITS.maxPayees) {
    throw new Error(`Give 1 to ${AD_SALE_LIMITS.maxPayees} collaborators a share`);
  }
  const seen = new Set();
  const shares = value.shares.map(share => {
    const wallet = String(share?.wallet || '');
    const name = String(share?.name || '').trim();
    if (!/^0x[0-9a-fA-F]{40}$/.test(wallet) || /^0x0{40}$/.test(wallet)) throw new Error(`Enter a Base wallet for ${name || 'each collaborator with a share'}`);
    if (seen.has(wallet.toLowerCase())) throw new Error('Each wallet can hold one share');
    seen.add(wallet.toLowerCase());
    if (!name || name.length > 80 || /[\u0000-\u001f<>]/.test(name)) throw new Error('Name each collaborator with a share');
    if (!wholeNumber(share.bps, 1, 10_000)) throw new Error(`Enter a share above 0% for ${name}`);
    return { name, wallet, bps: share.bps };
  });
  if (shares.reduce((sum, share) => sum + share.bps, 0) !== 10_000) throw new Error('The shares must add up to 100%');
  if (value.agencyBps !== undefined && value.agencyBps !== 0 && value.agencyBps !== POOLED_SALE.agencyDonationBps) {
    throw new Error('The donation to A Decent Agency is 10% of the editions, or none');
  }
  const sale = { supply, pool, priceUsdc, shares, ...(value.agencyBps ? { agencyBps: value.agencyBps } : {}) };
  if (shares.some(share => share.wallet.toLowerCase() === POOLED_SALE.agency.toLowerCase()) && sale.agencyBps) {
    throw new Error('A Decent Agency already holds a share; turn the donation off or remove that share');
  }
  const plan = adSalePlan(sale);
  if (sale.agencyBps && plan.donation.amount < 1) throw new Error('Raise the total editions so 10% is at least one edition');
  const kept = supply - pool - (plan.donation?.amount || 0);
  if (kept < 1 || plan.kept.some(row => row.amount < 1)) {
    throw new Error(`${Math.max(0, kept).toLocaleString('en-US')} kept editions cannot give every collaborator at least one; raise the total or lower the number for sale`);
  }
  return sale;
}

/**
 * What the mint sends where. An optional donation of 10% of all editions goes to A Decent Agency first; the pool is
 * as entered; the rest is kept by the collaborators by their shares, any indivisible remainder going to the largest.
 */
export function adSalePlan(sale) {
  const donation = sale.agencyBps ? { wallet: POOLED_SALE.agency, amount: Math.floor(sale.supply * sale.agencyBps / 10_000) } : null;
  const kept = sale.supply - sale.pool - (donation?.amount || 0);
  const rows = sale.shares.map(share => ({ ...share, amount: Math.floor(kept * share.bps / 10_000) }));
  const largest = rows.reduce((best, row) => row.bps > best.bps ? row : best, rows[0]);
  largest.amount += kept - rows.reduce((sum, row) => sum + row.amount, 0);
  return { pool: sale.pool, kept: rows, ...(donation ? { donation } : {}), priceUnits: usdcUnits(sale.priceUsdc), payees: rows.map(row => row.wallet), bps: rows.map(row => row.bps) };
}

/** Whether a mint's editions ({ recipient, amount }) are exactly this sale's plan: each collaborator's kept editions and the pool. */
export function mintedMatchesSale(sale, editions) {
  const plan = adSalePlan(sale);
  const list = rows => rows.map(([wallet, amount]) => `${String(wallet).toLowerCase()}:${amount}`).sort().join();
  return list([...plan.kept.map(row => [row.wallet, row.amount]), [POOLED_SALE.sale, plan.pool],
    ...(plan.donation ? [[plan.donation.wallet, plan.donation.amount]] : [])]) ===
    list(editions.map(edition => [edition.recipient, edition.amount]));
}

/** Even shares in basis points that add up to exactly 100%. */
export function evenShares(count) {
  const base = Math.floor(10_000 / count);
  return Array.from({ length: count }, (_, i) => base + (i < 10_000 - base * count ? 1 : 0));
}

/** One plain sentence describing the figures, for the Studio and the owner's mint queue. */
export function describeAdSale(sale) {
  const plan = adSalePlan(sale);
  const n = value => value.toLocaleString('en-US');
  return `${n(sale.supply)} editions: ${n(sale.pool)} for sale together at ${sale.priceUsdc} USDC each; ` +
    (plan.donation ? `${n(plan.donation.amount)} donated to A Decent Agency; ` : '') +
    plan.kept.map(row => `${row.name} keeps ${n(row.amount)} and ${row.bps / 100}% of sales and royalties`).join('; ') + '.';
}
