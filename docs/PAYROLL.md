# DecentBusking Payroll

## Base Payroll Panel

Promotional offers use the separate **Promotionals (`dbusk-promotionals`)**
allocation, not artist or development payroll. Create/deposit using Left ankh →
Admin Community Calendar → Fund Allocations, then review offers and reward claims in Admin → Invites & Promotions.
See [promotions setup, activity rules and payment recovery](PROMOTIONS.md).

Campaign Payroll, its history, Supporter escrow rows and the left-ankh action
badges show only DecentBusking campaigns (including older campaigns without an
application tag). Canopy campaigns share the worker but are reviewed and paid in
**DecentCanopy → admin tree → Payroll → Campaign payouts**. Existing claims,
approvals, transaction journals and fund balances are preserved; nothing is
transferred by switching between the two workspaces.

New `mixed-asset-v2` referral claims show and pay each wallet leg in its own
fixed ETH or USDC currency. Top10 and Playback shares are USDC only. After the
campaign fills, closes or ends, each earned fund share still requires the
existing two-stage Payroll flow: release its USDC from `dbusk-referrals` to the
admin, then deposit that exact USDC amount into its destination fund and verify
the receipt. Approval alone is not payment; there are no automatic swaps.
History and budget bars keep ETH and USDC totals separate.

Optional completion Supporter baskets unlock when every conversion slot is
completed and approved, independently of cash-payment progress. Only invited
referrers with an approved conversion earn a basket. These new campaign NFTs
must be in campaign escrow before activation; their delivery cannot silently
fall back to the admin wallet. Older campaigns retain their own delivery terms.

Active payroll is Base-only. Historical records are preserved outside the active queue; see [retired payroll history](LEGACY-PAYROLL.md). The public Left Ankh entry is Playback Tally; Admin Nft Mint and Payroll are visible only to the configured admin wallet. UI visibility does not replace transaction-level owner and role checks.

The admin's green payroll badge leads from the closed left ankh through its Payroll menu row to the sections needing attention. Inside Payroll, badged shortcuts scroll to the relevant section; section, receipt and action badges continue the trail to the work itself. Counts combine weekly funds with unpaid frozen commitments (Playback / Top10), unpaid repository items, unpaid pinner receipt entries, pending node approvals, Supporter deliveries, fund matches and campaign claims needing admin review or settlement. They are action counts, not a single recipient count or current-week estimates. Wallet migrations retain their separate blue notification trail. Optional treasury operations, active-node suspension, paid receipts and campaigns waiting for claimant evidence do not earn green action badges.

The read-only reminder refreshes every minute while visible, on wallet changes, and after payment, ledger, pinner-registration or campaign updates; opening Payroll or a receipt does not dismiss it. An unavailable source shows `!` and a shortcut without hiding known work from other sources. Pinner badges use the same immutable receipts and on-chain-completion-derived `paidWorkReferences` as the payment view; a newly reset weekly qualification counter does not hide older unpaid awards. Reuses the existing pinner/campaign queues and shadow-header trail; it never initiates settlement or changes payment permissions. Badges clear when refreshed verified state reports the work complete.

The panel opens with a week-first **Weekly Artist Payments** workspace: choose a completed week, review and back up receipts, then confirm wallet payments. Separate Playback and Top 10 cards show the unpaid amount, payment progress, readiness and the next required action. Missing receipts say **Not prepared**, not zero dollars. Expand a card's recipients to review wallets or copy technical payment references. There is no manual contributor-identity entry. Existing payment references and frozen amounts are unchanged.

