# Invites & Promotions

The admin panel supports small, capped, owner-reviewed promotional pilots.
Deploying the code does not create, publish, announce, fund, approve, or pay
any offer. An actual funded pilot requires separate steward authorization.

## Canopy supporter referral: prospective split offer

**Deployment gate:** require `/api/promotions` to return
`features.supporterReferralSplit === "canopy-supporter-referral-v2"` before using the
new flow. `features.supporterReferral` still means **v1 only**. Deploy the matching worker
before enabling the Canopy UI; an older worker cannot restore a checkpoint containing v2.
No migration, automatic campaign, deposit, mint, or payment is part of this change.

Sign in the existing `application: "decentcanopy"` domain. Save a new draft, then publish
it with the existing signed `status` command. Vendor
[`js/canopy-referral-split.mjs`](../js/canopy-referral-split.mjs) unchanged: it exports
`CANOPY_REFERRAL_SPLIT` (the version string), `supporterReferralSplitConfig(c)` (normalized
wire fields), `CANOPY_REFERRAL_GIFT`, `canopyEnsGiftConfig(value)` (optional ENS gift) and
`supporterReferralSplitTerms(c)` (exact terms).
Keep the existing title, criteria, terms and explicitly zoned dates. The split fields are:

| Field | Meaning |
|---|---|
| `template`, `fund`, `qualificationVersion`, `asset` | `supporter-referral`, `dcanopy-referral`, `canopy-supporter-referral-v2`, `eth` |
| `maxAwards` | Integer 1–10,000. A submitted conversion occupies a slot pending review. |
| `rewardUnits`, `budgetUnits` | **Referrer only**: positive fixed wei as decimal strings; budget = rate × slots. |
| `creatorRewardUnits`, `creatorBudgetUnits` | **Invited creator only**: separate positive fixed wei; budget = creator rate × slots. |
| `extraRewards`, `supporterRewards` | `[]` and exactly `[{chainId:8453,contract:"0xe63ec9f8228720baac2fd528c0a6d06b3dc5439b",tokenId:"79",quantity:1}]`. The invited creator earns the edition. |
| `referrerGift` | Optional `true`: each referrer also earns one #79 **once per offer**, however many referrals they bring. Inventory is reserved at 2 × `maxAwards`. The terms text states it. |
| `curatedReferrers` | Optional list of up to 50 distinct lowercase wallets. Empty: use registered referrers. Populated: only these candidates may refer; they can share the published invite **before** joining, but must accept the terms before either party submits the claim. |
| `canopyReferrers` | Optional `true` (requires `features.canopyReferrers === "canopy-referrers-v1"`): anyone with one signed, published Canopy creator profile may refer, in addition to any curated referrers, and nobody accepts an offer to refer. The newcomer's signed join verifies the referrer against the public creator index (the pinner rule) and records them as a member with `enrollment:"canopy-referrer"` and `canopyCreator:{sourceRevision,profileCid}` (curated referrers need no proof). A referrer who is already a member through a self-join or as a referee is verified the same way: membership alone is not a profile. The terms text states it. |
| `ensNameGift` | Optional `{capAsset:"eth",capUnits:"<wei>",minLength:5}` (cap ≤ 1 ETH per name, `minLength` 5–63). Each #79 recipient may choose or decline one year of its own `.eth` name; requires `features.canopyEnsGift`. See [DecentCanopy campaigns](#decentcanopy-campaigns) under ENS name gifts. |

**Eligibility and evidence.** The invitee signs an attributed `join` before Canopy onboarding.
Attribution must match any recorded inviter at join and cannot be reassigned later. Prior Busking
membership or payment is not a disqualification. Do not reuse a Canopy referral, wallet's
attributed registration in another supporter-referral offer, or a previously claimed referral
mint. A steward still reviews the identities; distinct wallets are not proof of distinct people.
Either joined party can submit `claim` with `campaignId`, `subjectWallet` and `mintTxHash`.
Approval still needs `confirmParticipantReview: true`. There is no listing or purchase requirement.

At join the worker requires absence from the public Canopy creator index/publication records,
and records the reviewed Base sidecar's **zero lifetime approved projects** and the collection's
next sequential ID at a confirmed block. This count is *not* a count of mints. At claim,
approval and each payment/transfer preparation it verifies the canonical join block and counters,
the signed public profile and project, the original publication→mint order, the creator's
two-confirmation Base registration/mint receipt, current project approval, and sidecar ownership
of **every intervening token ID** up to the claimed series. It uses the existing worker provider
(bounded Multicall3 reads); no extra public RPC fallback. The first nonempty project publication
must have exactly one project; verified later revisions must retain that first key. The worker
will not guess through an old approval, missing history, a changed first project, or a missing
read. It checks at most 16 signed profile revisions / recent creator-index changes and 512
intervening token IDs. Newer publication schemas unsupported by the signed-record verifier fail
closed. If proof is unavailable, do not promise an award or retry by substituting another mint.

**Reservations and settlement.** Publication, expansion and v2 approval check both ETH
budgets together against the fund's other earmarks, subtracting only separately proven
payments. For **all Canopy campaigns with NFT gifts**, deploy the worker advertising
`features.canopyGiftEscrow === "before-publish-v1"` before enabling client deposits.
Save a draft first. Publication, resume and referral expansion require each ERC-1155 in
that campaign's Base RewardNftEscrow lot, deposited by the admin through the proposed
claim deadline. Reserve the award cap (twice the cap for a split with referrer gifts)
less confirmed deliveries of that token. A surplus never covers a different campaign.
Only uncovered older commitments, including earned, undelivered archived gifts, count
against free wallet inventory. Cash remains earmarked, not escrowed. A rejected final
signature leaves confirmed deposits locked; retry the same ID, or reclaim after expiry.

| Obligation | Existing journal and exact work reference |
|---|---|
| Referrer ETH | `claim.wallet`, `claim.amountUnits`; `prepare-payment` / `reconcile` on `claimId`. Reference `decentcanopy:promotions:v1:8453:<campaignId>:<referrer>:<subjectWallet>`. |
| Creator ETH | `campaign.bonusAwards[] = {kind:"campaign-bonus", id:"eth-"+claim.id, claimId, asset:"eth", wallet:claim.subjectWallet, amountUnits:campaign.creatorRewardUnits, status:"approved"}`. `prepare-gift` / `reconcile-gift` with `campaignId`, `giftId` and `wallet`. Reference `decentcanopy:promotions:v1:8453:<campaignId>:<subjectWallet>:eth-<claimId>`. |
| Creator #79 | `supporterToken.eligibleWallets` contains the subject, not the referrer. `prepare-supporter` / `reconcile-supporter` with `campaignId`, `wallet` and `tokenKey:"0xe63ec9f8228720baac2fd528c0a6d06b3dc5439b:79"`. |

Reconcile each prepared obligation independently by `txHash`; the primary claim being `paid`
does **not** mean the creator was paid or the edition delivered. Existing primary totals
remain referrer-only; `creatorCommittedUnits` and `creatorPaidUnits` report the creator side.
All three journals survive restart, lock unresolved attempts, verify exact confirmed receipts
and support the existing audited no-broadcast release. A revert can release only its own
prepared attempt, once. Reconciliation does not depend on the creator index still being online.
Archive requires every non-rejected claim, both payments and every owed edition to be settled.

**Optional management:** independently require `features.canopyReferralExpansion ===
"canopy-referral-expansion-v1"`. On a **published or paused** v1 or v2 referral, sign
`{action:"expand-canopy-referral", revision, campaignId, addSlots, endsAt?, claimDeadline?, canopyReferrers?}`.
`addSlots` is a nonnegative integer delta; dates may only extend, and a no-op is rejected.
Budgets (including any v1 extra assets) grow at the existing rates. Status, enrollment,
version, recipients, rates, gifts, curation, and earned or pending awards do not change.
`referralExpansions[]` retains the prior terms text, before/after capacity and deadlines, reviewer
and time. Use a successor for changed terms, not this action. A v1 expansion never adds creator ETH.
`canopyReferrers:true` (v2 only, one-way) opens the offer to everyone on the Canopy as above:
it regenerates the terms, records the flag in `before`/`after`, and enrols each earlier
referee's unsigned curated referrer as a `canopy-referrer` member so they can claim.

Reuse: adapted Busking `7aa7780` (`createPromotions`, its bonus/Supporter journals,
`promotionWorkReference`, and `first-project.js` signed-index and canonical receipt verifiers).
DecentMarket `a617442`, `CreatorSupporterMinter_v0.1.sol` and
`deployments/creator-supporter-base.json` define the immutable creator mapping and reviewed
deployment. The musician four-leg settlement and its amendment format do **not** represent
these recipients. Network-free worker/receipt regressions are in `test/promotions.test.js`
and `test/canopy-campaigns.test.js`.

