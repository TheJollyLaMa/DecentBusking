import { repositoryWorkReferenceText } from './repository-payroll-status.mjs';

const address = value => /^0x[0-9a-f]{40}$/i.test(value || '') && !/^0x0{40}$/i.test(value) ? value.toLowerCase() : '';

// Only the maintainer's GitHub registry selects a new repository payee.
// Historical addresses are evidence, not additional invitations or signers.
export function repositoryPayee(entry, registry) {
  const handle = String(entry?.contributorGithub || '').toLowerCase();
  const accounts = registry?.contributors?.filter(row => row.github?.toLowerCase() === handle);
  if (!handle || accounts?.length !== 1) throw new Error('Review the contributor registration before paying.');
  const [account] = accounts;
  const registered = address(account.walletAddress);
  const queued = address(entry.contributor);
  if (!registered || !queued || account.payoutMode || entry.retainedInFund ||
      ![registered, ...(account.previousWalletAddresses || []).map(address)].includes(queued)) {
    throw new Error('The queued wallet does not match the contributor registration or its recorded history.');
  }
  if (registry.contributors.some(row => row !== account && [row.walletAddress, ...(row.previousWalletAddresses || [])]
    .some(wallet => [registered, queued].includes(address(wallet))))) throw new Error('Conflicting contributor wallet registration.');
  return account.walletAddress;
}

export function repositoryQueueView(entry, registry) {
  const contributor = repositoryPayee(entry, registry);
  const account = registry.contributors.find(row => row.github.toLowerCase() === entry.contributorGithub.toLowerCase());
  const moved = address(contributor) !== address(entry.contributor);
  // The worker cannot see an open MetaMask prompt, a privately submitted
  // transaction, or the owner's other browser. An unused ref is not clearance.
  const reviewed = !moved || (account.reviewedPayrollRoutes || []).some(review =>
    address(review.from) === address(entry.contributor) && address(review.to) === address(contributor) &&
    review.workReferenceText === repositoryWorkReferenceText(entry));
  return { ...entry, queuedContributor: entry.contributor, contributor, routeNeedsReview: !reviewed };
}