**Estimates & allocation settings**, **Treasury & preparation details**, backup import, and Payment History & Proofs are collapsed secondary controls below the primary workflow. Router deposits and owner recovery now live in **Admin Community Calendar → Fund Allocations**, not Payroll. Repo Dev Bot Payouts remain separate; beneath them, **🎖 Supporter tokens owed** lists referral-campaign Supporter tokens to send directly from the admin wallet (see [Supporter tokens owed](PROMOTIONS.md#-supporter-tokens-owed)). New York budgets are automatically prepared from unreserved funds; legacy UTC receipts retain their existing amounts. Opening or previewing the panel never moves funds. Current-week shares are provisional; only closed weeks with published receipts can offer owner-authorized payouts.

Playback drafts group qualified weekly plays by verified artist wallet and distribute the selected budget proportionally with exact six-decimal token-unit rounding. The share calculation includes every qualified play, including plays whose artist has no valid wallet by the Monday New York cutoff. That artist's share is forfeited for the week, is not redistributed, and remains unreserved in the fund for the next week's budget. Amounts below the selected minimum and rounding remainder likewise stay unallocated. Current weeks remain provisional.

New Top 10 allocations rank individual songs by positive weekly net votes (upvotes minus downvotes), breaking ties by plays, title, then track ID, exactly like the public chart. First place receives half the unreserved weekly prize budget; each following place receives half the remainder, with the final ranked prize receiving the remaining amount when the minimum threshold requires consolidation. Prizes must exceed $0.10, so smaller pots fund fewer than ten places; pots of $0.10 or less remain unallocated. One artist may earn multiple song prizes. Each winning song has a separate payout reference. A winning song without a valid linked artist wallet by the Monday New York cutoff forfeits its assigned prize; that prize is not redistributed and remains unreserved in the Top 10 fund for the next week's budget. Current estimates refresh with votes and confirmed sponsor/advertising funding; closed-week receipts freeze at Monday midnight in America/New_York. Schema v5 records song IDs and titles; older artist-based receipts retain their existing amounts and paid-reference identities. Public site votes are anonymous and are not Sybil-resistant: these are owner-reviewed prizes, not a proof of unique humans. Playback payroll remains artist-based and uses qualified plays, not votes.

New payout plays and vote changes use `NY-YYYY-MM-DD` buckets starting Monday 00:00 `America/New_York`, including daylight-saving transitions. UTC history is also retained. The first New York week is partial from rollout; old aggregates are not relabelled. Old buckets and all-time counters survive rollover and restart. Repeated Discord count snapshots apply only their delta; historical backfill never creates new weekly prize votes.

Read-only treasury status checks USDC approval, fund existence/activity and balances, plus the owner's Base ETH gas balance. Separate fund slugs are `dbusk-playback` and `dbusk-top10`; the development fund is not used as the radio budget. Funds are never automatically created or funded.

### Admin Fund Allocations

Open **Left ankh → Admin Community Calendar → Fund Allocations** near the bottom
of the calendar. Its switchable bar/pie chart uses verified project allocations,
with separate ETH and USDC views. Opening this workspace does not fetch the
payroll queue or payment ledger. The chart shows total balances, not spendable
campaign budgets; incomplete registry metadata is reported, not invented.

For the first referral campaign:

1. Choose **Prepare referral fund**. The permanent slug is `dbusk-referrals`
   (plural). If already registered it selects that allocation instead.
2. Review the suggested name/purpose, save the public metadata to IPFS, then
   separately review and create the empty allocation on Base.
3. Enter the ETH amount and choose **Review ETH deposit**. Keep extra Base ETH
   for gas. Native funding needs no ERC-20 approval.
4. In the existing referral campaign editor, select ETH and review the budget,
   gifts and existing commitments. The editor checks available funds and offers
   to deposit any remaining shortfall before publication. Depositing alone
   neither reserves a budget nor publishes a campaign.

**New fund** supports other purpose slugs using the same metadata/creation flow.
Verified additions enter the admin chart and public Fund Us chart, splits and
bunny rotation on creation/refresh. **Archive selected allocation** deactivates
it on-chain, stops deposits/payouts (including referral claims), and removes it
from active charts and Fund Us. Nothing is deleted: the admin archive retains
both balances, and **Manage / restore** exposes restoration and owner recovery.
Consider outstanding commitments before archiving or recovering.

Creation, deposits, ETH recovery and archive/restore have explicit review dialogs.
ETH recovery sends only to the registered owner, including while inactive.
Exact router event receipts are verified; uncertain broadcasts remain locked.
Use **Unresolved ETH / archive transaction** and the original/replacement hash
before retrying. An unrelated failed receipt never unlocks the action. These
journals are browser-local, not protection across devices or cleared storage.
Existing USDC receipt controls and journal keys are preserved.

Reuse decision: adapt the existing [public chart renderer](../js/fund-visual.mjs),
[fund discovery and ETH contribution journal](../js/fund-contribution.mjs),
[metadata/creation/USDC helpers](../js/settlement-funds.mjs), and
[referral budget checks](../js/referral-campaign-editor.mjs). The donor contract
is ArtFi's `contracts/ArtFiSettlementRouter.sol` at commit `843e770`:
`allFundIds`, `setFundActive`, `fundNative` and `recoverFund`. It has no deletion;
archival preserves identity/history. No contract or speculative shared package
is added. Shared-router foreign funds are excluded by project metadata identity;
ETH and USDC cannot be interchanged. Receiving-app tests cover creation followed
by exact-wei native funding, lifecycle/owner/role checks, archived recovery and
public-vs-admin discovery. Chrome verification covers review cancellation,
receipt locks, public archive removal and responsive chart views using mocks;
no real transactions or campaign publication are part of validation.

### Referral fund matches

Beneath the Supporter queue, **Referral fund matches owed** handles new
versioned musician campaigns after they end, close or fill. Each approved
newcomer creates only their earned Top10/Playback entries; unfilled slots do
not create debts. The ETH source amount and publication-fixed USDC match are
shown separately, with the newcomer and both BaseScan receipts.

**Release & match** explicitly pays the source share from `dbusk-referrals`
to the configured admin wallet, enabling that router recipient if needed,
then asks for the matching USDC deposit. There is no automatic swap. The
admin must arrange USDC and keep Base ETH for gas. Declining the second step
leaves the verified source paid and the deposit owed; resume with
**Deposit USDC**, without paying the source twice.

Preparations and broadcast hashes are journaled per claim/leg/phase. Unknown,
replaced or timed-out transactions remain protected. **Check receipt** uses
the original or successful matching replacement transaction, not an approval.
**Review unsent** releases only a preparation without a recorded payout or
deposit hash after an explicit wallet-history reason. An unrelated revert
never unlocks a phase. Source release needs an exact canonical, twice-confirmed
`PayrollPaid`; target completion needs exact owner `FundFunded` and native-USDC
transfer proofs. A source reorg blocks the target stage. Source payouts reduce
ETH commitments immediately; only both verified stages mark the fund leg paid.
Pending source payments also block rejection, amendments and archiving.
The queue and Supporter transfers share Payroll's wallet-write lock.

### Sibling repo payroll (DecentCanopy)

Beneath **Settle All**, **🌳 DecentCanopy repo payroll** lists Canopy's pending
GitHub payouts so one Monday session covers both repos. It reads Canopy's
`payroll-queue.json`, `contributor-accounts.json` and `payroll-assets.json`
from `main` and pays from Canopy's own `decentcanopy-repo-dev` allocation on the
same shared router, never from `dbusk-repo-dev`. The fund line shows the
balance and any shortfall; **➕ Add X USDC** (or **🌱 Open fund + add X USDC**
when the allocation is missing) deposits exactly the shortfall in one press.
Opening needs the router admin wallet.

Only exactly registered contributors are payable here: one registry row whose
wallet equals the queued wallet, no shared or blocked wallet, no retained
credit, and a contributor, implementer, idea-originator, bug-catcher or tester
role. Pinner, airdrop and moved-wallet entries say **Pay from the DecentCanopy
panel**. Each Pay re-reads Canopy's files and refuses if anything changed. After
paying, copy the transaction hash under the receipt (📋) and run Canopy's
**Settle Payroll** workflow with it; one run records every entry that
transaction paid, after checking each one against the router's `PayrollPaid`
log on Base. Work references match Canopy's own formula, so neither
panel can pay the same entry twice.

The logic lives in `js/sibling-payroll.mjs`; DecentCanopy vendors it unchanged
as `scripts/vendor/busking/sibling-payroll.mjs` and shows this repo's queue the
same way. Change it here first, then refresh the Canopy copy.

### USDC Deposits

The public fund pills open immediately; wallet names enhance the rows after
transaction proofs appear. The default view shows this week's pending estimates
in full, without a pending-list dropdown. Recent data covers this week plus the
previous two completed New York weeks; the visible activity table stops at the
earliest payment in the second-most-recent weekly payout run, retaining all
payments in that run and newer additions. Earlier activity is available under
**Weekly archives**, which fetches a lightweight week index only when
opened, then each selected week's income, actual payouts and frozen allocation
receipts on demand. Funding-only weeks are included. BaseScan links remain
available for both income and payouts; an allocation is not proof of payment.

Open **Playback fund → ⓘ** for the weekly share calculation. For example, 20 of
the station’s 100 qualifying plays earn 20% of the unreserved pot before song
splits. The denominator is plays, not uploads, NFT mints, album listings or votes.
The Top 10 pill has separate help for its pending prizes.

The centered **Fund Us** button and About's matching button open the same
contribution modal. Opening About no longer fetches the complete ledger or
resolves its wallets. Fund Us lazily reads the Base router through the shared
public-first read provider. Existing active funds render first; the router's
`allFundIds` registry then supplies additional funds whose public metadata matches
the `decentbusking/settlement-fund/v1` schema, slug/hash, Base chain,
router address and fund ID. Other projects sharing the router are excluded.
Names and descriptions render as text, not markup. Metadata outages or identity
mismatches show an incomplete-discovery warning and retry action without hiding
verified balances. Discovery runs on opening/refreshing, not a background chain
scan; confirming a new fund in this app invalidates the cache and refreshes an
open popup. Results are otherwise shared for 15 seconds and refreshed after
contributions. Failed registry/balance reads disable new contributions and show
an explicit retry state, never invent zero balances.
Custom purpose slugs do not need a `dbusk-` prefix: this preserves the existing
fund creator. The app-specific schema and matching on-chain identity establish
which project's fund it is, not a cosmetic name prefix.

The switchable 3D-style bar/pie visual shows current total balances, not weekly
spendable budgets or fundraising targets. ETH and USDC have separate views and
exact amount labels. Top10 and Playback accept USDC only in this UI; other
active funds offer both USDC and native ETH. ETH is not converted into USDC and
does not increase USDC payroll budgets. The information button explains funding
sources and how to inspect weekly income/payout proofs and router events.
USDC quick fills are 1, 2, 3, 5, 8, 13, 21, 108 and 1234.

The icon-only bunny walks through every displayed fund, spotlighting its chart
row with purpose and participation guidance. Back/Next/Finish, Escape, keyboard
focus containment and reduced-motion support are included. The guide
owns keyboard input ahead of the page-wide tutorial while its native modal is
on top, so Escape/Tab cannot be intercepted by the older tour. Versioned module
aliases keep cached header/About/tutorial entry points on one contribution UI.
It temporarily shows USDC so every fund is represented, then restores the prior currency. It
does not connect a wallet, fill contribution amounts or request transactions.
Only Playback/Top10 describe weekly artist allocations; work/booking/campaign
funds follow their own approvals. Approved, qualifying pinners have a separate
weekly Base USDC reward path; see [Earn by Pinning](../wiki/Earn-by-Pinning.md)
and the live IPFS panel for current status.
New funds use their metadata `description` and optional text `earningRules`
(up to 2000 characters); missing rules explicitly make no weekly reward promise.
Newly discovered funds enter the chart, selector, splits and guide together.

Each currency has a separate total. Custom splits use either percentages that
total 100% per currency, or exact amounts that sum to that currency's total.
Integer micro-USDC/wei arithmetic preserves every unit; percentage rounding
remainders go to the last selected fund. Review opens a confirmation sidepanel
before any wallet request. It groups USDC into at most one exact remaining-total
approval, then uses one deposit per fund/currency, the minimum supported by the
existing router without a new contract or custody hop. This is not atomic.
Confirmed legs retain their transaction links if a later leg fails or is
cancelled. Contextual receipt/recovery controls live only in that sidepanel.
Continuing checks uncertain receipts and sends only remaining legs. As with single
deposits, this protection is browser-local; clearing storage or changing devices
loses the journal. Never retry an uncertain payment without checking its receipt.
**Stop unsent remainder** abandons only the unsent remainder; it refuses to
unlock an uncertain transaction and never refunds confirmed contributions.

Reuse: this adapts `configuredSettlementFunds` and `depositSettlementUsdc` in
[settlement-funds.mjs](../js/settlement-funds.mjs), the existing contribution
journal, [fund-archive.mjs](../js/fund-archive.mjs), and ArtFi's existing
`ArtFiSettlementRouter.fundNative` path already used by the referral editor.
No new contract or fund is created. The renderer uses CSS depth and conic
gradients, not a new chart dependency.
The fund guide adapts the existing [fund-tour.mjs](../js/fund-tour.mjs)
top-layer spotlight/bunny, keyboard and reduced-motion patterns. Discovery uses
ArtFi's existing `ArtFiSettlementRouter.allFundIds` registry (commit `843e770`),
with Busking-specific metadata checks rather than displaying all shared funds.

Select an existing active fund in Fund Allocations, enter the deposit amount, and confirm the deposit action. The app verifies native Base USDC, six decimals, asset approval, wallet balance, and Base network. It requests an ERC-20 approval only if the current allowance is insufficient, for the exact intended amount rather than an unlimited allowance; then it requests the `fundToken` transaction. Approval is not a deposit. Depositing into a fund is not an artist payout.

Pending approval/deposit stages and hashes are kept in browser storage. An unresolved operation locks another deposit to that fund. Check its receipt or supply the replacement transaction hash; unlocking requires a successful matching Approval/FundFunded event, or the exact recorded reverted transaction. An approval cannot unlock an operation already marked as a deposit. Unknown broadcasts remain locked for wallet-history review. This journal is browser-local: changing devices or clearing storage loses it, so always check wallet history before retrying an uncertain deposit.

### Owner USDC Recovery

In Fund Allocations, select the fund and expand **Recover USDC to Owner Wallet**. Enter the remaining amount to recover; the recipient is fixed to the configured owner. Confirm the Base wallet transaction. The helper requires `DEFAULT_ADMIN_ROLE`, a real deployed router, native USDC, and sufficient fund/actual token balances, then static-preflights and verifies the exact router recovery plus token transfer events. Recovery remains possible while paused or inactive. It is not a repayment reversal and can leave reviewed payouts underfunded.

If a receipt is uncertain, recovery/deposit controls for that fund stay locked. Use **Check Recovery Receipt** with the original or replacement hash. Only an exact successful recovery proof or the recorded reverted transaction unlocks another attempt. The journal is browser-local; do not clear it or change devices to bypass it. Recovery still involves contract/admin risk and gas, not wallet-equivalent safety. Test a small deposit and recovery yourself before larger deposits; development verification uses mocks and does not move user funds.

### Weekly Artist Payments

Clicking **Pay** proceeds directly to the wallet transaction prompts, without an
additional browser confirmation dialog. Receipt validation and on-chain payment
checks still run before transactions.

The first confirmed payroll transaction opens one nonmodal confirmation panel.
It stays open until closed and collects Playback and Top 10 transactions for the
same week in this browser session, including resumed attempts. Each row links to
BaseScan; combined wallet payments show their song count. Totals show confirmed
USDC by category and overall, plus actual ETH fees for wallet approvals, payouts
and any reverted transactions observed by the flow. Gas includes receipt execution
fees and Base L1 data fees (and operator fees when provided); unavailable receipt
fees are explicitly marked incomplete, never estimated as zero. Stopped attempts
keep their confirmed results and costs. This session summary is not durable payment
history: reloading starts a new summary; the on-chain ledger remains authoritative.
Recipient labels resolve to the signed creator-profile display name, registered
contributor name, verified ENS name, or linked Discord display name, in that
order. Names are presentation only: each recipient remains independently
linked to their BaseScan address, and the transaction link remains available.
If lookup is unavailable, the panel shows the wallet address and says names
could not be resolved. This does not change payout identity or the frozen
receipt. Other site payment celebrations are unchanged.

1. Deposit native USDC into the relevant Playback or Top 10 allocation. The schedule closes Sunday/Monday at 00:00 New York time. It does not create or fund allocations for you.
2. The running worker checks every 15 seconds and publishes eligible closed-week allocation JSON plus a retained IPFS schedule checkpoint. Default `radioPayflow` uses 100% of unreserved money, a 0.01 USDC minimum and a 1 USDC significant-share warning. Current/boundary balances cap budgets; deposits after close do not fund the previous period. Existing unpaid receipts reserve money in service accounting, not contract-enforced escrow. Older eligible weeks are handled first on catch-up. If RPC historical state or IPFS is unavailable, preparation stops and the dashboard reports it. Sleeping/stopped service execution is delayed until it resumes.
3. Export the receipt backup. It contains the IPFS URI and metadata hash and can be imported on another browser after validation. Keep using the same receipt when resuming a partial settlement.
4. No separate recipient setup is needed. **Pay** uses the artist wallets already recorded in the frozen earned allocation. If a wallet is not yet enabled on the shared router, the same flow requests a one-time allowlist transaction before payouts. Confirm it in your wallet; it does not transfer USDC. Existing nonzero contract identity hashes are preserved; new wallets use the same wallet-derived `radio-artist:<lowercase-address>` identity as radio payouts, never an inferred display name. The owner needs `CONTRIBUTOR_ADMIN_ROLE` for new approvals. Already enabled wallets are skipped, and each missing wallet is enabled only once even if it earned multiple prizes. A failed or rejected approval stops payouts; retry the same receipt. This does not reassign historical earnings to a new wallet or a later NFT owner.
5. Use the **Pay** button on the Playback or Top 10 card. Its label counts remaining artist wallets, not songs; after a partial payment it reads **Pay remaining**. Paid and approval states are read from Base and shown in the expanded recipients. Top 10 prizes are grouped case-insensitively by wallet: seven song prizes earned by three wallets require three payout transactions; ten different wallets require ten. Multiple unpaid songs for one wallet use the router's `payoutBatch`, which transfers their combined total while emitting a separate payment event and marking the original reference paid for every song. A single remaining entry uses `payout`. Frozen receipts, individual prize amounts and Discord song rankings are unchanged. Each wallet payment is atomic, but the complete multi-wallet queue is resumable, not atomic. Before each wallet transaction, already-paid song references are excluded again, so partial settlements can safely resume. The app checks Base owner, `PAYROLL_ROLE`, native USDC approval, router pause state, active fund, exact reviewed totals and sufficient balance, then static-preflights each payout or batch.
6. Refresh and resume the same receipt after any interruption. `completedWorkReferences` skips confirmed payments on-chain. References identify station/version/chain, week, category and recipient, not the amount or budget, so changing those does not permit paying that recipient twice for the same category/week.

New York receipt schema 3 includes exact timezone/start/end boundaries and distinct references. A paid UTC receipt overlapping a new period causes a manual-reconciliation error instead of a second payment. Legacy receipts remain accessible. Automatic New York budgets are read-only in the dashboard; changing `payroll-assets.json` affects future preparation, not already-published receipts. A proposal is not proof of payment.

`radioPayflow.ignoredWeeks` explicitly excludes the partial rollout week `NY-2026-10-05` from receipt preparation while retaining its plays and votes in history. Its stale unpaid receipt is removed from reservations. If the old payflow checkpoint is unreachable, `resetUnavailableCheckpoint` permits a fresh empty schedule only while an ignored week is configured; this releases service-side reservations but does not move USDC.

`radioPayflow.ignoredWeeks` explicitly excludes `NY-2026-10-05`, the partial rollout week, from preparing or reserving payouts. Its play/vote history remains visible for audit; its stale unpaid receipt is removed from the durable schedule, leaving the Playback funds available for later weeks. This exclusion does not send or recover funds.

When a Pinata playlist restore fails, the worker can merge explicitly identified older playlist snapshots' per-week payroll counters into matching current tracks in snapshot-time order without replacing newer track data. Each CID and the latest merged snapshot time are recorded in the playlist so counters are not applied twice. This restores reporting inputs only; it does not create a payout transaction or bypass owner review.

Funding meters show balances, pending commitments and unreserved budgets. My Playbacks shows the connected wallet's current New York-week estimated artist share and indicative song contribution, separate from its All Time table. These are not claimable balances, accrued debt, or guarantees. Anonymous votes still need owner scrutiny. No claims, automatic payouts, or signing key on the worker are introduced.

Receipts are owner-reviewed, not trustless claims: the bot attests playback and the owner controls treasury/roles. The shared router enforces per-reference replay protection but does not freeze a station-wide weekly budget/root. Never finalize a different receipt for the same week/category on another device after partial payment; import the original backup. Different new recipients can otherwise create additional owner-authorized obligations. Amounts below the minimum remain in the fund as unallocated capital, not automatic artist arrears. Current-week and historical all-time counts cannot be paid through this flow.

### Payment Ledger And Reconciliation

Each browser-confirmed payout, including payments before a batch interruption, is queued immediately for worker reconciliation. `/api/payroll/ledger` is a public read-only integration endpoint. The worker independently reads successful Base receipts, the exact router `PayrollPaid` event, repository namespace, and canonical block hash, and requires two confirmations. It deduplicates by work reference, retains transaction/log/amount/fund/recipient/metadata proofs, and compares saved records with Base every 15 seconds in rotating groups of up to 20. Open Payroll/Admin panels refresh shared status every five seconds. JukeLoop radio state advertises the endpoint and latest snapshot URI; other DJuke/DBusk clients must consume this endpoint or the browser `payroll-ledger-synced` event. No unconfigured token contracts are minted, paid, or modified automatically.

Verified payment changes produce immediate, separately tagged `decentbusking-payment-ledger.json` IPFS snapshots. Each snapshot contains cumulative payment entries, timestamped financial observations and a link to the previous snapshot. The live group retains one latest complete state per New York calendar day for seven days (today plus six preceding days), not seven writes. Permanent Monday-to-Sunday weekly bundles embed all observed daily snapshots and their events; the worker verifies the uploaded archive before expiring daily copies. Partial weeks explicitly list missing days. Old intermediate `previousSnapshotUri` links may expire, but the embedded historical data remains. Existing legacy weekly archives and pre-policy snapshots remain untouched pending a reviewed cleanup. Allocation receipts and media are outside checkpoint pruning. Unchanged state without new events is not re-uploaded; routine event-free scan progress coalesces for up to five minutes, while verified financial changes remain immediate. Event records distinguish chain event time from observation time and do not reconstruct unrecorded history. See [checkpoint retention](../discord-bot/README.md) for grouping, daily and weekly formats, failure behavior and recovery. Backup failures remain visibly pending and retry without paying again. Restored records are rechecked before being labelled verified. An allocation receipt describes intended payments; the payment ledger records actual transactions. These proofs establish chain facts, not independent proof that the bot's play/vote observations are honest.

Set server-only `PAYROLL_GITHUB_TOKEN` to an owner credential with repository Actions write permission to dispatch exact, verified repo-dev entries to the owner-only Settle Payroll workflow. Without it, on-chain/IPFS history still reconciles but the GitHub queue/account files require the manual workflow. The workflow now independently verifies fund, asset, amount, recipient, work, repository and contributor against Base before modifying files. GitHub commits take Actions time; they are not near-instantaneous.

Set `PAYROLL_START_BLOCK` for an explicit historical scan boundary. Without a restored snapshot or configured start block, discovery begins 2,000 blocks behind startup head, then scans forward in bounded chunks; the UI reports coverage. Older unknown transactions are not silently claimed as reconciled. Supply their hashes to `/api/payroll/reconcile` or choose the correct historical start block. Newly confirmed browser payments bypass scan catch-up. API/backup convergence is seconds-scale when services are available, not guaranteed instant finality.

Weekly close-balance checks require historical Base state. They use `PAYROLL_ARCHIVE_RPC_URL` when set, otherwise `https://mainnet.base.org`; configure an archive-capable Base provider if that endpoint is unavailable or rate-limited. This read-only provider is separate from the worker's normal `BASE_RPC_URL`.

### Confirmed Weekly Discord Report

The admin payroll workspace polls for updates without clearing the last verified
recipient states during a check. Unchanged review cards retain their DOM instead
of being rebuilt every poll; minute-by-minute history refreshes keep the current
display while loading. Failed recipient or treasury checks still block payment
and show an error rather than leaving stale readiness active.

Newly prepared reports use a purple, emoji-rich festival-style embed celebrating
paid artists and community support. The invitation welcomes newcomers to listen,
vote, share music, and explore contributions or DVert advertising. The paid week,
verified totals, chart, artist payments, and proof links remain explicit. Each
report pings only the **@Jukebox Hero** role, resolved by name (ignoring spaces
and case) in the channel's
guild at send time (including already prepared reports); @everyone, users and
reply pings stay disabled. If the role is missing or neither mentionable nor
pingable by the bot (Mention Everyone permission), the report is held and the
error is shown instead of posting without the tag. Already prepared checkpoint
payloads otherwise retain their saved appearance so retries do not rewrite an
announcement.

The bot checks every 15 seconds for a completed New York week with both published Playback and song-based Top 10 allocations. After **every payable entry in both allocations** has a matching, independently verified Base payment in the payment ledger (two confirmations), it posts one combined report to `JUKEBOX_CHANNEL_ID` (`#decentjukebox`). Clicking Pay, accepting a wallet prompt, recipient approvals, and partial batches do not trigger a paid report. Allocation and payment backups must be healthy before posting. Weeks without both published allocations, including unfunded categories, do not trigger a combined completion report.

The report lists up to ten chart songs in chart order with each song's actual prize payout; chart positions without a payable prize are labelled `$0.00 (not payable)`. Playback is a separate list of the ten highest-paid artist wallets, sorted by total weekly Playback USDC, not individual songs or prize income. Additional Playback recipients are summarized in one count and total. Category totals include all paid entries. Display amounts are rounded to cents; the linked public payment ledger retains exact token units and transaction proofs. Forfeited/unallocated amounts are not described as payments. Reports require closed-week history matching the frozen receipts; legacy artist-ranked Top 10 receipts are not relabelled as song charts. Receipt restore/import, settlement and reporting use the full closed-week chart when validating song prizes with forfeited positions: payable rows alone cannot reconstruct those ranks or amounts. This does not rewrite the frozen receipts or their payment references.

The Discord **Payment proofs & fund walkthrough** link now opens `SITE_URL?tutorial=payroll&week=NY-YYYY-MM-DD`, preserving the site's deployment subpath. It no longer drops readers into raw JSON. The bunny guide darkens the landing page and spotlights both fund pills, opens each fund panel, explains estimates/reservations versus confirmed payouts, and expands the linked week's archive. IPFS receipts, per-payment BaseScan links, and a separate raw verified ledger link remain available. A missing archive is explicitly reported rather than substituted with another week. The guide can be replayed from either fund panel, closed with Escape, and respects reduced-motion preferences. Payroll tutorial links do not trigger the ordinary first-visit walkthrough or an NFT-share popup.

The separate `decentbusking-weekly-payroll-reports.json` Pinata checkpoint (`weekly-payroll-reports` tags) stores a prepared report before sending and its Discord message ID afterward. On retry/restart the bot searches its own messages back to the saved pre-send boundary to recover a send whose response or final backup was lost. It will not blindly resend if history cannot be read. Keep a single bot worker active for this channel and retain both the checkpoint and posted reports; deleting them defeats duplicate protection. The bot needs View Channel, Send Messages, Embed Links, and Read Message History permissions.

No new Render environment variable is required: the destination uses the existing `JUKEBOX_CHANNEL_ID`. Deploy/restart the updated worker to enable reporting; this does not authorize or initiate payouts. `/api/payroll/ledger` exposes `payrollAnnouncements` with prepared/sent status, backup state, waiting reason, and the latest error. Send/storage failures are logged as `[weekly-payroll-report]` and retried without submitting any payment transactions. Existing usage-only JukeLoop reports remain separate.

### Public Sponsorship And Fund Contributions

Both public fund panels and About offer **Fund Us**. Anyone can review a contribution to an existing active fund using the currency controls described above. Contributions reuse Base-network, deployed/unpaused router, active-fund and asset-approval checks, with exact-amount approval only if needed and a static-preflighted `fundToken` or `fundNative` call. Wallet approval and contribution are separate transactions; opening the popup, viewing a chart, choosing a preset or advancing a tutorial never requests either. Additional Base ETH is needed for gas.

After confirmation, an animated waiting screen follows wallet approval, Base confirmation and exact receipt verification. Only a fully verified series closes Fund Us and its originating About/fund panel, flies back to the cosmic landing view, and plays the shared payment celebration. Money particles travel to the donated Top10/Playback header funds or labelled destination markers for the other allocations; each marker includes the exact contributed amount and a BaseScan receipt. These are confirmed contributions, not invented updated balances.

Cancelled, pending, reverted or mismatched payments do not trigger the success flight. A partial series stays in the receipt panel with its confirmed legs and recovery controls. Continue the remainder without resending confirmed legs, or explicitly stop the unsent remainder to celebrate only what was verified. Approval-only recovery never celebrates a donation. Reduced-motion mode keeps verification and receipt feedback without orbiting or flying particles.

Reuse: this flow adapts the existing `payment-celebration.mjs` effects, `celebrate.mjs::burstInto` particles and `hidden-star.mjs` camera flight; it retains the existing contribution journals and exact receipt verifier. It adds no payment contract, wallet authority or speculative shared package.

The Top10 prize panel reads the small fund/payroll summaries, not the full transaction history. A verified contribution queues a fresh header read even if an older request is still running. Radio, cosmic visualizers and the Top10 meter must resolve to the same `space.js` module URL: a media element can have only one Web Audio source graph.

This is a direct fund contribution, not an ad purchase, an artist payout, a refundable deposit, or an automatic equal split between the funds. Contributions remain owner-managed; future artist payouts still require owner settlement. Contributions made after a weekly close cannot enlarge the closed week's frozen payouts. DVert is offered separately for advertiser campaigns that support the weekly funds under the campaign's own pricing, distribution rules, and terms. Share `?tutorial=payroll` with prospective sponsors for the current-pot walkthrough without selecting an archived week.

The browser journals each approval/deposit by Base router, wallet and fund before requesting a transaction. An unresolved operation blocks a second contribution to that same fund from the same wallet in that browser. **Check unresolved contribution** reads the recorded hash and requires the exact successful native-USDC Approval, or both router FundFunded and USDC Transfer events for the selected fund, sender and amount. A matching approval never counts as a deposit. A recorded reverted transaction unlocks a reviewed retry; missing receipts, unknown broadcasts and mismatched events remain locked. Replacements/unknown broadcasts require wallet-history review, not a blind resend. Browser-local storage does not protect across devices or after storage is cleared: never clear storage or change browsers to bypass an uncertain payment. No signing keys or new environment variables are added.

For a $10 start, a conservative example is $3 for a playback pilot and $7 retained for gas/operations, with no cash Top 10 budget yet. Preserve free radio; seek supporter tips, small fixed-price sponsor slots, or optional paid requests before committing recurring cash rewards. Paid queues and sponsorship fulfillment need reviewed contracts and clear refund/service rules; neither is implemented by this payroll preview.

DecentBusking follows the ArtFi contribution-payroll model. GitHub Actions records bounty credits in the repository ledger; the repo owner sends configured ERC-20 rewards through the existing ArtFi Settlement Router on Base. DecentBusking uses its own `dbusk-repo-dev` fund on that shared router and does not deploy a second router.

## Labels

Use exact labels whose symbol is present in `payroll-assets.json`:

- `bounty: 100 ART` or `bounty: 100 $ART`
- `bounty: 25 USDC` or `bounty: 25 $USDC`
- `test-bounty: 10 SYMBOL` or `test-bounty: 10 $SYMBOL`
- `idea-credit: @username` for an exact 80% implementer / 20% originator split
- A maintainer-approved `bug-catcher` plus exactly one `bug-catcher: @username` label, and `bug-catcher-approved`, for a 50% bug-catcher share

New queue entries include the token symbol in `currency` and `fund: dbusk-repo-dev`. `payroll-assets.json` is shared by the Node automation and browser panel. Each asset entry defines its Base ERC-20 address, contract decimals, and maximum ledger precision. ART uses eight ledger decimals and USDC uses six. Idea-credit splits that cannot be represented exactly at the selected token's precision are rejected rather than rounded.

Reporters [submit on GitHub themselves](BUG_REPORTS.md); no dedicated posting token is needed. The issue form/helper requests `bug` and `bug-catcher-pending` (create these repository labels before rollout). The owner uses **Review Bug Report** on `main` to verify the first unique whitelisted reporter, reading the actual GitHub author rather than a claimed handle. The workflow preserves unrelated labels and records approval or duplicate/rejected/spam/self-reported/maintainer-discovered. Approved reports receive `bug-catcher`, `bug-catcher: @author`, and `bug-catcher-approved`; pending and conflicting approval states cannot receive a bounty allocation.

A bounty label and qualifying merged PR are still required. Unreviewed structured reports and `bug` issues are held even if GitHub dropped the requested pending label. Review before merging, or run **Bounty Bot** manual recovery with the merged PR after review. One bug-catcher credit per issue and currency is allowed across pending, settled and retained records. Self-reported fixes cannot receive bug-catcher credit. Once bounty allocation exists, review cannot reassign attribution or add another reporter share; reconcile inconsistencies manually instead. Duplicate/rejected/spam reports receive no bounty allocation even if an old bounty label remains. Self-reported/maintainer-discovered reports may still earn an independently approved implementation bounty, but never a bug-catcher share.

The existing idea-originator policy remains 20%; it is not reduced to the 10% proposed in the #402 implementation comment without a separate policy decision. With an approved bug catcher and an idea-credit label, the bounty is split 50% bug catcher, 20% idea originator, and 30% implementer. With only bug-catcher approval, it is 50% bug catcher / 50% implementer. Idea-only work retains the established 20% / 80% split. Exact ledger precision is required; unrepresentable amounts are rejected instead of rounded. Accounts configured as `retain-in-fund` receive no wallet payout; the credit stays in the fund.

### Owner backlog notifications

**Repo Payroll Alerts** checks exact router work references on Base before creating/updating one GitHub issue assigned to the owner. Rows already completed on-chain do not count, even if the repository ledger still calls them pending. The owner is mentioned when the verified unpaid work changes, not merely when the checked block advances. Queue-producing and settlement workflows refresh it after saving the ledger; weekday 14:00 UTC and manual runs reconcile missed updates. It covers configured Base repo-dev rewards only, not retained bot credit, historical ETH, or weekly artist payroll. Zero verified unpaid work closes only this bot-owned notification issue, never a reported bug. Verification failures replace any stale count with unavailable and fail the workflow, never claim zero. GitHub notification delivery depends on the owner's notification settings.

While the admin wallet is connected, the left menu's Payroll item refreshes a verified unpaid-entry count every minute while visible using the same Base completion checks and existing bounded read-provider failover. Failures say unavailable, never zero. Open Repo Dev Bot Payouts to settle manually. The check does not rewrite pending ledger rows as settled: exact canonical transaction proofs are still required for ledger reconciliation. No alert transfers funds or invents payment receipts.

To add a future token such as DJuke or DBusk, add its uppercase symbol, Base ERC-20 address, on-chain `decimals`, and `ledgerDecimals` to `payroll-assets.json`, then approve that token on the shared router. After that, labels using the symbol are parsed and settled by the existing flow; no currency-specific code path is required.

## One-Time Fund Setup

The fund must be created and funded on the already-deployed shared router before token payouts can succeed. The Payroll panel's collapsible **Settlements Router** section can create this app's configured funds directly on Base:

1. Select Playback Payroll (`dbusk-playback`), Top 10 Prize Payouts (`dbusk-top10`), or Repo Dev Bot Payouts (`dbusk-repo-dev`). The fund ID is derived from that exact configured slug.
2. Review the metadata URI. It defaults to this site's payroll configuration with a fund-specific fragment; a valid HTTPS or IPFS URI can be supplied instead.
3. Refresh the fund status. Creation is enabled only when the connected configured admin wallet holds the router's `DEFAULT_ADMIN_ROLE` and the fund does not exist.
4. Click **Create Fund on Base** and confirm the transaction in the wallet. The panel rechecks the chain, account, deployed router, role, and existence, performs a static preflight, then waits for a successful receipt and verifies the created fund.
5. Use the USDC deposit controls to fund an existing active allocation. Creation itself deposits nothing and grants no roles.
6. For existing repo payouts, confirm the owner also has `PAYROLL_ROLE` and `CONTRIBUTOR_ADMIN_ROLE` on the shared router.

The selector also offers **Create a custom fund** for purpose-specific funds such as referrals or newcomer prizes. Use a 3–64 character lowercase slug made of letters/numbers separated by single hyphens; it is the permanent on-chain accounting ID. Fill in the fund name, purpose, and optional HTTPS website, then select **Save Metadata to IPFS**. The owner signs the existing IPFS upload authorization; this is not an on-chain transaction. The app saves public JSON containing those fields, schema version, Base chain ID, router, owner, fund ID, slug, and creation time, then fills in the `ipfs://` URI. Do not include private information. Edits to the slug or purpose fields clear the saved URI; save again before creation. Changed fund selections or wallets during an upload cannot apply a stale URI. Failed uploads can be retried. A pre-existing HTTPS/IPFS URI may still be supplied manually.

After saving, select **Create Fund on Base** for the separate wallet transaction. Created custom slugs are remembered in this browser. On another device, choose the custom option and re-enter the slug to inspect an existing fund. This form does not update metadata for an already-created fund. Creating a fund does not deposit USDC or connect it to playback, prize, or repo payout rules; those flows require explicit configuration.

The fund ID is `keccak256(UTF-8("dbusk-repo-dev"))`. Do not deploy a router or remove contributors from its shared allowlist; other repositories use the same contract.

## Merge And Recovery

The Bounty Bot runs when a pull request merges into `main`. It combines closing references in the PR body, references in the title, and GitHub-linked closing issues. Manual recovery accepts only a PR that is already merged.

Contributors request access using the Contributor Request issue form. After the maintainer verifies their GitHub handle and wallet, the maintainer adds the account to `contributor-accounts.json`. **Register once, earn everywhere:** `scripts/syncSharedContributors.js` imports that GitHub handle and wallet into every other Decent payroll repo (Busking, Canopy, Voyager, ArtFi, BigNuten, GreenTeaHut, Pilgrimages). It runs before each Bounty Bot queue and every six hours (**Sync Shared Contributors**, also manual). It only adds missing handles as `contributor` (with this repo's counters zeroed), never edits existing entries, never shares bot accounts or a wallet in `payroll-assets.json.blockedPayoutAddresses`, skips handles whose current wallets disagree, and writes nothing if any registry cannot be read. Wallet migrations stay a per-repo edit. The script is canonical here; keep the other copies identical. A known bot login falls back to a registered issue assignee. Duplicate checks include currency, so rewards in different configured tokens can coexist for the same issue and contributor, as can a new token reward and a historical ETH reward.

An account with `"payoutMode": "retain-in-fund"` and no `walletAddress` (currently `copilot`) is credited but never paid. Its share goes into `payroll-queue.json.retained` with `retainedInFund: true`, and the money stays in `dbusk-repo-dev` for future contributor payroll. If the issue also has an idea credit, the human originator's 20% is still queued for payment as usual. `payroll-assets.json.blockedPayoutAddresses` lists addresses that must never receive Base payouts, for example the Optimism-only DecentEscrow `0x23A4…350e`. Validation, bounty queueing and the Admin settle button all refuse them.

## Testing Rewards

An assigned tester posts `/test-complete`. The repository owner posts `/test-approved`, optionally followed by `@tester`. With no explicit tester, the latest assigned tester who posted `/test-complete` is selected. Ambiguous assignments fail instead of choosing a wallet silently. Approved test rewards also use `dbusk-repo-dev`.

## Settlement

From the payroll panel, the owner connects the registered wallet and settles configured tokens on Base. The panel checks the shared router, selected token approval, fund balance, contributor allowlist, and work-reference replay status before sending the transaction. If the wallet is not yet approved on the shared router, the panel adds that contributor by GitHub-ID hash; it never revokes other repositories' contributors. The router's `PayrollPaid` event and `completedWorkReferences` mapping are the on-chain source of truth, and already-paid entries are hidden on refresh.

After a confirmed transaction, run the Settle Payroll workflow to mirror the specific entry in `payroll-queue.json` and update account totals. The workflow requires the contributor, issue, role, currency, and transaction hash, and is restricted to the repository owner. Do not use it to mark a payment before the transaction confirms.

**Wallet migration (staged).** The worker's profile link is not payout authority. For a verified contributor transfer the maintainer edits the **existing** registration in `contributor-accounts.json`: set `walletAddress` to the new address and append the old address to `previousWalletAddresses`. Keep the GitHub handle (including case), role, totals and invitation section unchanged. Do not create a second contributor, promote a trial invitation, or reassign a historical address. If the destination already belongs to a different registration, resolve that conflict first.

Leave `payroll-queue.json` rows and historical transactions alone. New repository payroll preparations use the registered wallet; an already signed/broadcast transaction can still pay its original recipient. The router's work reference is unchanged. Settlement records the **actual** event recipient, keeping `queuedContributor` too when different. A completed reference without a matching payment proof needs reconciliation, not another payment. Frozen weekly playback and Top 10 receipts keep their original wallets, amounts and references: clear unpaid receipts as written. Retired ETH records are not payable on Base. The shared router’s contributor approval permits **receiving** funds; it is not an admin/minter role. Migration never revokes shared grants or changes Canopy.

For each pending repository row queued to the old wallet, inspect the owner's original browsers, MetaMask prompts and transaction history. An unused router reference does **not** prove no transaction was signed or broadcast. Wait for any uncertain transaction; reconcile a successful one. Only after confirming no broadcast or a finalized revert, add `{ "from": "<queued wallet>", "to": "<registered wallet>", "workReferenceText": "<exact reference>" }` to that contributor’s `reviewedPayrollRoutes`. For ART the text is `issueRef:contributorGithub:role`; other Base tokens append `:CURRENCY` (default role `contributor`). Until reviewed, **Pay** and batch settlement cannot reroute the entry.

For a **not-yet-published** New York receipt naming a retired payee, the scheduler holds that category’s budget rather than substituting an address, dropping the artist or publishing later weeks from the same funds. The hold survives restart and a week falling outside the report window. Reconcile the original report/artist split. Preparation resumes only if the independent source supplies current recipients for the same per-song (Top 10) or artist (Playback) amounts. If a previous checkpoint write has an unknown outcome, recover it first; do not generate a replacement. A profile identity can veto a retired destination, never authorize one.

Personal airplay history includes the linked wallet's earlier recordings without changing the original credits. For completed migrations the worker checks affected songs against the active DJuke contract on finalized Base. The enabled song must match the report's audio CID and every expected recipient and share, including collaborators. Only then does the verified split supply current estimates and new weekly receipts. Schema 6 freezes even a migrated solo artist's 100% share, so the original mint report still validates after a restart. Published receipts stay unchanged.

**One-time legacy inventory:** manual UTC weekly receipts can exist only on an admin browser or in exported backups; Base does not list unpaid ones. Migration reports incomplete coverage until the steward checks all original admin browsers/backups, places their original UTC **Export backup** objects in `payroll-assets.json` → `legacyRadioInventory.receipts`, and sets `sealed: true`. Use an empty list only after confirming there are no such receipts. Review conflicting receipts rather than replacing them. Ship the same sealed configuration to Pages and worker, and retire any pre-seal admin tab. Sealing prevents new manual UTC preparations; paying an original receipt still works. Automatic New York weekly receipts remain in their existing worker journal. Sealed empty on 2026-12-04: every `dbusk-playback`/`dbusk-top10` payout on Base since the manual flow shipped (2026-10-06) belongs to automatic receipt `NY-2026-11-23`, and none to a UTC week.

The settlement workflow supports these required filters:

- Contributor GitHub username
- Issue reference such as `TheJollyLaMa/DecentBusking#14`
- Role (`contributor`, `implementer`, `idea-originator`, `bug-catcher`, or `tester`)
- Currency (a configured Base asset in `payroll-assets.json`)
- Confirmed transaction hash

Settlements update per-currency `<symbol>Pending` and `<symbol>Earned` account fields using that asset's configured ledger precision. Retired accounting is documented separately in the historical audit notes.

## Historical Records

Historical queue entries and account totals are preserved exactly for audit. Entries without currency remain historical ETH records in offline tooling, but are excluded from the active panel. They are not converted to USDC or paid again. Configured ERC-20 development rewards continue through the Base router.

## Contributor Requests

Use the Contributor Request issue form. It asks only for a GitHub handle, wallet, technical area, and optional work links. Opening the form posts a GitHub mention and Actions summary for the maintainer; there is no interview, biography, SMTP secret, or third-party notification dependency. After approval, being assigned to a bounty and opening a linked PR is enough to earn the issue's configured token credit when the PR merges.

## Local Verification

```bash
node scripts/validatePayrollQueue.js
node --test test/payroll.test.js test/commentArt.test.js test/automation.test.js
```