### Wallet migration

Busking membership, inviter, vote and award records keep their historical wallet and work reference. After a verified profile link, sign with the **current** wallet. Independent records on a proposed destination require steward review; they are not merged. The worker's synchronous `profileIdentity(wallet)` option supplies `{originWallet,currentWallet,wallets}` for participation only. It does not grant admin permissions or select a payee.

Only `resolveBuskingPayee(wallet)` can change a *new* Busking Base payout or Supporter transfer. A prepared item keeps its recipient, including after release/retry. ENS registrations and Canopy obligations retain their original owners. `await promotions.migrationEvidence(oldWallet,newWallet)` reads the checkpoint without writing; check for errors and `blocksLink` before linking, and for unresolved items before completing a migration.

Admin DCal's campaign selector combines the presets and saved reusable campaigns;
**Custom** is last. Browsing uses public GET without signing. Custom campaigns
reuse the promotion draft/checkpoint and protected save commands. Reusing a saved
campaign copies offer terms into a new draft, not its claims or settlement state.
**Pin Reward Campaign** uses verified daily pinning evidence, its own ETH or USDC
bonus budget and optional NFT gifts. See [Admin DCal](ADMIN-DCAL.md).

## Pinning bonus campaigns

1. In **left ankh → Admin DCal**, select **Pin Reward Campaign** and drag its
   text onto a calendar slot. The drop opens the same blob popout as the
   Referral Campaign, not the verbose custom form, and nothing is saved until
   you press a button. Clicking a pinner **draft** bar reopens that same draft
   in the popout; published pinner campaigns open their management view.
   Rows: ✏️ Title · 🟢 Start · 🏁 End · ⏳ Claims close (default end + 7 days,
   directly under the dates) · 📌 Pinning requirements · 🎁 The gift · 🏦 Fund.
2. **📌 Pinning requirements** is separate from the gift. Required days
   default to 90% of the timebox's full America/New_York days, rounded up
   (`pinnerDefaultQualifyingDays`; e.g. 6 of 6, 27 of 30). The value is
   editable (1 to the number of full days), and **↺ 90%** restores the
   suggestion. Moving the dates refills the suggestion unless you have edited
   the days. A day counts when the node has at least 20 independent spot
   checks and at least 90% of them pass. The hint shows the **join-by** time:
   the latest approval that still leaves enough full days. It warns when that
   is under 24 hours after the start; leave slack for new pinners, or require
   fewer days than the timebox holds. The award cap (first finishers win) is
   also set here.
3. **🎁 The gift** pays fixed bonuses in **ETH and/or USDC and/or Ommm**
   (toggle chips, each with its own per-finisher amount; defaults 0.002 ETH,
   $5, 1,000 Ommm), five winners; each asset's budget = bonus × winners. One
   of ETH/USDC is the primary bonus; Ommm (Base `0xD324…b778`) can only be
   added alongside it, and stays blocked until the ArtFi Settlements Router
   approves Ommm (`setAssetApproved`) and the fund holds it. Extras are stored
   as `extraRewards` and paid through a separate `bonusAwards` ledger. ETH shows the live USD estimate, e.g.
   `0.002 ETH ($6.70)`; the ETH amount is the promise. **🎖 Supporter gift**
   lists the Supporter DNFTs the connected admin wallet holds on the Base
   Supporter contract (read on-chain via `nextTokenId`, `balanceOfBatch` and
   one Multicall3 read of caps/metadata), with balances, and warns when the
   wallet holds fewer copies than the award cap, as a contained chip picker
   inside the popout. **Other ERC-1155 token**
   keeps manual contract/token-ID entry. One token per winner is owed
   separately from the bonus. Tokens are not escrowed or minted: they stay in
   the admin wallet until approved delivery through Payroll, and activation
   checks inventory against outstanding pinning promises.
4. Every pin reward campaign draws from the standing **`dbusk-pinner-campaigns`**
   allocation, whose ETH and USDC balances are accounted separately. One
   progressive button walks the setup and changes text as you go:
   **⚸ Create dbusk-pinner-campaigns** (opens Fund Allocations and runs the
   metadata signature and Create Fund transaction; the popout updates when it
   lands) → **▶ Fund <shortfall> & Activate** (saves edits, deposits exactly the
   shortfall per selected asset after other pinner campaigns' reservations,
   sequentially: `fundNative` for ETH, approve + deposit for USDC/Ommm, then
   signs activation) → **▶ Sign & Activate**
   when the fund already covers it. **💾 Save draft / Save changes** saves
   without activating, and later saves update the same draft rather than
   creating another. **🗑 Discard draft** archives a draft so it leaves the
   calendar. The fund is earmarked and admin-recoverable, not escrow.
   Activation requires a signed review plus enough of each selected asset for
   every outstanding campaign budget (primary and extras) in that fund. No quote is needed: published
   terms and amounts are immutable, with no payout-time repricing.
5. The published offer appears on **right ankh → DCal**, whose
   **🛰 Open the IPFS pinning map** button opens the IPFS Pinning panel on the
   swarm map (the same as `?pinning=network`; `?pinning=mine` and
   `?pinning=cost` open My Node and the cost page). Radio announcements link
   there too, not to the `?promotion=` claim page. There is no sign-up: every
   owner-approved node is enrolled automatically from the later of the
   campaign start and its approval. No song votes or manually supplied uptime
   claims count toward pinning bonuses.
6. Each full **America/New_York** day inside the offer and after enrollment
   needs at least **20 independent checks with at least 90% passed**.
   Days need not be consecutive. Partial opening/joining/closing days are
   excluded, so the DCal event shows the join-by time and warns a node that
   joined too late to finish. DST days use actual local midnight boundaries,
   not fixed 24-hour intervals. Missing historical daily records are not
   invented.
7. First finishers fill the bonus slots, ordered by completion midnight,
   then campaign registration time, then wallet address. A hashed,
   campaign-scoped Discord identity permits only one winner per identity.
   Completing verified days is retained even if a node is later suspended;
   disputes still require owner review. Rejecting a claim makes that slot
   available to the next finisher.
8. Profile **✨ For you** banner cards (swipe ‹ › between campaigns) show verified days/check ratios,
   qualification/claim status, pending/approved/paid ETH, optional NFT delivery,
   and payment proof. Registration does not promise payment. Claim submission
   and approval recheck server-side evidence and ordering; unavailable
   verification is shown explicitly, not as zero progress or success.
9. Approved bonuses (primary and each extra asset) use the existing protected promotion Payroll flow:
   recipient approval, fixed fund/reference, pre-broadcast journal, two
   canonical Base confirmations and exact payment reconciliation. Optional
   NFTs enter the existing dev Payroll delivery queue. Pending/delivered NFTs
   prevent reversing their approved award; owed gifts must settle before archive.

**Weekly pinning rewards remain separate:** normal USDC awards from
`dbusk-pinners` continue under their existing weekly checks and weighting.
Campaign bonuses use `dbusk-pinner-campaigns`, never the weekly pot. Musician
referral campaigns use `dbusk-referrals`; `dbusk-promotionals` (or a
`dbusk-promotionals-*` fund) is for other one-off offers. Separate
campaigns may reward the same pinner for their own qualifying timeboxes.
Reusing a saved campaign copies its terms into a new draft, not participants,
claims, receipts or earned NFT state.

Deploy the matching worker before the UI. `/api/promotions` advertises
`features.pinnerCampaign: "pinner-eth-v2"` (fixed bonus, dedicated fund) and
`features.pinnerCampaignAssets: ["eth","usdc"]` (USDC pinner bonuses) and
`features.pinnerExtraRewards: ["eth","usdc","ommm"]` (multi-asset gifts);
the editor refuses a pinning save against an older worker. Existing legacy pinner drafts restore as draft-only:
edit/save them to explicitly choose the new timebox and terms. Daily summaries
are durably stored in the existing pinner checkpoint before weekly hot-check
pruning, so progress survives payroll rollover/restarts. An older worker cannot
restore published new-version pinner campaigns: rollback requires a compatible
worker, not deleting or silently resetting earned records.

Reuse decision: adapt DecentBusking `04b5a8a`, specifically
`createPinnerNetwork`/`pinnerWeekStats`, `createPromotions`/`promotionWorkReference`,
`mountAdminPromotions`, `publicCalendarData`, `renderPromotionProfileSummary`
and `supporterRewardQueue`. Canopy's curated pinning/schedule leads and existing
pinner/promotions worktrees were inspected; no external code was copied and no
shared subsystem was extracted. Ordinary weekly rewards and referral settlement
contracts remain unchanged. Focused tests exercise actual independent-probe
results through daily archival, week close, public DCal, profile qualification,
claim approval and restart, plus ordering, funding and optional-gift safeguards.

