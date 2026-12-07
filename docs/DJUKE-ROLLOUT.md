# DJuke and DNft rollout

## Paid long-form radio slots

The Base deployment is the escrowed checkout
[`0x3465Fd98C2572febdc0c4EAF9Ad0f9878349A2D1`](https://basescan.org/address/0x3465Fd98C2572febdc0c4EAF9Ad0f9878349A2D1#code),
source-verified at block 67464215. Its public deployment manifest is in
[DecentMarket](https://github.com/TheJollyLaMa/DecentMarket/blob/main/deployments/djuke-longform-escrow-base.json).
It replaces the first sidecar
[`0xA4C397A308C52F8746e4EE8Ad4626DeA8C4fB48e`](https://basescan.org/address/0xA4C397A308C52F8746e4EE8Ad4626DeA8C4fB48e#code),
which deposited the surcharge into the funds at purchase and is now paused.
Deployment alone does not activate worker checkout; follow the gates below.

The optional `DJUKE_LONG_FORM_CHECKOUT_ADDRESS` activates the Base checkout from
DecentMarket's `contracts/DJukeLongFormEscrowCheckout.sol`. It does not replace
DJuke v0.5, migrate its catalog or change Personal Listen. The cost is the current
queue tier **plus 3 USDC** (3.25 USDC at the first tier), plus normal Base gas.

The surcharge is escrowed exactly like the DJuke song fee. The core price goes to
DJuke, which holds it until the worker fulfills the played slot (90/8/2). The
extra 3 USDC stays in the checkout contract until DJuke records that same
request as fulfilled; only then can `releaseSurcharge` (callable by anyone; the
worker calls it after each settlement and sweeps every five minutes) deposit
1.50 each into `dbusk-playback` and `dbusk-top10`. A played slot is never refunded.
An unplayed slot's 3 USDC is returned to the listener by `refundSurcharge`:
the worker does so after three failed deliveries, the steward may at any time,
and the listener may reclaim it directly after 24 hours without playback.
DJuke v0.5 has no single-request refund, so the core price remains queued for a
later delivery; a refunded slot that eventually plays is not charged again.

Only recordings with a verified duration over 10 minutes qualify. The slot is
at most 1,200 seconds; the final 15 seconds fade out. A commercial break takes
priority over subsequent paid songs, then the existing radio policy resumes.
If no eligible commercial is available, the worker explicitly logs/notifies
that condition and returns to music; it never invents an ad impression.
Protected live events and playlist/Top10 reservations remain protected.
Scheduled long-form shows and personal playback are not capped by this policy.
The browser mirrors the cap for direct-IPFS radio; Discord/public broadcasts
receive the actual capped and faded PCM.

The confirmed queue resolves sidecar-owned requests to their original listener
at the same block as the core request. Replacements require that listener and a
worker-signed revision authorization; no second surcharge is charged.
Ordinary requests cannot acquire a long-form slot through direct replacement.
Long-form radio purchases are individual slots, not playlist-fee purchases.
Quotes share the sidecar's core nonce: concurrent buyers may need to refresh,
but a stale quote reverts atomically without a partial payment.

Deployment order:
1. Run the contract and receiving-app tests and the local Base-fork rehearsal.
2. Deploy with DecentMarket's guarded `scripts/deploy_djuke_longform.js`;
   require its persisted manifest to say `sourceVerified: true` on BaseScan.
3. Deploy compatible worker/site code through the existing paid-lane drain.
4. Configure the verified sidecar address on that worker through another safe
   deployment. Check its quote, catalog, listener mapping and radio metadata.
   Leave the variable absent until the contract and worker are ready.
5. Do not remove/change the address while any sidecar-owned request is pending.
   Pause new checkout on the sidecar if needed; retain the owner mapping for
   existing paid work. Rollback must preserve that compatibility.

The prototype has an explicit root-admin pause and token-recovery authority.
There is no new automatic single-slot refund policy. Accidental transfers or
core refunds received by the sidecar require an audited steward recovery to
the original listener; never describe that recovery as automatic.

Reuse: adapt existing DJuke v0.5 and fund-router interfaces from DecentMarket
main `a617442`, plus JukeLoop duration admission, FFmpeg, commercial reservations
and the shared browser payment boundary. The small sidecar adds atomic splitting
and listener ownership because the non-upgradeable core has one queue-tier price.

## Paid playlist continuity and safe worker updates

Once a purchased playlist starts, its exact batch ID owns normal radio until
every delivered lane in that batch finishes. New single-song purchases, other
playlist batches, immediate paid adverts and ordinary advert breaks wait;
preparing a future song is not evidence that an earlier song finished. Existing
scheduled live/Top10 reservations and content-review restrictions still apply.
The ownership marker is saved in the existing financial playback journal before
first audio. Restart retains ownership and retries unfinished audio; it never
invents a completed play, payout or new payment. Contract settlement remains
separate: playlist fulfillment can wait for the contract's main-queue constraint.

The existing prefetcher prepares the next actual paid recording while the
current song plays and publishes it as `upNext`, including playlist position.
The browser uses its existing one-file media preload. During an active batch,
background verified queue reads keep the prepared song's authorization fresh
(at most two seconds old); local completion evidence still gates earlier lanes.
These are canonical queue/moderation reads, not event-journal writes: financial
event reconciliation still runs during durable selection and settlement.
There is no deliberate 2.5-second gap between paid playlist songs. Network,
storage or media failures remain explicit; no system can promise zero latency
when a dependency is unavailable. A missing required financial mirror must be
restored, not bypassed or replaced by invented playback evidence.
Required mirror jobs are offered fairly within their priority class, so a client
rejecting an unrelated unsupported checkpoint cannot starve the paid playback
journal. Rejected jobs are never acknowledged or dropped as successful; they
retain their normal explicit timeout and failure.

For the existing Render service, set **Pre-Deploy Command** to
`node radio-predeploy.js` (service root remains `discord-bot`). It uses
`RENDER_EXTERNAL_URL` (or `PUBLIC_WORKER_URL`) and the existing server-only
checkpoint authorization. The predeploy command requests an exclusive leased
drain at `POST /api/radio/deployment`. A currently playing paid playlist finishes
normally; new paid starts wait in their original queues. Regular radio may
continue. The command renews its lease while waiting and succeeds only when no
paid audio, active batch, selection, completion or transition remains.
Failed verification or a 25-minute wait fails the deployment rather than
stopping the current purchase. A lost deployment releases its hold after two
minutes while waiting. Once ready, the old worker holds new paid starts for up
to 15 minutes to cover replacement startup; a failed deployment can explicitly
cancel its own handoff. Never disable the gate to force an update through.

Bootstrap this gate only while the older deployment has no paid audio or pending
paid requests; the older version has no authenticated drain endpoint. After the
first gate-aware release is live, configure and verify the Pre-Deploy Command
before any further deployment. Automatic and manual deployments then use the
same gate. Direct restart/kill, platform failure and emergency rollback are not
graceful deployments: journal recovery protects purchases, not uninterrupted
transport. This is a single-service drain, not a second production bot or a
zero-downtime replacement for failed infrastructure.

Reuse: adapt `createDjukePlaybackJournal`, `createDjukeRuntime`,
`combinePaidQueues`, JukeLoop's existing prefetcher and browser `upNext` cache.
The clean previous continuity work is already in main; unrelated dirty worktrees
are untouched. Tests cover late singles/adverts, lock restore, preceding-lane
evidence, preloaded next-song metadata, no intentional playlist gap, fresh
preflight expiry/errors, authenticated deployment leases and fail-closed waits.

## Tonight's Songs Awaiting Your Vote runbook

**Target: Thu October 22, 2026, 9–10pm America/New_York (EDT).** This is a
one-off automated discovery hour, not a live performance, funded set or contract
change. No deployment, signing, merging or fund movement is authorized by this
implementation alone; the owner performs the operations below.

1. **Before ~6pm ET:** review/merge the playlist-hour PR to `main`. Confirm Render's
   worker auto-deploy reaches healthy for that commit and GitHub Pages publishes
   the site from `main`. Do not schedule against an older worker/site pair.
2. **Deploy checks:** on the configured `ipfsUploadServiceUrl`, request
   `GET /api/radio` and `GET /api/radio/schedule`. Verify radio playback is healthy,
   the calendar is `ready: true`, and `playlistDefinitions` contains
   `songs-awaiting-your-vote` with its rule, `count`, `unknownCount`, matching IDs
   and `estimatedDurationMs` (null means unknown). Pinata/checkpoint persistence
   must be working. An empty eligible pool is valid but will use ordinary rotation.
3. **Owner schedules the hour:** reload the site, connect the authorized owner
   wallet, open **Left ankh → Admin Community Calendar**, refresh, then choose **Event type:
   Playlist show** and **Playlist definition: Songs Awaiting Your Vote — no votes
   ever**. Title: **Songs Awaiting Your Vote**. Set **Starts (New York time)** to
   **2026-10-22 21:00** and **Ends** to **2026-10-22 22:00**. Review the rule,
   matching count, known/unknown duration and overlap warnings. Click **Schedule
   event** and authorize the existing owner-wallet calendar message. Do not alter
   the Friday weekly slots. This calendar authorization moves no funds.
4. **Verify booking:** refresh the public schedule and admin calendar. The event
   must be `type: playlist_show`, `playlistId: songs-awaiting-your-vote`, with UTC
   **2026-10-23T01:00:00.000Z → 2026-10-23T02:00:00.000Z**. It must not appear
   as a live-performer pause. If incorrect, edit before start or cancel with the
   existing public-reason flow. Calendar inputs convert New York DST to UTC.
5. **At 9pm:** the current song finishes (unless live/Top10 preempts). Verify
   `/api/radio.activeShow.type = playlist_show`, correct title, and
   `playlistShow.capturedAt`, ordered `tracks`, `cursor`, `skipped` and
   `unknownCount`. The dedicated checkpoint must confirm before the first selected
   song starts. Site/Discord should say **Songs Awaiting Your Vote** and invite
   **up OR down** votes. Submit genuine listener votes through the normal controls;
   never seed human-looking votes or vote merely to make the show look successful.
6. **During the hour:** future snapshot tracks that receive votes are skipped;
   votes on the currently playing song do not stop it. Restart should resume the
   same order without replaying started tracks. Empty/exhausted pools or checkpoint
   failures expose `playlistShow.fallbackReason` and use normal rotation (not dead
   air, assuming normal radio has playable music). `lateSnapshot` identifies a
   worker that first captured the pool after the start. Do not delete checkpoints
   to fix a preview/count discrepancy: preview is live; the occurrence is frozen.
7. **At 10pm:** the current song finishes, then weighted rotation resumes; the
   snapshot does not drain beyond the hour. Live/Top10 take immediate priority if
   booked at the handoff. Paid DJuke requests/paid advert bumps have waited in their
   original queue; existing delivery/settlement resumes, with no playlist-related
   charge or fulfillment. Ordinary DeVert breaks continue throughout at the usual
   cadence and never consume a snapshot song. Slots interrupted by restart or a
   protected show stay consumed (at-most-once), not replayed to make up airtime.

Remaining #240 scope: wallet-curated DJ sets, submission intake and revisions,
jukebox-fee payment binding, recurring curated sets and richer per-show outcome
reporting. This one-off flow does not accept or redirect playlist payments.

## Hat tips

The bottom-left hat captures the playing song when opened, not the last archive
card selected. Its modal shows that song, artist, and verified NFT tip wallet:
the first six address characters, four ENS/Ethereum icons, and the last four
characters (the full address is available in the tooltip and accessible label).
Radio tracks are matched to catalog NFTs by their media before tips are enabled.
If no wallet can be verified, tipping is disabled rather than using a previous
artist's wallet. Track changes do not change an already-open tip recipient.
Tips send native ETH on the configured chain, and success is reported only after
a successful on-chain receipt. Confirmed tips also trigger the shared rotating
payment celebration, using the captured artist, song, recipient, and ETH amount.

## October 12 fixes and live readiness check

These browser/worker changes and the DecentMarket v0.3 contract candidate are
local, tested changes, **not a live deployment or fund movement**.

### Artist payment correction

Live v0.2 personal listens and fulfilled queue requests accrue
`artistCredits` in DJuke; funding the router does not transfer that credit to
the artist wallet. A read-only check found 225,000 USDC base units (0.225 USDC)
credited to the configured admin/artist wallet. Those funds remain
withdrawable by that artist using the old contract's `withdrawArtistCredit`.
Do not sweep old credits or describe them as already paid.

The DecentMarket v0.3 candidate transfers the artist/collaborator share
atomically when a personal listen or album is purchased, and only after
successful fulfillment for queued requests. Replacement requests still pay
only the final, snapshotted recipients. Pinners retain 8%, repo-dev 2%, and
artists 90%, with the existing integer-rounding rules. The new
`artistLedger(address)` cumulative paid totals and `ArtistPaid` events are
accounting records, not withdrawable credits.

v0.2 is not upgradeable. Before separately authorized deployment: pause new
purchases, genuinely fulfill/drain the old paid queue, snapshot registrations
and albums, independently check each NFT-associated artist wallet and
collaborator split, retain the old credit-withdrawal path, and rehearse migration.
Do not copy pending payments or replay old signatures. The offline preparation
tool and full checklist are in DecentMarket's `docs/DJUKE_V03.md`.

Browser and worker now recognize `0.3` for album pricing and gas-quoted requests,
but live config still uses `0.2` and the existing address. Both versions use the
EIP-712 signing-domain version **`0.2`**, bound to the actual verifying contract
and Base chain ID 8453. Do not change the signing-domain version to `0.3`.

### Named playlist candidate (issue #241)

The profile library, signatures, flat private-listen pricing, and an undeployed DecentMarket v0.3 contract candidate are under review. The current live v0.2 address/configuration is unchanged. Both named private and radio checkout remain disabled until a separately approved compatible address/version is configured. Radio also requires a batch gas quote, durable batch receipt/audible-completion reconciliation, contiguous scheduling checks, and worker-triggered FIFO refund recovery; these runtime pieces are not currently wired. No radio batch is emulated as repeated single-song purchases.

See [named playlist pricing, reserved-fee/refund decisions and rollout checklist](DJUKE-PLAYLISTS.md); radio scheduling must preserve the [DVert paid-queue break policy](DVERT-PAID-QUEUE.md).

### MetaMask trust warning

Reported warning: **High-risk approval**, an address flagged by security
partners, with deployed DJuke identified as untrusted. This is not merely a
generic source-verification warning. The October 12 BaseScan page also displayed
“Are you the contract creator? Verify and Publish your contract source code”.

Do not bypass or disable security alerts, conceal this warning, or redeploy
solely to evade a flag. Publishing source is useful but does **not** guarantee
that a security-provider flag disappears or establish that the contract is safe.
Paid checkout was deliberately left unchanged at the operator's request; no
approval or payment was signed during this work.

1. Retain the exact warning, network, contract and spender addresses, originating
   site URL, public transaction/approval details, and the security-provider name
   shown under “Powered by” / “See details”. Never send seed phrases or keys.
2. Publish the exact deployed v0.2 source, dependency/compiler versions, optimizer
   and IR settings, constructor arguments and matching deployment artifacts on
   BaseScan. Use the deployment's recorded build, not the new v0.3 build.
3. Independently review the deployed bytecode, privileged roles, payment-token
   spender, actual transfers, approvals and payout behavior. Do not call the
   flag a false positive before this review.
4. Contact the named security provider through its official support channel for
   an address-classification review, or start at
   [official MetaMask support](https://support.metamask.io/) if the provider is
   unclear. Source verification is evidence for the review, not a substitute.
5. Publish accurate contract/network links and fee breakdowns. The browser now
   correctly displays 8% pinners / 2% repo-dev / 90% artists and retains
   exact-price USDC approvals rather than requesting unlimited allowances.

### Bounded loading and worker notice

- `GET /api/nfts` returns at most 25 verified music NFTs, newest first by metadata
  mint date (token ID provides a deterministic tie-break). Parameters: `offset`,
  `limit` (1–25), `query`, `artist`, and optional ISO `after`/`before` dates.
  Search and artist filtering operate over the entire verified index, not merely
  the displayed page. Both configured NFT collections are indexed.
- The browser fetches only the first 25. Explicit paging, debounced archive
  searches, artist changes and timeline navigation fetch additional matching
  pages; superseded requests are aborted. Old scene objects are disposed when
  replacing a result set. Historical cached browser NFTs no longer trigger an
  eager full scene rebuild.
- The worker reuses verified token metadata between chain scans. URI changes,
  global base-URI changes, transfer/mint events and checkpoint reorgs invalidate
  affected cache entries. Failed scans do not publish a partial catalog.
  The first cold-start scan is still required; restoring/error states are
  explicit rather than success-shaped empty results.
  Uncached reads are bounded to three in flight, and catalog refresh failures
  show an explicit last-verified-index warning rather than hiding stale data.
- Signed owner mint-queue requests can specify `offset` and `limit` (1–20).
  Responses contain `requests`, `total` and `nextOffset`; legacy CLI requests
  without paging retain their existing full-list response. Browser navigation
  reuses the short-lived owner authorization and clears selection on page changes.
  Verified queue reads share in-flight reconciliation and reuse it for one
  minute. Default-artwork backfill runs in the background, not on every list read;
  previews use native image lazy loading.
- DJuke search now shows selectable song results directly beneath its input,
  20 at a time, with a matching count. The native song selector remains available.
  The October 12 live API and browser successfully found title/artist matches;
  the original results were only visible inside that selector.
- All worker top-up reminders start hidden. A read-only Base balance check uses
  the deployed contract's actual `gasWorker`, shows the reminder only for exactly
  zero wei, and rechecks at most once per minute. RPC failures show a separate
  “balance unavailable” status, never an assumed empty wallet. A positive balance
  does not guarantee sufficient gas for future batches. The observed worker
  balance was 0.000102336629037513 ETH.
  The operator notice now also shows the live balance, threshold, and a rough
  runway estimate from `WORKER_ESTIMATED_DAILY_BURN_WEI`.

Ship the worker first; verify `/api/nfts` pages and authenticated 20-request
mint pages, then publish the browser. None of these changes requires switching
DJuke contracts.

### This week's shows and payroll

Read-only live `/api/radio/schedule` and `/api/payroll/weekly` checks were ready:

- Friday **October 16, 8–9 p.m. America/New_York**: Top 10 hype hour.
- Friday **9–10 p.m.**: live-performance block.
- Sunday **October 18, 11 p.m.–midnight**: Top 10 final listen.
- The `NY-2026-10-12` period closes Monday October 19 at midnight New York
  (`2026-10-19T04:00:00Z`). New-week funds cannot inflate the old closing balance.
- Both `dbusk-playback` and `dbusk-top10` were active with **10 USDC each**,
  zero reserved balances, no weekly-worker error, and no pending backup. These
  observations are not promises about balances at cutoff or recipient shares.

Friday is a hype show, not an early final payout. After the Sunday cutoff, the
worker produces durable allocations for eligible completed-week activity.
The owner must still review and authorize Base settlement in Payroll; there is
no unattended automatic transfer. Recheck fund balances, owner Base gas, router
roles/asset readiness and receipt status before settlement. On-demand DJuke
artist payments and funded weekly radio rewards remain separate accounting.

Status: DJuke v0.3 with direct artist settlement is deployed on Base at
`0x5d07489163feBCdB39C9F579CCC36dff5A067FF9` (unpaused and configured with all 253 tracks).
The previous v0.2 contract at `0x333Aa353d6fc70aE79Cf91CE090645CD740FEf59` is paused.
The live worker reports 253 registered tracks with no catalog read errors. The
prototype still uses its current worker and Pinata credentials, which must be
rotated before expanding the audience. Community pinning follow-up is in PR #110
and the final 8/2/90 contract allocation is in DecentMarket PR #49.
## Creator profiles and DJuke v0.2

The Base-fork rehearsal passed after mining one local block before historical
contract reads. DJuke v0.2 is deployed at
`0x333Aa353d6fc70aE79Cf91CE090645CD740FEf59`, transaction
`0x27973e8bff75d4cf0a29356641dba04b8a787cfdd76ae27dd3893ef0c966658a`.
All 253 songs were migrated and verified with identical IDs, audio and payee
splits. Worker roles are granted. The live API reports 253 registered tracks
with no catalog read errors, and payments are enabled for the low-stakes
prototype. No paid request was submitted during verification. Receipts are in
DecentMarket `deployments/djuke-v02-base.json`. Migration RPC calls are serialized
to avoid public provider rate limits. Album grouping is curated separately,
not inferred from artist names.

The Top 10, DJuke emoji mark, and DVert pullout tabs are restored in the UI.
DeVert is deployed and unpaused with campaign checkout configured on the public
site. It schedules eligible campaigns into the existing JukeLoop rotation; there
is no separate ad-only Discord station.

The creator profile opens from DJuke or an NFT detail panel. Public profiles are
readable without connecting; editing requires the same wallet's fresh signature.
Linking Discord requires both a wallet-signed link request and the authenticated
`/creator-link code:...` Discord interaction. Codes expire in five minutes and
cannot silently replace an existing wallet/Discord association. Profile snapshots
use their own Pinata namespace; they are not part of the playlist-only Mac mirror.

Uploaded IPFS avatar/banner overrides take precedence over forward-verified ENS
records, then verified Discord images. ENS is resolved on Ethereum mainnet, not
Base. Banners use `banner` or `header` text records; neither record is guaranteed.
Images may be PNG, JPEG, WebP or GIF up to 10 MB. Profile updates never rewrite
immutable DNFT metadata, transfer NFTs, or grant song/advert contract permissions.

DecentMarket's v0.2 source compiles separately with IR. It preserves FIFO queue
pricing (0.25 USDC, doubling every eight pending requests), and the 90/8/2 split.
Albums have a manager, collaborator percentages and position titles. Every current
recipient must sign the same revision before a manager changes recipients/shares;
song splits can then be synced in a separate retryable transaction. Existing paid
requests retain their original recipients. Album manifest edits do not change
individual song audio. Personal listen/album prices are separate from queue prices.

Queued plays use `requestPlayWithGas` with a worker-signed EIP-712 quote bound to
listener, song, USDC price cap, nonce and expiry. The ETH contribution is twice the
quoted fulfillment budget and is forwarded atomically to the fixed worker. The
worker budget defaults to 1,000,000 gas plus the Base gas oracle's L1 data fee;
it is a conservative budget, not a guarantee of future fee levels. Quotes fail
closed above the deployed contract cap. Prototype payments are enabled; verify
the budget and settlement against the production router before widening access.

Browser and worker configuration must use the new address with
`DJUKE_CONTRACT_VERSION=0.2` on Render and `djukeContractVersion: "0.2"`
in browser config. `DJUKE_FULFILLMENT_GAS_UNITS` may
override the bounded budget (100,000 to 2,000,000). Existing v0.1 registrations do
not automatically appear in a new contract. Album management remains disabled
until v0.2 is selected. Advert-specific editing still requires the advert contract's
own permissions and a reviewed integration; linking Discord alone is insufficient.

Status: DecentNFT v0.3 and DecentJukeBox v0.2 are deployed on Base; the
`dbusk-pinners` fund is active. DJuke payments are enabled for the low-stakes
prototype after the worker, catalog and mirror were verified. The
existing DecentNFT v0.2 remains in the archive alongside v0.3. New owner-approved
mint requests target v0.3 in sequential batches of up to 20. The reviewed album
plan is ready to import and queue after mirror readiness is confirmed; no album
NFTs have been minted yet.

Regular radio playback and the live-performance calendar are deployed. The
`/api/radio/schedule` endpoint is live. DeVert is deployed on Base, unpaused, and
configured in the public site and Render worker; campaign checkout is available.
No DeVert campaign purchase, paid ad playback, or crash/restart rehearsal has
occurred yet.

## Remaining public-launch checklist (you enter keys and execute)

Never paste keys or secrets into chat. Browser and Render settings are reversible;
fund creation, worker-role changes, and song registration require Base gas.

1. **Rehearse the first DeVert campaign.** Confirm the published checkout quotes
  the USDC offer and ETH gas top-up, then run an agreed low-stakes campaign and
  verify its first eligible main-radio impression and durable recovery after a
  worker restart. DeVert ads use the existing radio rotation.
2. **Optional community mirror.** The shared Pinata checkpoint is primary and saves
    never wait for a mirror. Visitors open the pin chooser from the existing header
    IPFS button and pin shared CIDs to local IPFS Desktop or their own Pinata account.
    No shared mirror secret is required for playlist saves.
3. **Pinner fund status.** `dbusk-pinners` is active and empty until revenue is
  routed to it. Confirm the pinner, artist and repo-dev balances before widening
  the audience.
4. **Rotate the prototype worker before expanding access.** The v0.2 contract is
  already deployed. Grant the replacement worker the required roles, revoke the
  old worker, then update `DJUKE_FULFILLER_PRIVATE_KEY` on Render. No contract
  redeployment is needed for this key switch.
5. **Keep app configuration aligned.** `decent.config.js` and Render currently
  point to the deployed v0.2 contract. Preserve `DJUKE_PAYMENTS_ENABLED=true` for
  the prototype; turn it off before any maintenance that makes the catalog or
  fulfillment journal unavailable.
6. **Song registration is complete for the prototype.** The live worker exposes
  253 registered tracks, verified against their on-chain audio CIDs. New
  eligible uploads continue to register automatically; watch for `[djuke]
  Registered` in the logs. The reviewed-album action rechecks the 190-song
  dual-pinned plan against the current playlist and queues eligible songs for
  owner review; it does not mint. Review the artist wallet before approving.
7. **Verify settlement before widening access.** Prototype payments are enabled
  with the 90% artist / 8% pinner / 2% repo-dev split. Confirm all three router
  balances before inviting a broader audience. A 0.25 USDC bump/listen splits
  0.225 / 0.020 / 0.005 USDC.
8. **Batch minting.** New owner-approved mints target DecentNFT v0.3; v0.2 stays
  in the archive and reconciliation scan. Batch minting is enabled. Review the
  imported song and artist recipient in Admin, then confirm sequential batches
  of up to 20. Existing v0.2 token IDs and metadata remain unchanged.
9. **Design a Live Performance pay slot.** Specify an escrowed live-show budget
  (for example, $100 USDC reserved in the contract), completion evidence and
  cancellation rules. On verified completion, define how the performance
  recording is uploaded to IPFS, minted as an NFT, and its approved edits are
  scheduled into radio over the following hours, days, or week. This is a
  separate feature; no live-show escrow or automatic release currently exists.
Rollback: unset `DJUKE_PAYMENTS_ENABLED` or `djukeContractAddress` to hide payments;
the contract's `pauseRequests` stops new purchases while queued plays still settle.

## DeVert Advertising

### Backend weekly advert competition (#351; disabled by default)

The playback journal's `adVoteLedger` checkpoints up/down/net campaign totals and
accepted-vote receipts atomically with the existing vote journal. Receipts retain
the acceptance time and radio play identity, but replace the voter identifier
with a deterministic hash of play + voter for retry deduplication. These hashes
are pseudonymous, not anonymous. Receipts are not subject to the 2,000 raw-vote
retention cap; period reports and lifetime rotation scores therefore survive raw
vote pruning and restarts. Existing report callers retain their period callback.

Migration checkpoints only provable retained votes and labels the ledger
`history: retained-history-only`. It cannot recover votes previously discarded.
Failed checkpoints reject the operation without accepting a vote or clearing its
retry; invalid ledger totals fail restoration rather than silently resetting.
The cumulative receipt set grows with accepted votes and must not be pruned
without a replacement durable deduplication/history store.

`DEVERT_COMPETITION_ENABLED=true` explicitly enables backend reconciliation.
Leave it unset/false until a separately approved rollout: this change does not
enable live rewards. Approved policy:

- Score is up minus down, while preserving all three counts.
- Weeks run Monday 00:00 to Monday 00:00 `America/New_York`, using the payroll
  calendar. Spring/fall DST weeks can be 167/169 hours.
- Only a strictly positive highest net score wins; every tied first-place advert
  wins. Empty and all-nonpositive weeks grant nothing.
- Identity is lowercased advertiser wallet plus **exact** IPFS media URI.
  Renewal campaign IDs and title changes do not reset totals. Different wallets
  or different URI strings remain separate adverts.
- Reward-week votes count normally, so consecutive rewards are allowed.

The same durable journal stores identity-level lifetime/weekly totals, frozen
weekly rankings, grants keyed by source week + advert identity, and a recovery
cursor. A grant always names the immediately following calendar week; delayed
recovery never moves expired rewards forward. Closure and every tied grant are
one checkpoint, so persistence failure cannot partially award a week. Recovery
runs at startup, before selection and on the existing worker retry timer,
independently of worker ETH balance. Each pass recovers at most 100 weeks.
Missing historical identity metadata blocks that week's close rather than
guessing or awarding a partial ranking. Historical campaign reads use the
confirmed snapshot block; previously discarded votes remain unavailable.

Rewards enter only the existing ordinary radio/VertLoop scheduling paths, behind
paid candidates and paid request priorities. They do not buy a contract seat,
promise airtime, or bypass music/show spacing. Selection and transition-time
checks enforce the exact grant interval, current pause/removal/moderation, and a
resolvable media record. A removed source identity is not silently restored by a
renewal. Free plays carry an explicit reward marker through queued-ad restore
and are checkpointed separately; they never fulfill a paid request, call
`recordCampaignPlay`, or fabricate paid impressions/payments. Website-only
VertLoop remains a media clock and records no broadcast impression, free or paid.

Operators can inspect `getAdvertCompetitionStatus()` for `ready`, `retryable`,
and `lastError`, and the competition journal's `unresolved` list for missing
campaign references. The public `/api/devert` snapshot includes `competition`
flags (`enabled`, `ready`, `retryable`, `recoveryPending`) but not internal error
text. Startup logs confirm validated accepted-receipt, paid-play and free-play
counts after durable journal recovery. Before enabling rewards, deploy with the
flag disabled, verify this validation log and the focused accounting tests,
then set `DEVERT_COMPETITION_ENABLED=true` using the protected deployment flow.
Verify `enabled: true`, `ready: true`, `recoveryPending: false` on the deployed
API; an enabled flag alone is not activation evidence.
Failed closes log retryable warnings and retain the prior
cursor/votes/grants. Restore corruptions fail closed; restore verified state
through existing admin recovery, never clear votes or shift grant dates to
recover. The existing admin/moderator authority is unchanged. No new UI,
leaderboard, vote control, announcement or notification is added.
Do not roll back to a writer that accepts raw votes without maintaining the
receipt ledger; use a verified compatible journal/recovery plan first.

Reuse decision: adapted `recordMainRadioAdVote`, retained summaries, journal
commit/restore and the existing queue planner from `discord-bot/devert-playback.js`
and `js/devert-scheduler.mjs` at `c9856d0`; reused the DST-aware
`js/payroll-week.mjs` calendar. The limited Canopy agency-map advert search
provided no additional donor. This is an in-repo Apache-2.0 adaptation, not a
new voting service or a contract/campaign extension.

The deployed and unpaused `DeVert_v0_1` contract implements seven-day campaign
purchases, a 5 USDC minimum, 0.01 USDC minimum overbids for seated
slots, and 45% Playback / 45% Top 10 / 8% Pinners / 2% Repo-dev settlement. A
scheduler role reports completed music plays and idempotent campaign impressions.
The main radio remains the single broadcast: seated campaigns join its rotation
after each ten completed audible music plays. The worker now links confirmed
paid DJuke requests to the advertiser's DeVert campaign when exactly one active
campaign belongs to that payer. The DVert panel also has local `Main Radio` and
`Ads Only` listening modes: Ads Only loops previews of active seated campaigns in
the browser without recording paid impressions, and a local checkbox can mute
sponsored spots while following the main radio. A DJuke request bumps the
advertiser's campaign only when exactly one active campaign belongs to that payer;
ambiguous requests are left unboosted.

The public DVert tab now has a wallet-gated purchase form. It requires a confirmed
campaign snapshot from the configured contract, quotes the current on-chain
minimum, checks a user-set maximum, and approves only the exact USDC offer. The
checkout remains hidden while `devertContractAddress` is empty or the confirmed
contract is paused. New deployments start paused. Main JukeLoop can insert a
seated IPFS ad after each ten completed audible music plays; campaign impressions
are checkpointed to Pinata before submission and deduplicated on-chain. The main
radio scheduler reuses the existing DJuke fulfiller wallet by default; its
private key stays in the existing Render service environment. The same worker
address receives DeVert's scheduler role, while the project owner remains the
contract admin. Each campaign purchase adds a Base ETH top-up quoted at 500,000
scheduler gas units times the current fee cap, multiplied by the campaign length
in weeks. The contract validates coverage against the included transaction's
effective gas price and forwards the attached ETH to the worker; any fee-cap
surplus remains as worker gas reserve. The top-up is separate from the USDC
offer/split and from the buyer's transaction gas. The worker-spent reporting
paths are:

- `recordCampaignPlay(campaign, true)` — main-radio impressions, ~77.7k gas.
- `recordCampaignPlay(campaign, false)` — VertLoop impressions, ~61.6k gas.
- `reportCompletedMusicPlays([10])` — every ten qualifying music plays, ~293k gas.

At the observed October 14 fee level, that is roughly 0.00000037 ETH,
0.00000047 ETH, and 0.0000018 ETH respectively. A single continuous VertLoop
campaign now records at most one on-chain impression per campaign per hour; extra
loop plays inside that hour are intentionally not recorded. Main-radio impressions
and music batches below `WORKER_MIN_BALANCE_WEI` (default 0.00002 ETH) stay
journaled locally/Pinata and retry automatically after funding.

**Current status:** the contract is deployed and unpaused, and the public campaign
checkout is configured. The Base-fork rehearsal checked the USDC split, main-radio
impression, and replay rejection. No paid campaign or production ad impression has
been run; verify a real ad in the main radio and durable journal recovery through a
worker restart before promoting DeVert beyond its initial low-stakes run.

## Verification so far

- App and contract test totals are recorded by CI. Browser checks cover the left-tab layout
  (mobile, small and desktop) and payment-button gating.
- Base fork rehearsal (real USDC and router, nothing broadcast): one-transaction
  batch mint of three songs, a 0.25 USDC bump split 0.225 artist, 0.020 pinners,
  0.005 repo-dev, and a two-song listen split 0.450 artist, 0.040 pinners,
  0.010 repo-dev.
- Paid requests play ahead of free rotation; fulfillment needs 30 audible seconds,
  happens in the background, and is bound to the exact recording revision played.
  Failed media lookup uses a 60-second paid-fetch cooldown; under-audible
  playback stays queued for the next eligible selection (see #359 below).

## Radio completion diagnostics and interrupted paid playback (#359)

Every `[jukeloop] Audio completion` line and counted-weekly-play line includes
`expectedMs`, `completionRatio`, `short` and `shortToleranceMs`, alongside
`audibleMs`. Expected time is a **playback-start snapshot** of
`verifiedRecordingDuration(track)` (`js/radio-duration.mjs`): measured decode,
live-capture or sample-range proof bound to that exact media. Unverified container
or catalog duration, changed media, invalid metadata and missing duration yield
`expectedMs: null`, `completionRatio: null`, `short: null`, never zero or assumed
completion. Ad metadata without such proof stays unknown; the 120-second advert
cap is policy, not a fabricated source duration.

`RADIO_SHORT_TOLERANCE_MS = 2000` is a **diagnostic-only** margin matching the
existing two-second long-form/replay completion margins, without coupling it to
eligibility. `short: true` means `expectedMs - audibleMs > 2000` (exactly two
seconds early is tolerated). `completionRatio = audibleMs / expectedMs` is not
clamped: overruns can exceed 1. Zero audible time with a known duration is a real
zero ratio; unknown duration is null. For example, 221858 audible ms against
240000 expected ms is about 0.9244 and short, even if it still qualifies for the
weekly tally. Operators can count **known-duration plays ending more than two
seconds short**, reporting unknown-duration plays separately, and inspect
`reason`, `finished`, decoded and consumed PCM evidence before diagnosing a cause.
Wall-clock audible time is not proof every browser heard the source or that PCM
was complete; `short` and decoder `finished` are independent observations.

New playlist `play` history events (including under-30-second attempts), DJuke/
paid-ad completed-play checkpoints, playlist failed-playback `lastMedia`, and
DeVert impression/paid/free play receipts retain these diagnostics. Existing
history is not backfilled. DeVert's hashed music-ID cadence/deduplication lists
are counters, not a second per-play duration ledger; music evidence lives in
playlist play history. Existing paid/free advert accounting stays separate.

Source trace: `JukeLoopSession._collectReactions` in `discord-bot/jukeloop.js`,
`createDjukeRuntime` / `createDjukePlaybackJournal` in `discord-bot/djuke.js`, and
`createDevertQueueRuntime` in `discord-bot/devert-queue.js`. Current behavior,
**not changed by these diagnostics**:

- **Ordinary rotation / weekly tally:** at least 30 audible seconds still counts,
  even on incomplete EOF or `short: true`. Short is not a new exclusion, retry,
  refund, live-transition or long-form admission rule.
- **Legacy single-song DJuke:** fewer than 30 audible seconds returns the paid
  request to pending for the next eligible selection; this completion path does
  not itself set a retry delay. Failed media lookup uses the separate 60-second
  paid-fetch cooldown.
  At least 30 audible seconds can checkpoint/fulfill even when the stream did
  not finish or is diagnostically short. This differs from paid playlists; do
  not describe all paid music as requiring clean EOF.
- **Paid radio playlists:** incomplete or under-30-second playback retries the
  current song from the beginning, not an audio offset. Three retries follow the
  initial failed media attempt, with durable per-song counters and 5/10/20-second
  backoff; the fourth media failure invokes the existing version-specific
  undelivered suffix/fee refund. See [playlist recovery](DJUKE-PLAYLISTS.md).
- **Paid DeVert:** the queue adapter requires `finished === true` plus its existing
  one-second minimum. Incomplete playback stays pending and replays from the
  beginning. A deliberately capped advert can finish only with the existing
  120-second decoded/consumed-audio evidence; a timer alone is insufficient.
  [Paid advert removal/refund rules](DVERT-PAID-QUEUE.md) remain unchanged.
- **Scheduled handoff / controlled stop:** tagged interruptions release the
  reservation to pending rather than consuming playlist media retries. Restart
  restores an in-flight `playing` record as pending and replays the current
  recording from the beginning; already delivered playlist lanes are not
  restarted. No main-radio byte/time-offset resume exists. Personal Play's
  browser resume behavior is separate. Controlled `destroy()` releases the
  current paid request directly and need not emit a final completion event;
  missing completion evidence is not proof of delivery.
- **Charging / settlement:** retries do not purchase again or debit the buyer
  again. The original on-chain request reserves the payment; delivery records
  trigger existing fulfillment/settlement. A durable `played` checkpoint retries
  settlement without replay; a crash before evidence becomes durable can replay
  audio. This patch changes neither contract charging nor refund amounts.

Reuse: duration verification adapts the existing canonical-duration helpers
introduced for long-form radio (#352); completion and record writing remain in
the existing JukeLoop, playlist history and paid/advert journals. No new duration
probe, storage format, payment mechanism or cross-repository extraction is added.

These are local code/test findings, not a reconstruction of the Nov 14 source
duration, listener experience, or any particular payment transaction. The old
log lacks the metadata needed to determine how many seconds that incident
actually lost. Validate post-deploy logs separately after an approved deployment.

## Current implementation checkpoint

- Album application code now lives in `discord-bot/album-import.js`. It rechecks
  current title/filename and audio identity, preserves every existing entry,
  assigns stable album IDs and album membership, and creates zero-stat unminted
  radio tracks. It neither registers NFTs nor requests mints automatically.
- The current recovered Pinata checkpoint contains 266 tracks, including 253
  DJuke-eligible songs. All 253 eligible song IDs are enabled on-chain and match
  their exact audio CIDs. The older 77-track checkpoint is superseded.
- Opt-in startup application requires deployed code and
  `DBUSK_IMPORT_REVIEWED_ALBUMS=true`, a successful nonempty remote restore, and
  the authenticated outbound checkpoint mirror described below. The live
  instance restored the full checkpoint; its latest reviewed-plan run added 0,
  queued 0, skipped 190, and minted no NFTs. The previous
  `DBUSK_ALBUM_LOCAL_IPFS_API` option has been replaced: Render loopback is not
  the user's Mac. The media requires no additional uploads; Pinata state
  persistence creates a small JSON checkpoint, not another copy of the albums.
- Pinata publishes checkpoints as the primary copy and never waits for the
  community mirror. The exact serialized bytes are queued asynchronously for
  connected mirrors; offline/failed mirrors only log a deferred copy. The local
  pinner compares its CID to the shared CID before acknowledging. Radio saves
  continue while all community pinners are offline.
- The bridge's authenticated claim/ack endpoints use a dedicated shared secret,
  not Pinata credentials or a wallet key. Only the Mac client can retrieve pending
  checkpoint bytes. Kubo stays loopback-only. Acknowledgments trust the configured
  client to verify its recursive pins; they are not remote cryptographic storage
  proofs. Requests are bounded to 2 MiB checkpoints and two queued jobs, with
  timeouts. The job queue is in memory: restart interrupts pending mirror attempts;
  the shared Pinata checkpoint remains the primary copy. Automatic media uploads and
  other backup namespaces are not covered by this playlist-only bridge.
- End-to-end local rehearsal through the worker HTTP handler and real Kubo
  mirrored a 471,114-byte, 267-track checkpoint before mock publication. No real
  Pinata upload or live radio change occurred. See
  `docs/reports/checkpoint-mirror-rehearsal.json`.

- Latest duplicate policy: the user stopped remote NFT metadata requests and
  approved normalized song-title review instead. No additional NFT lookup is
  required for this album candidate report. Capitalization, media extensions,
  underscores and whitespace are normalized; recording numbers and other title
  content remain significant. This is a title heuristic, not proof of identical
  audio or a complete on-chain duplicate audit. Existing-title matches and local
  same-title collisions are held out rather than merged automatically.
- The saved 77-track playlist checkpoint and local inventories produced
  `docs/reports/album-import-title-review.json`: 331 byte-distinct recordings,
  270 with verified dual-pin coverage, 53 existing-title matches, and 25 local
  title-collision recordings. Counts overlap. Sixteen original album directory
  roots matched offline using raw leaves and their existing Finder metadata;
  those same roots are now recursively pinned locally with no Pinata uploads.
  AW did not match any tested profile and remains a directory-review blocker.
  `docs/reports/album-import-candidates.json` contains 190 unblocked, dual-pinned
  candidate recordings needing no uploads. Startup rechecks current titles and
  CIDs, applies album membership without changing existing history, and queues
  new songs for owner mint review. The separate Admin action also rechecks the
  plan and queues without minting. Set the startup flag to `false` to pause
  automatic retries.
  The broader Desktop folders remain in the review report, not automatically
  added to the original ENS import scope. No NFTs were minted by the latest
  reviewed-plan run.

- Album storage update: use `/Users/j/Desktop/DecentJukeboxAlbums` as the local
  source, leaving originals unchanged. Inventory found 343 media files in 27
  folders, with 331 distinct byte hashes and 12 redundant exact copies. Total
  media is 8,659,219,756 bytes; unique media is 7,510,339,120 bytes.
- Pinata lists 222 top-level records, including the 17 ENS album directories.
  Its aggregate endpoint reports 18,518,411,642 bytes and a pin count of 22,811;
  that aggregate count is not comparable to the top-level file listing. Plan
  quota/headroom has not been verified. Do not blindly upload the entire folder.
- Offline SHA-256 and common UnixFS CID profiles verified 55 recordings already
  stored on Pinata (476,412,483 bytes), including 51 CID matches in the local
  playlist cache. Those 55 recordings were imported into local Kubo from the
  original files and recursively pinned at the exact existing Pinata CIDs.
  No new Pinata uploads, unpins, NFT mints or source modifications occurred.
- Local Kubo is reachable at `http://127.0.0.1:5001`. The 17 remote album-root
  directory listings timed out through Kubo. Remaining file matches inside those
  directories are unverified; lack of a file-level match does not authorize an
  upload. An upper bound of 7,033,926,637 unmatched bytes is not a new-upload
  estimate: it includes media that may already exist inside the pinned albums.
- Shared Pinata is the primary copy. The header's existing IPFS button opens a
  community pin dialog for local IPFS Desktop or the visitor's Pinata account.
  The visitor's Pinata key is used only in that browser session and never sent to
  the DBusk worker. Local Kubo pins are confirmed by listing recursive pins.
  Community copy availability is best effort and never blocks radio saves.
- `allocatePinnerRewards` calculates weighted shares from successful availability
  checks, with a minimum 20 checks, 90% availability and a recent check required.
  Pinner registrations, independent challenge verification and weekly disbursal
  are not implemented; rewards remain off, and pinning alone earns nothing yet.
- Detailed local storage audit and mirror journals are temporary files. The
  complete durable title-review and candidate reports remain under
  `docs/reports/`. AW's local folder still does not match the original Pinata root.
- Detailed generated audit and mirror checkpoint are currently at
  `/tmp/dbusk-album-pinata-audit.json` and
  `/tmp/dbusk-local-mirror-journal.json`; these are temporary diagnostic files.
  A complete import manifest still needs live NFT/playlist reconciliation and
  review of recordings with alternate encodings and expanded album scope.

- Archive caches, selection, detail links and coin placement distinguish
  chain/contract/token identities. DecentNFT v0.3 is the configured mint
  collection and v0.2 remains in `additionalNftContractAddresses`. Both archive and CLI/worker scans
  support additional collections. Worker scans retain v0.2 and accept optional
  `DECENT_NFT_ADDITIONAL_ADDRESSES` (comma-separated); every scan must succeed
  before playlist reconciliation. Existing playlist token IDs and statistics
  remain intact; `nftReferences` carries verified collection-qualified refs.
- Admin selected-song minting supports v0.3 with `nftBatchMintEnabled: true`.
  It prepares metadata, estimates gas, limits batches to 20 songs, uses one
  transaction and matches receipt events to metadata/recipients. It does not
  automatically rebroadcast after Discord reconciliation fails.
- DecentJukeBox v0.2 is deployed and its worker-signed EIP-712 gas quote is wired
  into the browser request path. The live prototype uses FIFO queue pricing,
  exact 90/8/2 routing and a bounded worker gas contribution. Keep the existing
  Fulfiller credentials prototype-only; rotate them and regrant roles before
  widening access.
- Song audio references cannot change under an existing DJuke song ID. Split
  edits affect future purchases only. Admin configuration does not prove artist
  consent. The fulfillment role trusts a designated worker; an on-chain playback
  identifier is replay protection, not cryptographic proof that audio played.
- Worker `GET /api/djuke` is implemented but returns unavailable without
  `DJUKE_CONTRACT_ADDRESS`. It reads a complete confirmed contract snapshot,
  checks canonical block identity, and maps only matching registered recordings.
  The current reader refuses queues exceeding 128 pending requests rather than
  presenting an incomplete price. Pagination must be implemented before activation
  so this operational bound does not undermine paid fulfillment.
- The durable playback journal is attached to the live radio and Pinata store.
  Its local Kubo mirror client must remain online for checkpoint acknowledgements;
  when the client is unavailable, journal writes can fail. The journal checkpoints
  before acquisition, retries after restart and synchronizes from confirmed
  contract state. No paid request was submitted during prototype verification.
- Read-only `discord-bot/album-audit.js` parses HTML and literal track manifests
  without executing player scripts, retains CID/path identities, links exact
  existing references and flags title-only matches for review. It is not a
  perceptual fingerprint audit and cannot equate file CIDs with directory paths.
  The live run found all 17 players but every player returned HTTP 429. No track
  inventory, media hash comparison or import has been completed.
- New parser dependencies are Cheerio and Acorn. npm audit reports nine
  advisories in the existing Discord/voice dependency tree (including one
  critical tar advisory); dependency remediation needs a separate scoped review.

Approved follow-up policies: paid DJuke plays count like free plays toward weekly
playback payouts, subject to the existing audible qualification checks. For
permanently unavailable media, the payer may choose a replacement recording.
Replacement is explicit consent, not automatic substitution. The contract
candidate now allows only the payer to select an enabled replacement, preserving
the paid amount and queue position and snapshotting the new artist split. Each
replacement increments a revision; fulfillment must match both song and revision,
including when a payer changes A to B and back to A. This protects against stale
playback settlement. The worker reads revisions, but journal revision recovery
and replacement UI are not integrated yet. The contract currently permits payer
replacement for any pending request; restricting the UI to unavailable content
requires verified availability state. No refunds or additional charges occur.

### Live performance calendar

The regular Friday lineup is 8:00–9:00 PM New York time for the Top 10 Hype
Hour, followed by the Live Performance Block from 9:00–10:00 PM; normal
rotation resumes at 10:00 PM. Both windows follow New York daylight-saving
time. Performers use the connected JukeLoop voice channel while the bot's music
player is stopped.

The weekly Top 10 finale occupies the final New York payroll hour: Sunday 11:00
PM through Monday 12:00 AM, with the boundary calculated by the payroll calendar
so daylight-saving transitions do not move payout weeks. It plays the current
week's net-vote chart, accepts votes through the cutoff, and yields to normal
rotation exactly at midnight. DJuke paid picks wait until the show ends.

The Discord bot now supports `/jukeloop live-add`, `/jukeloop live-list`, and
`/jukeloop live-cancel`. Adding or cancelling requires Manage Messages. Supply
ISO-8601 UTC timestamps ending in `Z`; events must start within 60 days, last no
more than four hours, and fit within the 100-event calendar limit. The event
calendar is stored as a separate versioned Pinata snapshot, not inside playlist
history. If the calendar cannot be restored, normal radio still starts but
scheduled live blocks remain inactive and calendar edits are disabled rather
than risking overwrite.

At the scheduled start, JukeLoop stops its own track player and remains connected
so performers can play in the same voice channel. Paid picks wait during the
block. At the end or after cancellation, scheduled music resumes. This first
slice does not record performances, create replays or DNfts, or add the live
performance payroll category. The DeVert planner and read-only confirmed Base
campaign reader now exist. Setting `DEVERT_CONTRACT_ADDRESS` exposes its
confirmed snapshot at `GET /api/devert` (`DEVERT_CONFIRMATIONS` defaults to 2);
without an address, the endpoint stays unavailable. The reader is read-only and
not connected to voice playback. Audible ad delivery still needs the contract
deployed, a scheduler-role signer, and a durable delivery journal before the
live bot can safely record impressions.

Browser retry of the user-confirmed ipfs.io URL returned a Cloudflare challenge
(HTTP 403) rather than player content. The user reports that the same gateway
plays the albums in their browser. This environment's automated-access failures
are not evidence of dead CIDs; use accessible player HTML/manifests from the
working browser session or another available gateway to complete the audit.

Before widening the prototype audience, rotate the worker key and Pinata token,
verify all three router balances, confirm journal persistence with the Mac mirror
client, and complete a controlled paid-play/fulfillment rehearsal. The radio
calendar is published and its live endpoint is verified. DeVert remains
undeployed; its candidate purchase/playback code is local and needs deployment,
separate scheduler secrets/roles, voice-service configuration and end-to-end
rehearsal before campaign payments are enabled.

## Preserve the existing system

- Keep Base DNft v0.2 at `0xe63EC9f8228720bAAC2fD528C0A6d06B3Dc5439B`.
- Existing balances, token IDs, metadata and royalties stay on that contract.
- A new contract cannot move those token identities. Do not burn or re-mint
  existing songs as a migration step.
- Before enabling a new address, make archive loading, mint reconciliation,
  duplicate detection and completion reporting support both collections.
- Identify tokens by chain ID, contract address and token ID, never token ID
  alone. Store album membership against canonical song identities.
- Keep free radio, voting and weekly accounting unchanged unless a specific
  policy change is approved. DJuke must be an optional priority lane, not a
  replacement radio. An empty or disabled priority lane uses normal rotation.

## DNft batch candidate

The separate local DecentMarket repository now contains an undeployed
`contracts/DecentNFT_v0.3.sol` candidate and `test/DecentNFT_v03.test.js`.
It inherits v0.2 and OpenZeppelin Multicall.

- `registerAndMintProductsBatch` registers and mints multiple new songs in one
  transaction, using actual registration return values rather than predicted
  token IDs. It supports different recipients, metadata and royalty settings.
- An invalid item rolls back the whole transaction. Existing role checks,
  supply caps and Product/Achievement lane checks still apply.
- The registering admin remains `creatorOf`, matching v0.2 provenance semantics.
  This is not a new recording-artist ownership model. Preserve artist identity
  separately; any change to creator semantics needs an explicit design.
- `multicall` batches existing mint, metadata and royalty-setting operations.
  Native payments are rejected. The audited v0.2 source has no payment receipt,
  sale, royalty payout or withdrawal functions; ERC-2981 reports royalty terms
  but does not collect or distribute royalties.
- Existing ERC-1155 batch transfers remain available. Transfers, edition
  minting and registration of new songs are different operations.
- Local batch suite: 8 tests passing, including contract-recipient rejection.
  Compilation has an SPDX warning; no license designation was added.
- This is not a security audit or proof that source matches deployed bytecode.
  Callback reentrancy review, production gas estimates, ABI export,
  dual-address integration and testnet rehearsal remain deployment gates.

## Album import

Only use `https://decentbusking.thejollylama.eth.limo/` and its current album
player links. Do not fetch songs from dead legacy JukeBox registry CIDs.

The catalog currently lists 17 Jones Drive Sessions albums: AA, AB, AC, AD,
AE, AG, AJ, AK, AL, AM, AQ, AR, AS, AT, AU, AV and AW.
The catalog is readable, but sampled player gateway requests returned HTTP
429. No complete song manifest or duplicate report has been verified yet.

Before importing, compare normalized audio CIDs and exact content hashes with
the live playlist and minted metadata from every supported DNft collection.
Directory CID plus filename is not necessarily the audio file's CID. Flag
possible re-encoded duplicates for review rather than treating different CIDs
as proof of different recordings. Keep alternate live performances distinct.
When a song already exists, add album membership to that song instead of a
second radio entry, mint request, vote history or payout identity.
Incomplete metadata or unavailable content must block automatic import.

## DJuke contract and policy gates

NFT-card Personal Listen is separate from radio admission. A 30-second preview
stays bounded even when the payment service is unavailable. Listen stops the
preview and any pending media load before catalog reads or wallet prompts, and
starts full local playback only after a successful Base purchase receipt.
Cancellation, missing handlers and unavailable/unregistered songs do not unlock
free playback. No artist-owner exception applies. The page and playlist-cart
imports must resolve to one cache-versioned personal-payment controller, not
independent instances with duplicate payment handlers.

Radio-excluded recordings may use their catalog-provided `djukeSongId` for
Personal Listen only after the enabled on-chain song's audio CID matches the
card. The contract quotes the price (normally 0.25 USDC; existing album pricing
still applies). This does not submit a public radio request. Artist metadata
or matching DJuke catalog names are preferred; raw wallet labels use the shared four-icon format and
resolve to ENS when available.

Published JollyJukeBox mappings distinguish Polygon v1.2 from Optimism
v1.2.4-v1.2.6. The v1.2.5 and v1.2.6 ABIs accept multiple album owners;
they do not expose retroactive artist editing or weighted share parameters.
ABI evidence alone does not establish actual distribution or refund behavior.
Verify the relevant Solidity sources before reusing those mechanisms.

Keep payment receipts and queue fulfillment separate from NFT ownership.
Queue requests must bind payment to the canonical song, resist replay, and
only become eligible after payment verification. Do not interrupt the current
song. The user's no-refund direction requires durable paid requests, restart
recovery, pre-payment availability checks and retries after playback failures.
Do not silently expire or discard paid requests, or equate a payment event with
completed playback. Escalating prices discourage long queues but do not
guarantee content availability or a fulfillment deadline.

Approved pricing (2026-10-10, supersedes the initial $1 price): the starting
price is 0.25 USDC and doubles for each eight pending paid requests. Count
the queue before adding the new request: 0-7 costs 0.25, 8-15 costs 0.50,
16-23 costs 1.00, 24-31 costs 2.00, and so on. As the pending count falls, so
does the next request price. Every price allocates 8% to the pinners fund,
2% to repo-dev, and 90% to the song's artist, including approved collaborators.
Verify the existing fund's on-chain identifier and deposit route before wiring
this allocation; do not substitute an assumed wallet address.

Native Base USDC is the approved payment asset. At its six decimals, the
starting price is 250,000 units: 20,000 for pinners, 5,000 for repo-dev, and
225,000 for the artist/collaborators. Keep fractional-cent splits exact. The payment contract
must compute the authoritative quote at acceptance and reject a price above
the user's approved maximum; a changed queue must never cause a surprise
charge. Client-side prices are informational, not transaction authority.

The local DJuke right-side drawer now shows the tier model, a queue display,
song selection and a shared-wallet connection control. It polls the gated
`GET /api/djuke` endpoint; the payment contract candidate is not deployed.
The response supplies ordered `requests` (unique `requestId`,
`trackId`, `title`, optional `artist`) and available `tracks` (`trackId`,
`title`). Unavailable or invalid responses clear the quote rather than showing
a false empty queue. The payment button remains disabled in all states.
No USDC approval, payment or queue submission is implemented or enabled.
Desktop/mobile browser checks use mocked queue and wallet state.

First-paid, first-played remains the proposed queue order. Paid plays count
toward weekly qualification; permanently unavailable recordings allow a
payer-chosen replacement. Collaborative shares also need consent and rules for
prospective versus retroactive changes. Replacement settlement details require
review before activating the no-refund payment model.

## Wallet handoff

### Album activation without a wallet

1. Deploy the reviewed bot code with `DBUSK_IMPORT_REVIEWED_ALBUMS=false`.
2. Configure a dedicated random `CHECKPOINT_MIRROR_SECRET` of at least 32 bytes
  privately in Render and the Mac's local bot environment. Do not paste secrets
  into chat or commit them. The Mac client needs `PUBLIC_WORKER_URL` and
  `IPFS_API_URL=http://127.0.0.1:5001`; it does not need Pinata or wallet keys.
3. Start IPFS Desktop, then run `npm run checkpoint-mirror -- --watch` in the
  local `discord-bot` directory. It polls over HTTPS every five seconds, imports
  only CID-verified playlist bytes, verifies the recursive pin and acknowledges
  it. It does not expose ports or modify Desktop source files.
  On the operator Mac it runs under launchd from a stable `main` checkout; see
  [operator mirror (launchd)](PINNER-NETWORK.md#operator-mirror-launchd).
4. Once the client can poll the deployed endpoints, set
  `DBUSK_IMPORT_REVIEWED_ALBUMS=true` and restart the bot. It waits up to 30
  seconds for the mirror client, rechecks current titles/artist attribution,
  mirrors the new checkpoint before publication and adopts it after success.
5. Check the `[album-import]` log and public radio playlist, then disable the
  import flag. Reruns are idempotent. Keep the Mac mirror running whenever
  protected playlist checkpoints must be saved; going offline blocks those
  writes. Existing persistence code may keep in-memory changes while remote
  saving is blocked, so an offline Mac is an operational durability risk.

No deployment or live activation has been performed by the local rehearsal.

No wallet action is needed for the remaining local implementation and tests.
After policy approval, integration checks and a testnet rehearsal, provide
the user with the network, constructor arguments, admin/royalty recipients,
estimated gas and verified artifacts before requesting deployment signing.
Treat DNft and DJuke deployments, role setup and the first reviewed batch mint
as separate explicit approvals. Never request private keys through chat.