## Storage and deployment

All promotion data is public, using DecentBusking's existing Pinata account and
checkpoint schema. **No promotions encryption key or private backup location is
needed.** Do not reuse or remove encryption keys belonging to unrelated features.

Promotions requires the existing server-side `PINATA_JWT` and
`PROMOTIONS_STORAGE_PATH`, an explicitly initialized SQLite journal on the
approved persistent single-host volume. SQLite is retained for atomic budget
reservations and cross-process write fencing, not secrecy. Pinata alone cannot
compare-and-swap concurrent reservations. Keep the journal outside the web root;
public API/snapshots expose records, not live database/WAL files or credentials.

Use one worker; additional local processes must use the *same* journal on the
same host and filesystem. Never run independent journals or multiple hosts for
the same campaigns. SQLite WAL is not a replicated database. Node must support
`node:sqlite`; some supported Node 22 releases require
`NODE_OPTIONS=--experimental-sqlite`.

Coordinate rollout: keep promotions disabled until storage is provisioned,
deploy the worker and confirm its `/api/promotions` response first, then deploy
the matching frontend. Do not mix worker versions or independent journals for
the same offers.

Set the journal path on the approved volume and initialize a new file only once:

```sh
node discord-bot/promotions-store.js init "$PROMOTIONS_STORAGE_PATH"
```

Initialization refuses to overwrite an existing file. Every successful mutation
pins a plaintext `schemaVersion: 1` snapshot containing the revision, campaigns,
claims, members and votes as `decentbusking-promotions-state.json`, tagged
`app=decentbusking`, `kind=promotions-state`, `schema=1`. It uses
`createPinataStateStore`, existing checkpoint groups/retention, and the existing
optional local mirror. A transaction first saves a pending publication, fencing
all other writes. After Pinata acknowledges the public CID, a conditional update
commits the local state and receipt. No new
Pinata credentials, data-encryption keys or private backup service is required.

Startup verifies the latest Pinata snapshot against the local revision. An
acknowledged remote snapshot ahead of the local state is restored before accepting
requests. A pending publication is either reconciled to that exact snapshot or
republished unchanged before writes resume. Missing, older, inconsistent, ambiguous or unreadable
remote state stops startup rather than silently falling back to an older
financial snapshot. An uncertain upload locks the service until restart and
reconciliation; no payment prompt or Discord send follows a failed checkpoint.

For disaster recovery, stop every writer, preserve the old journal and WAL,
and verify the latest public snapshot and its CID. Initialize a *new* journal
path and start the worker; it restores that snapshot before enabling operations.
Inspect all pending payment and Discord records, wallet history and Base
receipts before resuming. Never seed an empty journal to bypass missing pins.
Existing encrypted prototype databases are not silently migrated or published:
preserve them and arrange an explicit verified export if any exist.

## Funding and offers

In **Left ankh → Admin DCal → Fund Allocations**, create and deposit native Base USDC into
**Promotionals (`dbusk-promotionals`)** with the existing owner-confirmed
controls. Creation, token approval if needed, and deposit are separate wallet
actions. The admin may instead choose a dedicated slug beginning
`dbusk-promotionals-` and create/fund it using the custom fund selector. Each
source is accounted independently. Pin reward campaigns use the dedicated ETH/USDC
allocation `dbusk-pinner-campaigns` (see above), not `dbusk-promotionals`.
Playback, Top 10, weekly pinner (`dbusk-pinners`), live-performer,
and repo-development funds cannot be selected as promotional reward sources.

Musician referral campaigns always use **Referrals (`dbusk-referrals`)**. Create
that fund once using the calendar's **Fund Allocations → Prepare referral fund**
flow. Save its metadata, create the empty allocation, then deposit ETH or USDC.
The campaign editor separately checks available budget and commitments.

### Running a referral campaign from the calendar

Choose the referral preset from the campaign control's text dropdown, then drag that same selected title onto a day in **Left ankh → Admin DCal**
(or tap it on a phone to use the selected day). A compact editor opens with the
title, dates, conversion count, song-vote requirement, invited referrers and
four per-conversion rewards. New campaigns use `mixed-asset-v2`; existing
campaigns retain their published terms and settlement version.

Choose **ETH or USDC separately** for the referrer and musician. Top10 and
Playback are **USDC only**. For example, at a $4,000 ETH estimate, eight
conversions with 0.0025 ETH for the referrer, 0.00125 ETH for the musician,
$5 USDC for Top10 and $5 USDC for Playback need **0.03 ETH + 80 USDC**.
The ETH amounts are fixed promises; changing dollar estimates are not promises.
Counts are slots, never money, and ETH and USDC are never added together.
Choose 1–100 conversions and 1–100 distinct song votes per musician.
The referrer amount must be positive; other legs may be zero.

**Gift Supporters when the campaign succeeds** is the only NFT gift rule
for new referrals. Turn it off for no NFTs, or select multiple owned Supporter
types in the checkbox dropdown (#75 is selected by default). Each invited
referrer with at least one approved conversion earns one of each selected token
**only after all slots are completed and approved**, not merely after a join,
an upload, or payment of one claim. Completion does not wait for cash settlement.
There are no participation, top-referrer or ENS gift options in this editor.

**Activate campaign** checks the wallet's ETH (including a gas buffer), USDC,
Supporter quantities, and the router before requesting any signatures. It saves
a new or changed draft, deposits any separate ETH/USDC shortfalls
into `dbusk-referrals`, transfers the selected NFTs to the existing campaign
escrow, then signs publication. Wallet confirmations are required. Before
funding, ownership is checked for enough copies of each type to cover the
maximum possible winners: the smaller of invited referrers and conversion slots.
Publication requires the correct depositor, accepted token type, claim deadline
and escrowed quantity. Unused NFTs can be reclaimed after claims close.
The monetary allocation is earmarked in the router; it is not the NFT escrow.

If funding or an NFT transfer fails, the saved draft remains. If MetaMask still
shows a pending deposit, wait for its result before retrying. Reopen the same
draft: retry reads confirmed balances and escrow holdings and sends only the
shortfall. An unchanged, fully funded draft only asks for the activation
signature. These are separate transactions; a declined prompt does not roll back
an earlier deposit. Do not start a second campaign.

Roll out the worker before activating campaigns. `/api/promotions` must advertise
`mixed-asset-v2` in `features.referralSettlementVersions` and
`reward-nft-escrow-v1` in `features.nftEscrow` when gifts are enabled.
The editor blocks before writes or transfers if the capabilities are missing.
Deploying this code does not create, fund or activate a real campaign.

On the week view each published campaign is one continuous bar across the
days it runs, stacked above the time grid like iCal all-day events.

### Legacy single-currency campaigns, fixed fund matches and Supporter baskets

The following options describe existing single-currency offers only. New referral
campaigns use the simplified mixed-asset editor above; do not reinterpret an
existing offer's promises.

**💱 Currency** switches a campaign between 💵 USDC and Ξ ETH. Switching
converts the current amounts at the Coinbase ETH-USD spot price (the same
quote as the tip modal), rounded to 0.000001 ETH or one cent. ETH amounts show
an approximate USD value in brackets, which is an estimate only. ETH campaigns
hold native ETH in `dbusk-referrals` (the router's `fundNative` and
`fundBalances(fund, 0x0)`). Wallet rewards and fund-share releases originate
there; Top10/Playback ultimately receive USDC through the Payroll flow below. USDC and ETH
balances are separate: a campaign is only checked against, and funded from,
its own currency. No Settlements Router change is needed.

New calendar campaigns use settlement policy `eth-usdc-match-v1`. **Budget**
shows the fixed USDC match per successful newcomer before signing, using an
admin-approved ETH/USD quote captured before publication. Refresh and review
quotes older than five minutes. Calculate with integer wei and quote micros;
round each fund share to the nearest USDC cent, halves upward. A nonzero ETH
fund share must match at least one cent. This is a publication agreement, not
an on-chain oracle or automatic swap. The admin supplies USDC and separate gas.

After the campaign ends, closes or fills, **Payroll → Referral fund matches
owed** lists one Top10/Playback obligation per approved qualifying newcomer.
Unfilled slots create no entries. **Release & match** first pays the exact
source share to the configured admin wallet with a unique router work
reference; it then asks separately to deposit the fixed USDC match. An ERC-20
approval may be needed too. Both canonical, twice-confirmed receipts are
required. The source payout immediately reduces ETH commitments, but the
target leg remains owed until its USDC deposit is proven. A deposit alone
cannot settle a new-policy leg. See [Payroll recovery](PAYROLL.md#referral-fund-matches).

**🎁 Gifts** may include a Base Supporter DNFT, a one-year `.eth` name, or both
for one optional criterion per trigger:

| Gift | Who wins |
| --- | --- |
| 🎟 Participation | Every curated referrer with at least one conversion |
| 🏁 Completion | Every converting referrer, only if the campaign fills |
| 🥇 Top referrer | Most conversions; ties break on registered referrals; remaining tied winners each receive the basket |

The basket defaults to DecentBusking Supporter #75 on Base. Add other
admin-owned Base ERC-1155 Supporter contracts/IDs (up to eight distinct tokens).
Each eligible wallet receives one of each selected DNFT per campaign, even if
multiple criteria overlap. Gifts reserve **zero ETH/USDC**. Publication checks
ERC-1155 support and at least one admin-held copy of every selected token;
inventory is not escrowed or guaranteed and may need replenishing for winners.

#### One-year ENS name gifts

A musician-referral campaign may add at most one **🪪 One-year `.eth` name**
gift criterion (and may pair it with a Supporter DNFT on the same criterion).
The default minimum name length is five characters; admins set the per-name
maximum in ETH (up to 1 ETH) before publication. ENS registration is on **Ethereum mainnet**,
separate from the Base campaign fund, and the admin must have enough mainnet
ETH for registration and gas. No amount is reserved or transferred from
`dbusk-referrals`; do not advertise the gift until the cap and mainnet funding
are approved. The editor and published terms show the worst-case aggregate
registration cap (`per-name cap × maximum conversions`), plus the separate gas
requirement. Premium names are excluded.

After winners are frozen, the recipient selects one ENSIP-15-normalized name in
Profile → **For you**. Awarded ENS cards stay there until the name is delivered
(and anything else owed is settled), celebrate for a week, then move to
Profile → **🏅 Campaign history**, which keeps the renewal instructions.
The admin reviews the chosen wallet/name; approval
rechecks availability, the one-year registrar price and the published cap.
**🪪 Register name** uses the ENSv2 `ETHRegistrar` on mainnet (ENSv2 retired
the ENSv1 controller, so old ENSv1 commits can no longer register). ENSv2
prices names in USDC. One press runs up to four wallet prompts, each labelled
"Transaction k of N": the commit; an ETH → USDC swap on Uniswap (exact USDC
out, at most 1% above the Uniswap quote and never above the approved ETH cap,
unused ETH refunded) when the admin wallet holds too little USDC; an approval for exactly the price; and,
after ENS's 60-second anti-front-running delay, the registration. The app
records the commitment without claiming the name is reserved; availability can
still change before registration. It records the registration receipt only
after two confirmations and verifies the `NameRegistered` event, the ENSv2
registry owner and the one-year expiry. ENSv2 registers without a resolver or
address record. The ENS commit secret stays in the admin browser's local
storage and is never written to the public IPFS campaign ledger. A plan made
for the retired ENSv1 controller, never broadcast, or past ENS's 24-hour
commitment limit is replaced automatically by the next press; a plan that is
still active in another browser must finish there. If registration cannot be
reconciled, stop and inspect wallet history before retrying.

The name is registered directly to the recipient wallet, not to the admin or a
community wrapper. After delivery, the recipient opens it at
[app.ens.domains](https://app.ens.domains), points it to their wallet and sets
it as their primary name (small mainnet transactions they pay for), and must
renew it yearly. The profile card explains the expiry date, renewal path and
28-day ENSv2 grace period. DecentBusking cannot recover a lost wallet or an
expired name. This is the explicitly approved Ethereum-mainnet exception for
`.eth` gifts; campaign payouts remain on Base. Registrar addresses are taken
from the [official ENS deployment list](https://docs.ens.domains/learn/deployments);
published campaign terms written before ENSv2 still mention the address record.

Once the campaign fills or its claims close, and every claim has been reviewed,
the admin presses **🎁 Award** on the campaign bar. That signed `award-gifts`
command freezes the winners and adds 🎖 winners to the Supporter queue (see
**🎖 Supporter tokens owed** below). New-policy full-campaign Supporter eligibility
requires successful wallet rewards, not delayed fund-match deposits.

##### DecentCanopy campaigns

DecentCanopy campaigns (signed with application `decentcanopy`) reuse the same
mainnet registration, but record their gifts in the public campaign field
`ensGiftAwards` instead of `giftAwards`. Each wallet has at most one ENS gift per
campaign, always with gift ID `ens-name`. `features.canopyEnsGift`
(`canopy-ens-gift-v1`) appears only when the mainnet ENS verifiers are configured.

- **Optional split-referral basket gift.** A `canopy-supporter-referral-v2`
  draft may set `ensNameGift: { capAsset: 'eth', capUnits: '<wei>', minLength }`.
  The cap is per name, at most 1 ETH; `minLength` is 5–63 characters and
  defaults to 5. Like the other split terms, it is locked at publication. Saving
  or publishing it requires the ENS verifiers. The published terms state the
  worst case (`cap × #79 copies`). Each wallet that earns the offer's #79 (the
  new creator, plus the referrer when `referrerGift` is set) may sign
  `choose-ens-name { campaignId, giftId: 'ens-name', label }`. Or it may sign
  `decline-ens-name { campaignId, giftId: 'ens-name' }`. Either command creates
  its award with `source: 'basket'`.
- **Admin grant.** On a published, paused or closed Canopy referral
  campaign (`supporter-referral`), the admin may sign
  `grant-ens-name { campaignId, wallet, capUnits, label? }` for one participant.
  A participant is a member, or a referrer or referred wallet on one of the
  campaign's claims. The grant has a minimum of 5 characters, and `capUnits` is
  in wei, up to 1 ETH. Without a label the gift is `owed` and the recipient
  chooses the name. With a label, the worker checks the current mainnet quote
  as `approve-ens-name` does: the name must be available, not premium, and
  within the cap. The gift is then stored as `approved`
  (`source: 'grant'`, `grantedBy`).
- **Statuses.**
  - `owed` → `chosen` → `approved` → `prepared` → `committed` → `delivered`.
  - `declined` is the recipient's final choice. It is only possible from
    `owed` or `chosen`.
  - Every later step uses the same commands as musician-referral gifts:
    `approve-ens-name`, `reject-ens-name`, `prepare-ens-commit`,
    `record-ens-commit`, `reset-ens-commit` and `record-ens-registration`.
    They pass `wallet` and `giftId: 'ens-name'`.
- **Restrictions.**
  - A basket gift can only be chosen or approved while its wallet still
    earns #79.
  - An approved or registered basket gift blocks reversing that #79 award.
  - An archived campaign accepts no new choices or approvals, though
    recipients can still decline.
  - A campaign cannot be archived while any ENS gift is `approved`,
    `prepared` or `committed`.

##### DecentCanopy gifts outside a campaign

`features.canopyDirectEnsGift` (`canopy-direct-ens-gift-v1`) appears with the
same mainnet verifiers. The admin may gift a `.eth` name to any wallet, with no
campaign, by signing `grant-ens-name { wallet, capUnits, label?, note? }` with
application `decentcanopy` and no `campaignId`.

- The gift is stored in the public top-level `ensGifts` list as
  `{ id: 'ens-<16 hex>', wallet, application: 'decentcanopy', source: 'direct', createdAt, grantedBy, note?, ensName }`.
  The optional `note` is at most 280 characters and shows to the recipient.
- A wallet may hold only one open (not `delivered` or `declined`) direct gift.
  A delivered gift does not block another.
- Every later command is the same as for campaign gifts, without `campaignId`
  and with `giftId` set to the gift's own `id`. Only the gift's wallet may
  sign `choose-ens-name` or `decline-ens-name`.
- `cancel-ens-gift { giftId, wallet }` (admin) removes a direct gift while it is
  `owed`, `chosen` or `approved`, before any mainnet commit.
- Registration names the recipient as owner, so they hold the name and all its
  permissions; nothing is transferred afterwards.

### Live payout rehearsal before announcing

Run one small, separate, one-conversion campaign with two wallets you control.
This uses real Base transactions and gas; it is not a dry run. Do not recruit
community participants until every step below has a matching ledger status and
canonical receipt.

1. Confirm the deployed worker and UI advertise the same
   `eth-usdc-match-v1` settlement version. On Base, confirm `dbusk-referrals`
   and each selected Top10/Playback target fund exist, are active, and have
   enough uncommitted balance. Put the small fixed campaign budget in
   `dbusk-referrals`; keep enough ETH for gas and the separate USDC match
   deposits in the admin wallet. The Top10/Playback USDC is deposited from the
   admin wallet, not converted automatically from referral-fund ETH.
2. Confirm the exact Supporter basket and delivery authority/inventory shown in
   the terms. Referral publication requires the configured Base ERC-1155
   inventory; do not run the test if you cannot deliver what its terms promise.
3. In Admin DCal, create a musician-referral campaign with one conversion,
   one required vote, your first wallet as curated referrer, and a short but
   usable claim window. Use the smallest leg amounts the editor accepts. For
   each nonzero ETH fund-match leg, verify the displayed fixed quote produces
   at least $0.01 USDC; fund the target with that exact match. Review the
   immutable terms and total capacity, then sign **Run Campaign**.
4. Open the campaign link with your second wallet, accept the displayed terms,
   join through the first wallet's referral attribution, and upload an original
   rights-cleared test track. Confirm it is minted to the second wallet. Cast
   the required number of distinct campaign votes from that wallet while the
   offer is open, then submit the conversion claim from the referrer wallet.
5. In the admin review panel, verify the claim's subject wallet, minted-track
   evidence, distinct vote list, recipients, assets and amounts. Approve only
   if each matches. Pay each approved wallet leg through the promotion Payroll
   controls; wait for confirmation and reconcile each transaction. Check the
   exact `PayrollPaid` event and recipient transfer on BaseScan.
6. Once the one-conversion campaign is filled, open **Payroll → Referral fund
   matches owed**. For every Top10/Playback leg, use **Release & match**:
   confirm the exact ETH source payout to the configured admin wallet, then
   deposit the exact fixed USDC amount into the named target fund. Reconcile
   both receipts and verify the `FundFunded` event and token transfer on
   BaseScan. A source payout alone is not a completed match.
7. If the Supporter basket becomes eligible, deliver it through the Supporter
   payroll queue and verify the exact ERC-1155 contract, token ID, quantity and
   recipient receipt. Confirm the conversion and every leg show **paid**, the
   referral-fund and target-fund balances changed by the expected amounts, and
   no payment remains pending. Save the campaign link, terms and transaction
   hashes as the rehearsal record.

If a wallet prompt or transaction has an uncertain outcome, stop: do not click
Pay again or release a pending preparation. Reconcile the recorded hash first.
Only release a preparation after checking wallet history and confirming no
transaction was broadcast; record the reason. For a reverted or noncanonical
receipt, follow [Payroll recovery](PAYROLL.md#referral-fund-matches), verify
balances and work references, and resume only from the displayed owed phase.
Do not announce a payday until this end-to-end rehearsal completes; campaign
qualification still requires owner review, and publication does not guarantee
a participant will qualify.

### Forgotten referral attribution and existing uploads

The founding roster's `referredBy` profile badge is not a campaign registration
or a payable claim. An existing musician can record a missing journal inviter
at `?inviter=1` after connecting their own wallet. This explicit link offers
their founding-roster inviter for confirmation, even when the profile already
shows a "via" badge. Saving requires their wallet signature, not a payment.
Only one journal inviter is accepted per wallet; self-invitations and cycles
are rejected, and an existing inviter can only be changed through an audited
steward correction.

The musician then joins the open campaign through its referral link, accepting
the current terms. Joining reuses an existing minted playlist track owned by
that wallet when one is available; an upload alone without verified mint
evidence is insufficient. New votes must still occur during the open offer,
after enrollment. Historical untracked votes are not invented or backdated.
The campaign referrer must match the journal inviter. Before a claim exists,
the musician can use **Correct my campaign referrer** for missing attribution;
a conflicting journal inviter requires steward review. First-registration and
cross-campaign reserved-subject checks prevent repeated newcomer rewards;
wallets and browser identifiers are not proof of unique humans.

**Legacy campaigns keep their original terms**, cash-gift reserves, separate
owner-funded fund legs, and default #75 delivery identity. Each legacy money award has its own
**🎁 Send** button: one router payout with work reference
`…:<campaign>:<wallet>:gift-<trigger>`, reconciled like a claim payment.
If a wallet transaction is interrupted, **↻** reconciles its hash; **↩** can
release a prepared gift only after the admin checks wallet history, confirms
there was no broadcast, and records why. Winners see their gift glow in
**✨ For you**. Gifts in other ERC-20 tokens are not supported yet; the router
would allow them once the asset is approved.

### Profile "For you" inbox

The user's own profile has a permanent **✨ For you** carousel (‹ › arrows)
for platform notifications: live-performer after-show payments and referral
campaign invites. Campaign cards appear only here, for the wallet invited to
or registered in a published campaign, from its start up to (but not including)
its end. Pausing the campaign hides the card. After the offer closes the card
stays only while something is still owed to that wallet (an open claim or
unpaid leg, approved/pending units, a gift or ENS name, a Supporter token, or a
qualified referral whose claim is about to be filed before the deadline). Once
everything is settled it shows **✅ Paid** for 7 days after the latest payout
timestamp (fallback: the claim deadline), then leaves For you.

Every campaign a wallet joined, earned in or referred for stays in a compact
**🏅 Campaign history** medallion row on the profile (visible to any viewer;
the data is already public). Each medallion opens final stats — role, dates,
songs/votes/referred musicians or pinner days, earned versus paid with BaseScan
receipts, gifts and ENS names (renewal link on your own profile).

Owners also get **Payroll → 🏅 Campaign history** (below Campaign payouts):
an all-campaigns totals strip (paid per asset, people, overall conversion)
and one card per campaign with ENS/avatar chips, a budget → reserved → paid
fund bar and a joined → qualified → claimed → paid funnel with step
conversion percentages. Explanations sit behind ⓘ toggles. Both views are
computed client-side from the public promotions state; no server change. The referral card shows earned versus
possible USDC as a ring, the leg amounts, required votes, open slots, the
Supporter-token goal, and an avatar for each referred musician (ENS avatar or
👽) with a vote-progress ring. **🔗 Copy invite** copies the referral link
without a signature. Cards disappear when their action is complete.

Referral enrollment is automatic (`features.autoEnrollment: "auto-enroll-v1"`).
A musician whose recorded inviter is a curated referrer (or a campaign member),
and who is not yet in any campaign, is enrolled at their first signed radio
vote with their minted playlist track; the curated referrer is enrolled too.
The track's mint recipient must be the musician's own wallet. Upload date does
not matter, but a split/co-owned song minted to another wallet or a token
transferred in later does not count. Votes cast before the inviter is recorded
and the wallet is enrolled are not counted retroactively.
Until then, the referrer's card shows them **📡 on radar** (blue ring).
Qualification is all-or-nothing: the minted track and the campaign's required
signed votes must both be in place. When a conversion qualifies, the worker
files the referrer's claim for admin review.

Campaign rewards and money gifts use Base USDC or ETH. Other ERC-20 gifts are
not yet supported. Supporter tokens are not escrowed: the v2.1 router cannot
hold ERC-1155 tokens, so they are owed and sent as described below.

### 🎖 Supporter tokens owed

An earned Supporter enters the queue when an approved conversion earns a 🎖
participation gift, when the campaign fills for a 🎖 completion gift, when the
top-referrer 🎖 award is finalized, or when all configured conversions are paid.
Each earning wallet is owed one of each selected Supporter DNFT per campaign
(#75 on Base `0xe63E…439B` by default). Owed tokens appear in the
**💸 Payroll** panel, below the repo dev payouts, as **🎖 Supporter tokens
owed**. They come from the public promotions ledger rather than
`payroll-queue.json`, because referrers are wallets, not registered GitHub
contributors. Before a transfer is prepared, eligibility follows the current
approved claims; preparing it records the obligation even if a claim is later
reversed.

**🎖 Send** checks that the admin wallet holds a copy and simulates the
transfer. It then records a signed `prepare-supporter`, and the wallet sends
`safeTransferFrom(admin, recipient, selectedTokenId, 1)` on the selected contract. The token is marked delivered only
after a twice-confirmed, canonical Base receipt has a `TransferSingle` of
exactly one selected token from the admin wallet to that recipient. A hash can settle only
one record. A proven reverted attempt returns the token to owed. **🔎 Check**
reconciles an interrupted send and accepts a replacement transaction hash.
**↩** releases a preparation without a hash only after wallet-history review,
with a recorded reason. Tokens come from the admin wallet's existing inventory;
nothing is minted. During an active campaign, recipients see **🎖 Supporter 🎁**
in **✨ For you**, or **🎖 Supporter ✅** after delivery. When the campaign ends
the card clears; unpaid claims and undelivered tokens remain in their settlement queues.

#### 🔒 Shared NFT escrow (Base `0x7a3C…6b91`)

The settlement router handles only ETH and ERC-20, so campaign Supporter gifts
can be locked in the shared ArtFi `RewardNftEscrow` sidecar
([`0x7a3C23dcAaa4cF3e87a41bEF113aCFb490E86b91`](https://basescan.org/address/0x7a3C23dcAaa4cF3e87a41bEF113aCFb490E86b91#code),
verified on BaseScan and Sourcify; ArtFi PR #66). The sidecar serves every
campaign type. Each lot is keyed by `keccak256("decentbusking:<scope>:<id>")`:
campaigns use `campaign:<campaignId>`, and live bookings reserve
`live:<bookingId>`. The admin wallet is the admin, depositor and releaser, and
only the Supporter v0.2 collection is allowlisted.

- **Pinner campaigns:** the progressive activation button includes
  **Escrow N 🎖**, which deposits any shortfall with the claims deadline
  before activation.
- **Referral and other campaigns:** these get IDs only at Run, so use
  **💸 Payroll → 🔒 Escrow** afterward.
- **Live performances:** fixed-asset (`assets-v1`) bookings already hold their
  gift in the booking's own escrow at funding. Audio-pilot bookings name their
  Supporter success gift in the signed additional offer; their booking card
  shows **🔒 Escrow Supporter #N** in lot `live:<bookingId>`, with a claim
  window ending 14 days after the slot. After the show and steward review,
  **🎁 Release** sends it to the booked wallet under work reference
  `decentbusking:live-gift:<bookingId>:<wallet>:<collection>:<tokenId>`. After
  the window, or if the booking was canceled, **↩ Reclaim** returns it. The
  card reads state directly from the chain.
- **Releasing gifts:** **🎖 Send** uses `release(...)` from the lot when it
  holds enough copies and falls back to the admin wallet otherwise. The worker
  settles an escrow release only from an exact `Released` event (escrow ID,
  token, ID, recipient, quantity and work reference) plus the escrow's
  `TransferSingle`.
- **Reclaiming leftovers:** after the claims deadline, **↩ Reclaim N** returns
  them to the admin.
- **Publication checks:** obligations already covered by escrow do not count
  against the wallet inventory. An unreadable escrow counts as empty.
- **Capability check:** the frontend uses the escrow only when `/api/promotions`
  reports `features.nftEscrow === "reward-nft-escrow-v1"`.
- **Deployment order:** contract, then worker, then frontend.
- **Recovery:** prototype admin recovery remains enabled.

Reuse decision:
- DecentEscrowV1 was rejected because it supports only native and ERC-20
  assets and has a single payee.
- The Ommm settlement adapter's AccessControl, recovery and deployment
  patterns were adapted.
- The result is a new contract because no NFT escrow for multiple winners
  existed.

Open **Admin → Invites & Promotions → Unlock / refresh promotions** and sign the
origin-bound read authorization. Missing storage, RPC, roles, active fund, or
funding produces an explicit error. Draft editing does not require money.
Publishing checks that the chosen fund covers its own and other outstanding
campaign budgets; approvals and payment preparation recheck commitments. These
are service-side earmarks, not on-chain escrow: the owner can recover the fund.
No existing fee split is changed. Deploy the matching worker first and verify
`features.referralSettlement === "eth-usdc-match-v1"` in `/api/promotions`;
the new editor refuses to Run against an older worker. The worker also
rejects an older calendar's Run command, including an
unsaved draft in an already-open tab; preserve its details and reopen in the
updated editor instead of signing the old policy. New checkpoint fields
require the matching worker on restart; do not roll back to one that ignores
them. Worker releases still require the radio-safe predeploy process and
explicit approval; frontend deployment is not campaign publication.

Reuse decision: adapt this receiving app's existing
[router payout and signing controller](../js/promotions-ui.mjs),
[USDC deposit helper](../js/settlement-funds.mjs), and
[Supporter delivery journal](../js/supporter-payroll.mjs), from production commit
`3230c38581462c7f01d8f85a9302cef267939b36`. ArtFi's
`ArtFiSettlementRouter.payout` / `fundToken` (commit `843e770`) supply the two
explicit stages; there is no direct fund transfer or hidden recovery bridge.
Scoped Canopy and existing referral worktree inspection found no compatible
basket/matching implementation to reuse. Legacy cash rewards, Base-only assets,
and the ETH/USDC mismatch are kept explicit. Receiving-app tests exercise the
0.00095/0.0008 ETH trial, exact proofs, unfilled slots, per-token delivery and
checkpoint recovery without real transfers.

The six templates start as drafts: album onboarding, referral rush, sponsor
scout, band-buddy onboarding, first-sponsor match, and village listening
session. Dropping a preset on Admin DCal opens a compact campaign editor;
clicking its calendar bar opens its details and actions in the same style.
Pin Reward Campaign drafts use their own blob popout (above); published ones use this editor's management view. Opening a draft's bar edits that draft in place. Saved campaigns can be dropped
again to create a new draft with the same terms. The full promotions workspace
is used to create a new Custom campaign. The compact editor adapts the existing
`mountAdminPromotions` form, signed commands and referral-blob styles rather
than introducing a second promotions backend. It shows an unavailable balance
until the service supplies one; publication still performs the existing funding
and qualification checks. The steward edits the title, criteria, rights/privacy/dispute/refund
terms, reward, budget, award cap, dedicated source, dates, and deadline. Album
offers require an explicit minimum original-track count; sponsor scout requires
a minimum paid DVert purchase. Referral offers set a required count from 2–100
and choose the current New York payroll week or the offer window. The steward
verifies album rights, approval and radio delivery, buddy onboarding, and
listening-session evidence manually. Default amounts are examples, not promises.

**First-sponsor match is draft-only.** Its draft records the selected artist
fund, match amount, cap, minimum contribution and dedicated source, but cannot
publish or move funds. The existing router has no verified atomic fund-to-fund
settlement path; do not treat a wallet payout or recover/deposit as an
implemented match. Fund contributions are not refundable ad purchases.

### Who brought you here? (inviters)

The [referral bunny guide](NEWCOMERS.md#join-a-referral-campaign-with-the-bunny)
is available at `?tutorial=referrals`, on inviter links before wallet connection,
inside the inviter prompt, and from public musician-referral campaign panels.
It explains minted-song and signed-vote requirements and points newcomers to
DCal and Profile → For you. It does not sign, enroll, submit, vote or pay.

`?inviter=1&ref=thejollylama.eth` prefills an ENS name; address-based links
reverse-resolve to a verified primary name when available, without overwriting
subsequent input edits. Confirmation forward-resolves the name again. Campaign
ENS fields use the same worker-backed mainnet ENS reader, not Base RPC ENS
resolution. Artist actions and payouts remain on Base.

The inviter card's clickable avatars come only from the selected referrer groups
in currently open musician-referral campaigns, not from the full contributor
roster. A `?promotion=…` link limits them to that campaign; a general inviter
link shows the open campaigns' groups. The card uses the current wallet's verified
ENS avatar, uploaded/Discord picture, or public, consented DecentCanopy avatar.
Missing or broken pictures fall back to the artist's release covers (own songs
first, then credits), including releases linked by a wallet migration. An initial
or music note stands in while loading or when no picture works. Clicking an avatar
puts that picture on **That's them** and fills the name input again, even if it
was edited or cleared. Clicking it again
does not deselect it. The final confirmation still requires the invitee's
signature, and the ENS/wallet input remains available for manual attribution.

An owner-approved wallet-only entry in `invitedParticipants` supplies a
display name, but grants no contributor/payroll role or campaign eligibility
and does not by itself add an avatar choice.
Bobdub is such an entry. To allow that wallet to earn for a particular active
musician campaign, use **Manage → Add referrer → Record curated
referrer**, choose a known roster name or enter its wallet/ENS, optionally add a
public display name, enter a public reason, and sign. Duplicate names require
an explicit wallet/ENS; an unknown ordinary name never guesses a wallet. This is an
audited `curate-referrer` action, not a budget/date amendment. Existing capacity,
funding and claim requirements still apply.

The published campaign's **Referrers** row shows names for its first three
invitees. Hover or click/tap that row to see every curated referrer, one name
above its verified ENS name or full wallet, linked to BaseScan. Clicking keeps
the popout open; Escape closes only the popout. The list scrolls into view above
the phone footer and updates when roster names finish loading. A failed name
lookup reports an error while retaining wallet identities; reopening retries.
This reuses the existing roster mapper and ENS client, not a separate invite list.

In **Admin DCal**, click the existing campaign bar first. Both legacy and
ETH/USDC referral panels have **Manage** beside **Payouts**; this opens that
campaign's controls, not a duplicate draft. For a published ETH/USDC campaign,
adding a referrer rechecks its current Supporter escrow. If the maximum number
of possible winners increases, it asks for confirmation before transferring
only the missing gift copies, then requests the curation signature. A confirmed
deposit remains if the later step is cancelled; retrying reads escrow again
instead of repeating the deposit. Reward amounts, conversion slots and dates
are unchanged by adding a referrer alone.

**Edit name** renames the existing campaign with an admin signature and public
before/after history. It does not create a replacement campaign or change its
identity, rewards, qualification rules or payouts.

**Expand or extend campaign** increases the total conversion slots (up to 100)
and/or extends end and claim dates on draft, published or paused mixed-asset
referrals. Per-person rates and the existing Supporter basket stay fixed.
The review shows the full resulting budget and only the additional ETH, USDC
and NFT inventory needed after other campaign commitments and confirmed
payments. Every transfer requires confirmation; the final signed amendment
records the old/new capacity and dates. Existing earned Supporters and already
available fund matches remain actionable after expansion. Delivered Supporters
count toward coverage; they are not deposited or paid again.

If needed, the same flow calls the deployed NFT escrow's `extendClaimDeadline`
before signing the amendment. A deposit can also extend that deadline. Confirmed
deposits and deadline extensions persist if a later signature is declined.
Retry reconciles uncertain broadcasts and rereads coverage; an absolute slot
target cannot add the same slots twice. Shortening dates, reducing capacity,
changing reward rates, and reopening closed/archived campaigns are not offered.

**Add to the pot** accepts Base ETH, USDC, router-approved ERC-20s and extra
copies of the campaign's existing Supporters. Cash/tokens go to the shared,
admin-recoverable campaign fund; NFTs go to its campaign-specific escrow.
Depositing alone does not expand capacity or change the reward promises.
An unrelated ERC-20 is explicitly **reserve inventory only**, not a new
participant reward or a substitute for required ETH/USDC. New reward rules or
NFT identities require a separately reviewed campaign, not this top-up flow.
Unsupported token contracts, unavailable reads and unresolved receipts stop
before another transfer. Transaction receipts remain visible in the pot section.

The focused management panel uses section separators, single-column dark
rounded inputs and section-local information buttons. Idle refresh/status,
generic balance notices and the unrelated draft form are omitted; errors and
active transaction progress remain visible.

Reuse: the panel adapts Busking's signed curation/amendment, fund contribution
journals, roster data and NFT escrow helpers from main
`af0b1b4874af874301206411b9697e6b3bd8f8a1`. The deployed ArtFi
`RewardNftEscrow.extendClaimDeadline` implementation is from
`06647022be901a92129da1ef52cdf9a267ba752e` (`contracts/RewardNftEscrow.sol`,
Apache-2.0); no new contract or role is deployed. The pure roster mapper is
shared without importing the inviter dialog's startup side effects.
Other ERC-20 reserve deposits reuse the existing settlement deposit checks
but do not alter the mixed referral's ETH/USDC-only reward contract.
Browser tests cover real calendar navigation, mobile field layout, names,
cancelled consent, declined final signatures, exact funding and retry without
duplicate transfers. Backend tests cover restoration, funding/NFT coverage
and preserved earned rewards. The worker advertises
`campaignManagement: "campaign-management-v1"`; deploy it before enabling the
new name/expansion controls. Keep the existing radio predeploy drain guard.

One-year `.eth` campaign gifts are supported only by the ENS-enabled
musician-referral flow described above. Other promotion templates must not
advertise or accept them. A subname under a controlled community name is
different from gifting an independently owned `.eth` name; setting an address
record alone does not give the recipient ownership. Registration does not
automatically set the recipient's primary name. Keep all normal campaign
payouts on Base.
For a Base-native option, a sponsored **Basename** (`name.base.eth`) can cover a
stated registration period plus gas. Check current availability and pricing at
[Basenames](https://www.base.org/names); do not promise lifetime renewals.
If purchased in an admin wallet first, use the official full transfer workflow:
token ownership, management and address resolution must all move to the
recipient, not just the NFT. The recipient then sets their primary name.
See the [official transfer and primary-name FAQ](https://docs.cdp.coinbase.com/coinbase-wallet/basenames/basenames-faq).
Basename reverse-name display needs its own Base-aware lookup; existing mainnet
ENS reverse lookup alone is not proof of Basename display support.

Every wallet can record one inviter. The question appears as a small 👽 card
until an inviter is recorded. It never blocks the action that triggered it:

- after a wallet's first successful radio vote;
- before a wallet's first Briefcase upload. If a musician referral campaign is
  open, the choice fills the referral field, so the campaign `join` records the
  inviter in the same signature;
- after a first Discord song upload. DBusker replies with a **🛸 Tell us** link
  (`?inviter=1`), which asks once the wallet is connected;
- from the faint **👽 who invited you?** link on your own profile.

**Not yet** needs no signature and only snoozes the card for this page visit;
it returns on a later visit, wallet connection or finished tour until an
inviter is recorded. To pick one later, use the **👽 who invited you?** link on
your profile. **That's them** (a free signature, not a payment) signs a `set-inviter` action. Records are public,
one per wallet and immutable, and cannot invite yourself or create a loop.
Only the owner can change one, with `correct-inviter` and a reason; the change
is kept in the record's `history`. A referred campaign `join` records the
inviter automatically when none exists yet.

The founding tree lives in `contributor-accounts.json` (`referredBy` and
`referredByName`): thejollylama.eth was invited by decentagency.eth, and the
first group by thejollylama.eth. Journal records override the roster.

Profiles show a subtle **🛸 via …** pill in the banner corner. The label is
the referrer's ENS name, then their linked Discord name, then their roster
name, then a short wallet. The pill opens the referrer's profile. An inviter
record grants no role, payout or campaign reward by itself.

## Wallet-tagged radio votes

With a wallet connected, a listener's first 👍/👎 on the main radio asks for
one free signature (no transaction, no payment). The signed sign-in message is
a 7-day pass bound to the wallet, the browser's listener ID and the site
origin; the browser sends it with every vote and the worker verifies it
(`discord-bot/vote-pass.js`, shared message in `js/vote-pass.mjs`). No server
secret is needed, so passes survive restarts. Declining or not connecting keeps
the vote anonymous, and an invalid pass falls back to an anonymous vote.

A wallet-tagged vote on a song (not an advert) counts toward every open
campaign that wallet has joined, using the same rules as the signed offer-panel
vote: one browser qualifies one wallet, earlier anonymous votes do not count,
and musician-pilot votes are tallied as distinct play IDs. The radio bar shows
the wallet and, for the musician pilot, progress such as 🎯 3/10. A pass proves
wallet ownership, not a unique human; payouts still require admin review.

## $150 Referral Campaign template

The **Referral Campaign** is an extension of this same promotions
journal, not a separate service. Its default configuration is six
conversions, $25 per conversion and $150 total; the calendar editor can change
the total, legs and vote count (see above). Qualification is all-or-nothing:
the referred musician must own a playlist entry that the restored worker
playlist marks `minted` with a token ID, and that musician must have 10 distinct
play IDs with campaign-scoped signed song votes. The votes are associated with
the referred musician; one wallet cannot silently reuse an earlier anonymous
or differently scoped vote.

Each qualifying conversion creates four independently visible legs:

| Leg | USDC | Settlement state |
| --- | ---: | --- |
| Referrer wallet | $10 | review and existing one-address payout router |
| Referred musician wallet | $5 | review and existing one-address payout router |
| `dbusk-top10` allocation | $5 | **funding needed**; not paid by this router |
| `dbusk-playback` allocation | $5 | **funding needed**; not paid by this router |

The two funding-needed legs remain auditable obligations. They are excluded
from paid counters and no transfer is fabricated. Direct wallet legs get
separate references, payment preparation, Base receipts and reconciliation.
The current router cannot atomically pay a whole four-leg conversion.

An admin can curate a pilot referrer before or after publication. A participant
can correct their own attribution during the active window after registration;
wallets and ENS inputs are resolved in the browser, while the server persists
only the verified wallet. Self/duplicate attribution and changes to reserved or
paid conversion evidence fail closed. Corrections retain an immutable public
reason and reviewer record.

An admin may top up the source or extend the end/claim dates only through an
**explicit immutable amendment**. The prior budget and dates, new budget and
dates, reviewer, timestamp and reason are retained together. The normal draft
editor cannot overwrite published pilot terms.

When all configured conversions have all their legs paid before the campaign
end, every earning referrer is owed one Supporter token, sent from the payroll
panel as described in **🎖 Supporter tokens owed**. Nothing is minted. Missing playlist, vote, router, amendment
or settlement support is displayed as unavailable/blocked, not as success.

Published terms are immutable and participants sign acceptance of that version;
duplicate an offer to create changed terms. New York date inputs reject both
nonexistent spring-forward times and ambiguous fall-back times. Pausing/closing
stops registrations and activity but preserves registered participants' claims
until the deadline. Resolve claims before archiving; archived offers release
unused service-side budget. The dashboard distinguishes applications awaiting
review, approved reservations, pending payments, paid totals and remaining
capacity. Links use `?promotion=<campaign-id>`, which opens DCal on that
campaign's detail (copy link, Profile → For you). The old promotions dialog is
retired and no longer mounted.

The journal limits are 1,000 campaigns, 10,000 participants, 10,000 claims,
30,000 weekly activity records and 20 promotional fund slugs. Signed mutations
are limited to 60 per wallet per hour per worker; this in-memory throttle resets
on restart. Capacity errors need steward review rather than silent pruning.

## Participation, referrals, and disputes

Participants connect a wallet, open **My participation**, accept the displayed
terms, and register before the offer closes. Referrers must already be
registered for that offer; a referee must be new to the promotions register.
Self-referrals are rejected. The admin can correct an attribution with a signed
reason and audit trail, but cannot alter evidence supporting a reserved or paid
reward. The participant view shows counts for the current offer.

For referral rush, the configured number of distinct registered referees
(default two) must each have an accepted, wallet-signed **song vote in that
offer**, both at claim submission and approval. The default window is the
current New York payroll week; the steward can instead choose any vote during
the offer after registration. Either vote direction qualifies. The vote must
occur through the offer panel; ads and ordinary anonymous or other-offer votes
are not retroactively attributed. If the browser already voted on that play,
wait for the next song. Approved qualification is frozen for payment. Weekly
boundaries use New York time and DST; offer-window activity remains eligible
for review after the offer closes. The admin can inspect the selected wallets,
play IDs, vote times and weeks supporting the recorded qualification.

A vote is activity, not proof of listening time or a unique person. Browser IDs
are hashed and one browser cannot qualify multiple wallets, but multi-wallet or
multi-browser abuse remains possible. The steward must review distinct people,
rights and disputes. This pilot allows one claim per wallet per campaign and
does not stack a wallet's approved/pending/paid rewards across campaigns; a
musician or referred person cannot support overlapping reserved rewards.

Sponsor scout additionally verifies the configured Base DVert contract's
canonical `CampaignCreated` event and exact native USDC transfer from the
purchaser, within the campaign window, at or above the published minimum, with
two confirmations. A lead or self-referral is not a conversion and the same
conversion cannot be claimed twice. The steward separately checks that the
advertiser is new and reviews the published refund and attribution-dispute
policy before approval **and again before payment**. Later cancellations,
refunds or disputes require human resolution under those published terms; they
are not automatically detected or clawed back.

**Public-data policy:** drafts (not live offers), archived campaigns, budgets,
claim evidence, wallets, referral relationships, hashed browser/activity records,
review reasons, payment preparation and receipts are publicly readable through
`GET /api/promotions` without connecting or signing. Offer pages show public
claims/reviews and expandable attribution/activity audit records, with a link to
the full IPFS recovery snapshot. The participation signature personalizes the
view; it is not a privacy boundary. Mutations still require the correct wallet,
origin, timestamp and command signature, with admin-only review/payment controls.

The form discloses public IPFS publication before registration and submission.
Submit only rights-cleared public evidence/references; never submit secrets,
credentials or personal information about others. Anyone may retain public
copies permanently; editing a claim or unpinning does not retract those copies.
No existing private moderation or rehearsal records are included in these pins.

## Poster-first Discord

An admin may preview one public HTTPS poster, one short supporting sentence and
the campaign link, then explicitly confirm sending to `ANNOUNCE_CHANNEL_ID`.
The bot requires channel permissions, checks Discord cooldowns and suppresses
all mentions. Use an approved image URL; Discord and the previewing browser
fetch it from its host. No announcement is automatic.

Delivery is journaled before sending. If the response is uncertain, use
**Reconcile Discord delivery** and inspect the channel; do not send a duplicate
or reset the database. Reconciliation searches the bot's recent messages for
the unique journal marker. If it cannot establish delivery, the offer remains
locked pending operator investigation rather than assuming it was not sent.

## Review, payment, and recovery

Claims progress through submitted, needs-evidence, rejected, approved,
payment-pending and paid. The signed reviewer, reason, time and qualifying
evidence are retained. The final slot and budget are reserved transactionally;
stale concurrent updates must refresh and retry. A claimant can update evidence
when requested. Approval is not payment.

The owner may separately enable an approved recipient on the shared settlement
router, then confirm **Pay approved reward** from the designated promotional
fund. Recipient enablement uses the contributor-admin role and also allows that
wallet to receive payouts from other router funds; it is not a payment. Paying
requires the payroll role, an unpaused router, approved native Base USDC,
sufficient committed funds and gas. No worker signing key is used.

The payout uses a fixed campaign/wallet work reference, recipient, amount,
asset and fund. The router prevents reuse of a completed work reference. The
worker marks paid only after matching router `PayrollPaid` **and** USDC
`Transfer` events in a canonical Base block with two confirmations. Two
confirmations are not absolute finality.

Before a wallet prompt, the worker records a durable payment preparation and the
browser journals its attempt. Unknown or pending responses stay locked across
devices and restarts. Inspect the owner wallet history and use **Reconcile
payment** with the original hash or a confirmed matching replacement. A
matching reverted owner-authorized payout returns the claim to approved; an
unrelated revert cannot unlock it. If there is no hash, only after explicitly
verifying that *no* payout was broadcast may the admin record a reason and use
**Review unbroadcast preparation**. Even a rejected wallet prompt requires
this review before retrying. Never clear browser or server journals to force a
retry. A wrong or unknown hash may require operator investigation.

## Reuse and verification

Need: bounded campaigns, public qualification evidence, and owner-reviewed
rewards. Adapted DecentBusking PR #302 commit `0442609`, under the same Apache
2.0 repository license, plus the existing
`js/settlement-funds.mjs` fund controls,
`discord-bot/live-bookings.js` review/receipt patterns,
`discord-bot/jukeloop.js::submitJukeLoopVote`,
`js/radio-client.mjs::radioListenerId`, and
`js/payroll-week.mjs::currentPayrollPeriod`. Public persistence adapts
`discord-bot/ipfs-state.js::createPinataStateStore` and the live-booking Pinata
wiring at DecentBusking commit `4c89498` (Apache-2.0). The receiving worker retains
the transactional SQLite fence for atomic reservations; plaintext Pinata
checkpoints provide public records and restart/disaster recovery. Pinata
credentials remain server-side, unlike the public records. This is not a
multi-host settlement service.

Run the local checkpoint client from the same release as the worker.
`checkpoint-mirror-client.js` validates public promotions records using
`validatePromotionCheckpoint` and existing calendar-reward journals using
`validateCalendarRewardCheckpoint`. An older client can reject a supported
journal and hold required checkpoints, including a radio-safe deployment drain.
Update/restart the client rather than bypassing CID validation, recursive pin
verification or the radio handoff. This changes neither reward eligibility nor
transaction authorization.
DVert purchase semantics were checked against DecentMarket
`contracts/DeVert_v0.1.sol` at `394169b348d17e29486672a2cb2f2c0efe48f2ce`;
no donor contract or third-party source was copied.

DecentCanopy's curated agency map, current Busking issues/worktrees, and the
receiving app's relevant source/tests were checked. No tested cross-repo
referral verifier was identified in that scope; this is not a synchronization
service or unique-human verifier. The receiving-app focused tests use fake
funds, receipts, Discord and signed fixture wallets:

```sh
node --test test/promotions-store.test.js test/promotions.test.js \
  test/promotions-ui.test.js test/settlement-funds.test.js \
  test/ipfs-worker.test.js test/ipfs-state.test.js test/tutorial.test.js
```

Public-Pinata revision verification: **163 tests passed**. Includes competing
worker reservations, upload-response loss, crash-before-upload recovery,
cross-process pending-publication fencing, public unauthenticated evidence,
and unchanged mutation/payment authorization. A local browser fixture confirmed
public evidence/referral audit data without a wallet and no horizontal overflow
at a 390px viewport. Pinata, payment and Discord operations in these checks were
fixtures, not live integrations.

These tests do not spend money, send Discord messages, or broadcast audio. A
steward-authorized live pilot must separately record campaign ID, published
terms, evidence, transaction/proof, actual cost and lessons. The 10 USDC
development bounty for #301 uses the normal `dbusk-repo-dev` bounty ledger and
is separate from participant funding; filing or merging does not itself pay it.
