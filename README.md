# DecentBusking

The standalone [DBusk widget](widget.html) follows the selected public HLS
broadcast, including complete songs and the producer's gong gaps. It shares the
main radio's timing helpers: playback stays at normal speed and catches up only
inside a known gong gap, never by seeking across music. Control-request failures
do not stop an already playing song. Copy `js/radio-broadcast.mjs` along with
the widget and `js/radio-client.mjs` when embedding without a bundler.

**Drop a track. Join the loop. Mint it when you’re ready.**

DecentBusking is a community listening room, a 3D timeline of music NFTs, and a Discord radio built around the people who make the music. Listen, explore the archive, tip a performer, or bring a track into JukeLoop.

**Community pinner rewards:** the header IPFS button offers enrollment and earnings
for admin-approved musicians and listeners with Discord-linked wallets. Independent
node-ownership and IPFS availability checks qualify weekly Base USDC shares;
closed-week awards enter owner-signed Payroll. The approved budget is 100% of the
unreserved closing pinner fund, not funds already owed. Pin clicks and shared
Pinata copies are not reward proofs. New pinners: start with the [Earn by pinning guide](wiki/Earn-by-Pinning.md).
See [node setup, terms and deployment](docs/PINNER-NETWORK.md) for the technical design.

Between tracks, the radio's waiting or up-next message uses the song-title ticker.
On mobile, compact votes are centered between Discord and the watchlist eyes;
compact audio controls sit between the hat and briefcase above the ad countdown.
These shared rows keep the footer small. Watchlist eyes mirror the Discord icon
on mobile only. Desktop keeps the radio player centered, Discord beside the hat,
and the watchlist button immediately after the vote count. The eyes save verified NFTs to your
watchlist; their accessible label describes the current save state. The next-ad
countdown is centered at the bottom on mobile and stays in the player on desktop.

Read the [Decent Busking whitepaper](WHITEPAPER.md) for the vision, current architecture, payment mechanics, artist-rights limits, and roadmap. Implemented features are separated from future plans.

**DBusker community guide (invited pilot):** a wallet-allowlisted AI companion
with an editable, steward-approved handoff. Its launcher stays hidden until a
connected Base wallet passes the separate service's invitation check; chat
still requires a wallet signature and explicit provider consent.
Its community-first guidance covers contribution/bounty onboarding, pinning
readiness, artist funds, DVert, DJuke/playlists, collaborations and the bunny
tutorials, backed by a searchable snapshot of eligible public repo text.
See [setup, review and privacy boundaries](docs/DBUSKER.md). Access is limited
to the private trial roster; it does not enroll anyone for community rewards.

**Found a problem?** [File a bug on GitHub](https://github.com/TheJollyLaMa/DecentBusking/issues/new?template=bug-report.yml).
If you have DBusker pilot access, ask for wording and use its **Report a bug on
GitHub** button to review/search locally before submitting yourself.
See the [reporter and maintainer walkthrough](docs/BUG_REPORTS.md).
File one issue per problem; maintainers, not reporters, approve reward labels.

## v1.0.0 Supporter release

Approved release terms: **100 editions at 100 Base USDC each**, with a 10%
ERC-2981 royalty signal to `thejollylama.eth` (not universally enforced).
Preparation archives and pins the exact release commit, runnable site, front/back
artwork and metadata. It does not mint, transfer stock, list or update ENS.
The steward reviews each wallet signature: mint to the resolved creator wallet,
then deposit/list in the existing shared escrow. Primary proceeds stay in that
owner-controlled escrow until withdrawn; the royalty recipient does not redirect
primary sales.

The target is `decentbusking.decentagency.eth`. Its Ethereum controller must sign
the fresh contenthash update and the result must serve the pinned site. About
keeps its explicit preparation state until verified Base purchase evidence exists.
[Issue #73](https://github.com/TheJollyLaMa/DecentBusking/issues/73) remains the
acceptance gate for mint, ownership/supply/royalties, purchase path and announcement.
The existing escrow's MetaMask/Blockaid false-positive review is pending; this
release neither claims clearance nor disables wallet warnings.

Reuse: the shared
[DecentHead product kit at `409fa9d`](https://github.com/TheJollyLaMa/DecentHead/tree/409fa9decd22715c94b827455bede7d43cc884dc)
binds quantity and six-decimal price across artwork, metadata, listing verification
and announcements. Matching Market studio and Office checkout support 100 USDC
without changing historical 10-USDC editions. This release uses current main's
integrated collaborator/tutorial work; the older dirty development checkout is
preserved separately, not copied over newer shipped functionality.

<p align="center">
  <a href="https://thejollylama.github.io/DecentBusking/"><img src="img/DBusker_in_Town_Square.jpeg" width="100%" alt="A DecentBusker performing in the town square" /></a>
</p>

## Come Listen

**BigNuten musician care (#324, local preview):** two unlabeled green/blue
chakra dots on the body open silent, one-minute guided practices: an expanding
breath circle (even 4/4 or longer-exhale 4/6, without holds), or a vocal wave
with humming, lip-trill and Aum/Om cues. A progress ring, active-time clock and
short prompts guide the practice; there is no generated audio or microphone use.
Reduced-motion settings keep the icons still while preserving the text cues.
Pause/resume and Finish & log replace manual minute entry. The minute stops
automatically but never saves until Finish & log is pressed. Closing the drawer,
returning to the body, switching drawers or hiding the page pauses the clock;
only active seconds are logged. Unfinished sessions remain in memory until
logged/discarded, a wallet change or page reload. Changing practices requires
finishing or explicitly discarding the current session.
Above the body, today's water count reads `0/8 glasses of water today`;
minus/plus flank the semicircle and remove/add one glass. Eight is the display
reference, not a storage cap. No millilitre conversion is implied.

Logging uses the already-connected wallet and saves directly to its public
Busking profile through `POST /api/creator/musician-care`. There is no separate
save checkbox or profile-connect flow. Each entry is wallet-signed (no
transaction/gas); the signature explains public IPFS history. Totals change
only after the existing profile checkpoint confirms. A failed save shows an
error and a retry for the same stable event ID, avoiding duplicate counting.
Undo retains a correction record so replayed adds cannot resurrect it. The
normal profile editor cannot overwrite activity. The Profile displays confirmed
all-time water/practice totals with "DecentBusking widget" provenance.

Each event retains its UTC timestamp, logged time zone and local date. Today's
view refreshes on reopen, focus and interaction; midnight does not erase
history. Changing wallets clears the old view and rejects stale loads/signatures.
An older/unavailable service shows an explicit unavailable state, not fake
saved totals. Deploy the compatible profile service before the panel.

Automatic cross-app linking and eventual separation of storage responsibilities
are deferred to [#418](https://github.com/TheJollyLaMa/DecentBusking/issues/418).
No BigNuten history is imported or synchronized by this implementation.

Reuse decision: adapt the existing right-side drawer and signed creator-profile
checkpoint service, rather than duplicate storage. Reviewed Canopy's leads and
[BigNuten's `createWaterIntakeStore`](https://github.com/TheJollyLaMa/BigNuten_Vanilla/blob/f33c4876b9d3ebf6380cc762b666d38e51036aac/js/waterIntake.js);
adapted its body/chakra geometry and SVG water arc from `index.html` and
`css/styles.css` at the same commit. Its recovery-backed browser fitness snapshot
is incompatible with Busking's public IPFS profile service; no full fitness
database is copied. Both now count glasses. The guided panels additionally
adapt `createBreathTimer`, `breathState` and the hold-free `sama`/`extended`
patterns from `js/breathwork.js`, plus the progress-ring presentation in
`js/breathPractice.js`/`index.html` at that same donor commit (Apache-2.0).
Busking adds compact vocal cues and uses its existing signed seconds-based
activity contract, not BigNuten's local session store or reward logic.
Artwork attribution and
licensing remain in [the notice](img/BigNuten.NOTICE.txt) and
[the license](img/BigNuten.LICENSE.txt), without a credit line in the panel.
Validate signatures, checkpoint/retry persistence, corrections, wallet isolation,
midnight rollover, guided phase timing, pause/visibility lifecycle and existing drawers with
`node --test test/creator-profiles.test.js test/live-recording-ui.test.js`,
plus desktop/mobile browser checks.

The **DJuke** drawer uses a chrome/platinum jukebox with an animated quarter,
music notes and a dim LCD equalizer driven by the shared live music spectrum.
DVert uses the same meter behind its prices and animates its tab icons in the
header. Meters rest without playback and stop when hidden or reduced motion is
enabled; no independent media sources or simulated music loops are created.
Its **i** button explains queue pricing, payment splits and worker-gas charges.
Connect through the page header; a disconnected **Queue Song** click shows the
wallet reminder without starting a transaction.

DJuke supports a profile-backed playlist draft and signed, immutable playlist library. Named playlists are 1–10 distinct songs at a flat 0.25 USDC/song; private playback never changes the existing creator-priced listen path. Radio checkout remains disabled until a compatible contract and batch-aware worker are separately reviewed and configured. See [playlist pricing, fees, signatures and rollout decisions](docs/DJUKE-PLAYLISTS.md).

**Top Jukebox Earners** ranks the top three artist/collaborator wallets by
all-time confirmed DJuke song-play payouts, with ENS or decorated wallet links
to Basescan. It reuses the checkpointed earnings index at
`GET /api/djuke/earners`, excluding album purchases, withdrawals, listener spending
and platform payouts. Unavailable/incomplete indexing is reported explicitly,
not shown as zero earnings. Deploy both the worker and site for this feature.
All DJuke decorative animations respect reduced-motion preferences.

**DMTv** excludes audio and known ads from the archive picker. Its tab moves
with Top 10, DJuke, and DVert; opening one of these drawers closes the others. Without
escrow configuration it provides a free browser-local rotation. With
escrow configuration, the drawer follows a shared video HLS stream with
its own queue and an ad break after ten videos. Main-radio requests instead
go through the existing DJuke/DVert scheduler and require a video already in
the main-radio playlist.

Buffered radio uses the HLS audio clock to synchronize queued video in the
browser. Keep the main-radio escrow lane and its catalog eligibility off
until playback and settlement have been verified in production.
If the HLS encoder fails, the worker replaces it after a short cooldown
and publishes a new stream URL. Listeners reconnect when that stream is
ready; they are not switched to a private or direct-room session.
The Hls.js player keeps a five-segment (about 20-second) live cushion so
brief delivery stalls do not immediately exhaust its audio buffer. Edge
uploads retry identical bytes up to three times, with a two-second limit
per attempt inside the existing eight-second total budget. Catch-up stays
inside gong padding; it never seeks across song audio. Native HLS buffering
remains browser-controlled.

The $2 DMTv and $3 main-radio prices reserve Base USDC on-chain. After
verified station playback the worker checkpoints its proof and settles $1
to the creator, then splits the remainder equally among Top 10, Playback,
IPFS Pinner, Repo Dev, and Live Performers. For terminal playback failures,
the worker checkpoints the refund and returns the full amount directly to
the payer. If the worker never resolves a request, the payer can still claim
the full amount after 24 hours, even while paused.
Save the lane and request number from the reservation receipt. New escrow
purchases do not use the legacy worker quote secret.

The [automatic-refund Base DMTv queue](https://basescan.org/address/0x82a21D2039C239d141a26Fa82999bFC2b295aba6)
was deployed paused with verified Base USDC and ArtFi router addresses. It
replaces the [original paused escrow](https://basescan.org/address/0x493148973Ba862CFa1709310c103BDa81dba71fC).
Before launch, verify all five funds and register canonical archive IDs
(`keccak256` of the NFT ID string) with the exact media URI hash and creator.
Grant the worker fulfiller access. Set `DMTV_ESCROW_ADDRESS` in the worker.
The site now points to the automatic-refund escrow. The initial paid catalog
includes “dMTv DBusker CanWeReallyPartyToday” and “Box of Dead Playing Rain
compressed”, verified as H.264/AAC through the production radio media endpoint
and registered for both lanes.

Songs with several owners are paid through a deterministic
[song split wallet](https://basescan.org/address/0x05D1151d75b4369343f983F5F0233bdcEc5ba84A)
that follows the DJuke split: the catalog sync points the video's escrow payee at
that wallet, and the worker calls `distribute` after each settled play. Set
`SONG_SPLIT_WALLET_FACTORY` and `SONG_SPLIT_WALLET_IMPLEMENTATION` in the worker;
without them, split videos have no payee and cannot be bought.

Set `DMTV_CATALOG_SYNC_ENABLED=true` and grant the escrow worker `CATALOG_ROLE`
to backfill paid registrations and keep them current. The worker reconciles
the same configured Base NFT collections used for DJuke mint reconciliation
after mint notifications and on a periodic fallback. That covers Discord and
briefcase uploads, and future video performance releases minted in those
collections. It verifies the on-chain creator and decodes a video frame
before adding the $2 lane. The $3 lane additionally requires H.264 MP4 with
audio and an eligible main-radio playlist entry with verified duration.
Ads and moderated recordings are excluded. Existing media/creator conflicts
and deliberately disabled entries are not overwritten. The open DMTv drawer
refreshes its archive once a minute.

Update the existing checkpoint mirror, use one writer per contract, and test the
shared stream with `DMTV_STATION_ENABLED`. Verify both lanes, refunds,
and settlement replay through a worker restart before enabling
`DMTV_ESCROW_PAYMENTS_ENABLED` and unpausing. Pause the contract as well as
disabling the worker flag when suspending purchases: the browser flag alone
cannot prevent direct on-chain reservations.

The $3 main-radio lane uses a Chrome verifier that runs inside the hosted
worker on Render. It plays the same public HLS audio and synchronized MP4 picture
as a listener. Only unique intervals with advancing audio, decoded video
frames and a shared program clock count. At 50% verified synchronized
playback, the worker journals fulfillment and settles; failure below 50%
returns the full $3. Audio-only completion never settles this lane.
The $2 DMTv station keeps its complete-publication requirement.

On Render, set `DMTV_RADIO_VERIFIER_IN_SERVICE=true` and a dedicated
`DMTV_VERIFIER_SECRET` (32+ bytes). The `npm install` postinstall step then
installs Chrome Headless Shell into `discord-bot/.dmtv-browsers/` (extracting any
missing Debian libraries without root), and the worker supervises
`dmtv-radio-verifier-client.js` as a restarted child process. It uses
`PUBLIC_WORKER_URL`, or Render's `RENDER_EXTERNAL_URL`. If Chrome fails to
install or launch, the verifier stays unready and paid radio-video starts stay
gated; the bot keeps running. To run it elsewhere instead, set
`DMTV_CHROME_EXECUTABLE` and run `npm run dmtv-radio-verifier` with
`PUBLIC_WORKER_URL` and `DMTV_VERIFIER_SECRET`. `CHECKPOINT_MIRROR_SECRET` is
accepted only until `DMTV_VERIFIER_SECRET` is set on the worker; likewise
`RADIO_DEPLOY_SECRET` replaces it for the radio pre-deploy hand-off.
The verifier process receives only its own secret, and the browser receives no
secrets or signing keys. It monitors only the
requested public play, not listener tabs. Set `DMTV_RADIO_VIDEO_ENABLED=true`
on the hosted worker only after the verifier has passed playback testing.
Verifier heartbeats expire after 12 seconds; missing verification prevents
new paid radio starts. Refund/settlement journals continue retrying when
new starts are gated. This code does not itself unpause escrow or enable
public checkout.
The **Top 10** title also has an **i** dialog explaining net votes, weekly prize
estimates and closeout, Friday Hype's opening chart, and playlist saves.
Voting with the radio thumbs-up/down buttons keeps the chart open. Confirmed
votes refresh its counts and rankings immediately; other listeners' votes are
picked up by the existing 15-second refresh while the panel is open.
While a song or advert plays, a dim live meter stays above the first visible
chart row, rising behind the panel's title and subtitle without covering their
controls, even when the playing song is ranked farther down the chart.
The upper-left meter button switches between frequency bars and the actual
time-domain waveform, using the radio's shared analyser. The filled waveform
uses reduced amplitude, averaged samples and rounded curves for a gentler look.
The meter rests without playback and stops for reduced motion.
While a main-radio advert plays, an unranked **Advert · Live Now** row shows its
per-play net votes and uses the same live bar/wave meter. The vote tooltip gives
up/down counts. It disappears on song handoff, has no playlist-save control,
and never participates in music rankings or prize calculations. Counts require
the matching worker update; older workers show unavailable rather than zero.

**First visit?** Follow the [newcomer walkthrough](docs/NEWCOMERS.md) for a click-by-click listener and artist route with screenshots.

The on-site **Follow the white rabbit** launcher appears front and center in the
main scene on mobile and desktop until the tour is dismissed or completed. An
incomplete tour automatically resumes on refresh at the furthest card reached,
including its playlist hop; going Back does not reduce saved progress. Viewing
every card completes the tour, so later refreshes keep it hidden. Progress and
completion are remembered in that browser, using local storage.
The playlist-only deep-link guide remembers its own furthest hop and completion
without marking the rest of onboarding complete.
The identical rabbit button remains
available in the DBusker About modal for replay. The Mercury symbol follows the white rabbit with
musical accessories and a small flying-money icon, while the rabbit mascot peeks
in and out of holes beside highlighted controls. Factual text explains each stop;
Mercury is a visual companion, not a narrator. This
read-only guided tour opens real drawers and ankh menus; it never triggers wallet,
vote, upload, purchase, or audio actions. Exit restores existing drawers and visible
briefcase drafts. The tutorial stays open while visitors click or keyboard-navigate
the highlighted site features on mobile and desktop. Outside clicks do not
dismiss it; **Escape**, **Close tutorial** (X), or **Leave tour** hide the card,
buttons, bunny, and center launcher until refresh. About remains available for
explicit replay, including after completion. A completed tour does not auto-open
even if the URL still contains `?tutorial=playlists`.
Active submissions, open dialogs, and VertLoop listening defer
the tour with an explanation. Keyboard navigation, focus return, narrow screens,
and reduced-motion preferences are supported.

The subheader's **Search Artist or Song** field searches the indexed music
catalog by artist or title. It shares its query with archive search; typing in
the subheader clears any archive artist selection so a new search covers all
artists. The archive retains its separate artist dropdown and result counts.
The header Top10 and Playback fund pills celebrate increases after the first
successful balance load. Changed digits roll upward with staggered,
ease-in/ease-out metallic-green reels; coins (under $1), dollar bills ($1 and up)
or cash bags (a newly indexed sponsor deposit of at least $100) converge from all
four screen edges over a roughly five-second celebration, with a bright green
pill glow, larger money particles and staggered 3.2-second digit rolls. Particle
counts scale with the balance increase, capped at
24 per pill. Initial loads, decreases, unavailable balances, budget/balance
display-mode changes and payroll-week changes do not celebrate. The accessible
label always reports the actual new total, not intermediate reel digits.
Everyone viewing the page can see these updates without connecting a wallet;
the existing visible-page refresh checks approximately every 15 seconds, not a
push subscription. Reduced-motion users see the updated total immediately with
a brief static green highlight instead of moving particles or rolling digits.
These are observed balance changes, not additional payment confirmations.
The Top 10 chart and header share the same exact-unit pot calculation: the
latest available fund balance minus older unpaid reservations, multiplied by
the current payroll fund share. Header fund refreshes also update an open chart
immediately, rather than waiting for its separate payroll estimate to catch up.
Unknown balances or mismatched payroll weeks leave prize estimates unavailable.
Long Top 10 song titles scroll only while their song is playing, on row hover,
or while a row control has keyboard focus. Other titles stay still. Scrolling
continues across chart refreshes; reduced-motion users see the full active title
wrapped instead.

The footer shows live net votes beside the thumbs: songs use the current New York
weekly chart total; adverts use votes for the current advert play. Totals refresh
with the radio poll and after a confirmed vote. Unavailable totals show a dash,
not a guessed zero.
The tilted block-style counter celebrates actual increases with floating music
notes and sinks toward a hole on decreases. Initial loads and track changes do
not trigger vote celebrations; reduced-motion preferences disable the effects.
Header menu coins accept clicks across their full coin area and support Enter
and Space. The warm orange-white neon title flickers briefly every 30 seconds;
the end symbols carry a travelling electric pulse. Both remain steady with
reduced motion enabled.

The footer uses a compact advert countdown: “next ad after this song”, “next ad
after next song”, or “next ad after N more songs”, without changing scheduling.
Footer NFT verification matches the exact IPFS media identity even when radio
playback uses a relay or preloaded blob URL. Lookup failures report verification
unavailability rather than implying the song has not been minted.

Open the [DecentBusking town square](https://thejollylama.github.io/DecentBusking/) and explore the 3D music timeline. Select a track in the archive to click **Preview** for a free 30-second taste or **Listen** to play the whole song, inspect its NFT details, and tip the artist. Connect MetaMask on Base when you want to send a tip.

The fox in the header shows the site's wallet connection: green means connected;
red means disconnected. With several browser wallets installed, click the fox
to choose one or disconnect. A single wallet still connects or disconnects in one click.
Disconnect clears the site's signer and stays disconnected through reloads in that
tab until you explicitly connect again. It does not lock your wallet, revoke its
extension permissions, transfer NFTs, or migrate your profile.

Profile editing provides **Link Discord**, **refresh link**, and **Unlink Discord**
using a free wallet signature and the existing five-minute `/creator-link` code.
Unlink removes the Discord association and its name/avatar fallback, cancels pending
codes, and preserves the wallet's other profile data. It does not sign out of Discord
itself or migrate NFTs, campaign eligibility, history, or royalty destinations.
Linking that Discord account to another wallet requires a fresh signature and code
confirmation after unlinking it from the old wallet.

The staged **Migrate wallets** panel is in **Profile → Edit profile → Changing
wallets?** Use **Switch account** in the panel to choose another installed wallet.
To switch accounts within the same wallet, use the wallet's account selector if
it does not support switching from the page. Migration requires both wallets, snapshots the tracked Base NFT inventory,
and prompts for one batch transaction per selected ERC-1155 collection. Unchecked
NFTs stay on the old wallet only after an explicit signed choice. Reopen the panel
from either wallet to resume; finish by relinking the original Discord account when
one was linked. Never enter a seed phrase or approve an unlimited token allowance.

The worker endpoint is off by default (`WALLET_MIGRATION_ENABLED`). Use it only in
staging until pending payees, campaign attribution and remaining wallet-bound
access paths are verified. On a single worker with a private persistent disk, initialize
the journal once with `node discord-bot/wallet-migration-store.js init <absolute-path> <deployment-id>`,
then configure `WALLET_MIGRATION_STORAGE_PATH` and `WALLET_MIGRATION_DEPLOYMENT` to match.
Use a unique journal per deployment and preserve it across restarts. Do not initialize a
replacement journal or import an IPFS checkpoint if the authoritative journal goes missing:
stop payout writes and reconcile against a trusted database backup before resuming.
Earlier staging signatures for history-only migration cannot authorize the expanded profile rights.
Use fresh approvals and a separate test journal for a rehearsal; never replace a live journal.
Before enabling the flow, configure `DBUSKER_PROFILE_IDENTITY_URL` on both services to the same trusted
worker identity endpoint, and `DBUSKER_MIGRATION_SERVICE_URL` on the worker to the DBusker service origin.
The deployment also needs the original live-booking and legacy DMTv journals, complete payroll and
promotion history, and a Base RPC able to read historical logs and pinned contract state. Missing evidence
is a hold, not an empty ledger. A release rehearsal must include real read-only evidence and a disposable
two-wallet run through the same worker, Pages and DBusker versions.

Both wallet approvals cover automatic profile and library linking once the worker
verifies direct ERC-1155 transfer events and destination balances at a finalized Base block.
The active wallet edits existing playlists under the original ID and attribution; saved copies
keep their revision. A historical profile address is not a second signer. App-managed referrals,
votes and claims preserve their ledger keys. Destination participation or access conflicts require
review instead of combining accounts. Identity is read-only and
updates while the panel is open. Contributor registry and DJuke split changes the
migrator cannot make show a light-blue **✓ Pending admin approval**. Once only those
remain (and Discord is relinked), the new wallet signs to hand off: the panel shows
"You're all set", then closes into **✨ For you** on the profile, where a card tracks
the pending items and turns ✅ when the worker puts the migration through.

The admin works the hand-off in **Payroll → ⇍⇒ Wallet migrations**, the collapsible
section below the pinners. A light-blue ⇍⇒ badge follows the left ankh → Payroll →
section trail while migrations wait (the public `GET /api/wallet-migration/queue`
returns only a count). Expanding the section signs a read-only admin request; each
waiting item offers **Update split** (DJuke `configureSong` with the old wallet's
share moved to the new wallet), **Edit registry ↗** for `contributor-accounts.json`,
or a signed **Keep on old**. The worker completes the migration automatically once
finalized Base data shows every item resolved.

Linking history alone does not redirect any payouts. The old wallet approves the payout destination at the start; the new
wallet signs to finish after the worker rechecks the checklist, and payout routing
switches only when the migration completes. Only new preparations
for approved DecentBusking campaign wallet payouts then use the new destination.
A reward that was ever prepared keeps its pinned destination and work reference,
even after a preparation is released or a transaction reverts. Published payroll allocations,
old advertising refunds, queued video reservations and booked-performer escrow retain
their original recipient and proof. New direct DMTv quotes follow the signed profile link, not an
address supplied in NFT metadata; existing video registrations that still name the old wallet
need a catalog-role update. Multi-artist video payees still come from the song split.
Song tips follow a completed migration too: the worker's song catalog and chain-read share links
show the new wallet as the tip wallet and in song splits, and tips sent there verify. The hat
checks cached recording recipients on opening and again before sending. If the migration
service is unavailable, recording tips stop rather than using the minted address. Reopen the
hat if the destination changed. The original artist credit stays in the mint record.
After the signed library handoff, the new wallet can request artwork updates and
edit its credited audio in Studio. Holding an edition or receiving tips does not grant
artist access. Collection administrators keep their separate role.

For tracked editions, the worker checks the Base resale royalty separately from
the ERC-1155 transfer. If the old wallet receives a royalty, **Update royalty**
in the admin queue changes just that token's receiver at the original rate.
Completion waits for the matching finalized royalty. Earlier completed checklists
are historical snapshots, not proof of a resale royalty update.
Credits already
assigned by a legacy on-chain contract may only be claimable by the old wallet;
do not report them as migrated or replay a payment. On-chain roles need their own
authorized changes. Wallet links are exposed by the worker's individual wallet lookup; do not
use this flow if the wallet link must remain private.

The site radio streams and preloads recordings through the worker's public `GET /api/radio/media?cid=…` endpoint, which only serves recordings known to the radio playlist. The worker uses its dedicated IPFS gateway (or the original Discord upload) without sharing gateway credentials with browsers, and forwards HTTP ranges for seeking. The configured public gateway remains a browser fallback. Deploy both the worker and site when updating this route.

The portable radio scopes asynchronous `play()` results to each loaded recording.
A delayed rejection from replaced media cannot pause or clear the next track.

The site distinguishes explicit decoder failures from gateway/network failures.
Unsupported recordings are not automatically retried during the same radio play;
decoder diagnostics stay in the console rather than displaying a listener warning,
and the player attempts the next song normally. Temporary media-load failures try the fallback gateway, then
retry the play after at least 15 and 30 seconds (three attempts total).
Load diagnostics include the URL and browser media error in the console. This
does not transcode recordings: the worker currently serves their original codec,
which some embedded browsers cannot decode even when the file is available.

On mobile (up to 600px), camera buttons are hidden; use the 3D scene's touch
gestures to orbit, pinch to zoom, and pan with two fingers. Timeline navigation
remains available, and desktop camera buttons are unchanged.
The mobile timeline uses a single row, side tabs are shortened, and drawers
keep only a small clearance above the measured footer. Empty footer action and
watchlist-status rows do not reserve space.

Join [DecentBusking on Discord](https://discord.gg/SCtcBggHPa), head to **#DecentJukebox**, and tune in to the **JukeLoop** voice channel. The radio rotates community uploads; listeners can react 👍 or 👎. The bot tracks cumulative votes and plays, and the ratings influence future rotation.

Open the **Top 10** pull-tab on the upper-left to see this New York week's most-voted songs and their current USDC prize estimates. Each song holds its own prize place, even when one artist has several winning songs. First place receives half the weekly pot, each subsequent place receives half the remaining pot, and the last payable place receives the remainder. Every payable prize must exceed $0.10; a smaller pot supports fewer payable places. A song without a linked artist wallet by Monday midnight forfeits its assigned prize without redistributing it; the amount stays in the Top10 fund for the next week. The chart greys out that prize and warns the musician to register a wallet ASAP. Estimates change with votes and confirmed funding, then freeze at Monday midnight in America/New_York. Payments still require owner approval.

The **Top10 fund** and **Playback fund** buttons open the current prize pool, pending estimates, confirmed activity, and weekly payout archive. The small **i** beside each fund panel title explains pending and frozen payments. DVert funding entries include the purchaser's ENS name or wallet, recovered from the confirmed campaign purchase event. Wallet labels fall back to maintainer-registered names in `contributor-accounts.json` when no verified ENS name is available; contract sources, including the DVert paid queue, link to their named BaseScan code pages. The pool uses the latest fund balance with the weekly reservation and allocation policy, rather than replacing it with an older weekly balance snapshot. Deploy both the site and worker for these purchaser details.

Friday's **Top 10 Hype Hour** (8-9 p.m. America/New_York by default) plays a checkpointed opening chart from its lowest place toward opening #1. Votes keep changing the live chart, not that show's play order. The festival sidepanel pops out when the hour starts (it can be minimized while the countdown keeps playing), the radio player shows **Listening to Top 10 Friday Night Hype**, the panel's **i** button explains the program, labels opening and live ranks separately, and offers **+** buttons to save verified songs to your personal playlist (your wallet-backed profile watchlist). During Hype only, the expanded panel can cover the header/footer: desktop places the scrollable chart beside the festival poster, while mobile stacks them with room for at least four to five songs on typical phone screens. Outside Hype, the regular drawer size and header/footer clearance are unchanged. Signing a watchlist save is not a purchase. Early finishes use labelled encores of the same opening selection; the scheduled handoff still takes priority at 9 p.m., even if the countdown is unfinished.

### Announcing a radio hour to Discord (owner only)

**Left ankh → ⚸ 🗓️ Admin DCal ⨘ 🜐** opens the standalone calendar directly, not
the Admin panel. The calendar retains owner-wallet and contract-role checks;
the right-ankh schedule remains the public view. Select a radio preset and drag
the single radio button to a time; clicks and moves open centered decision
dialogs before saving. Active weekly hours remain on the public calendar.
Choose a campaign preset (including reusable saved campaigns or **Custom**) and
click the campaign control's selected title to choose, then drag that same text onto a day. Browsing campaigns is unsigned;
protected writes and payments still use the existing authorization controls.
**🎤 Live Performance** opens the existing invitation/escrow workflow, not a
second booking system. See [Admin DCal](docs/ADMIN-DCAL.md) for cancellation
impacts, subscriptions and verification limits. Set the budget, per-musician
breakdown, vote count and named referrers there. **Run Campaign** funds
`dbusk-referrals` if needed, signs once, and places a continuous bar across the
week. Campaigns can run in USDC or ETH, with a ≈ USD estimate shown for ETH, and
can add 🎁 gifts for participation, completion or the top referrer.
Earned 🎖 Supporter tokens appear in the Payroll panel's **Supporter tokens
owed** list and are sent directly from the admin wallet.
At the bottom of Payroll, **Community Pinner Rewards** shows each pinner's
ENS/profile, weekly checks, estimated share and paid/owed totals; the fund bar
separates available from reserved USDC. It refreshes when Payroll opens.
Invited referrers see a live invite card in their profile's **✨ For you**
inbox. See
[docs/PROMOTIONS.md](docs/PROMOTIONS.md#running-a-referral-campaign-from-the-calendar).

**Right ankh → ☿🗓️ DCal ⨘ 🜐** opens the DecentCalendar widget customized for DecentBusking, a read-only weekly/monthly
calendar with a month picker for past dates. Published radio hours and campaigns
are readable without a wallet. Your connected wallet adds its own invitations,
soundchecks/shows, referral involvement, indexed payroll/music/tip receipts and
DVert campaign terms. **◈ For you** marks personal entries; **✦** marks an
available next step. Select an event to open its detail modal with evidence and the existing Profile acceptance/payment,
performer-room, campaign or DVert portal. There are no public edit, drag, cancel,
programming or admin controls—even for the owner wallet. Browsing never signs or
moves funds; explicit actions in the destination portal keep their existing terms.

The centered NY clock stays anchored to the scheduling timezone. The title's
information button offers New York only, your timezone only, or either as the
main calendar timezone with the other in parentheses. Calendar days and slots
follow the selected main timezone; UTC events are never rescheduled. Wallet
labels reuse verified ENS resolution and the four breathing ETH/ENS icons.
Overlay checkboxes hide or show public shows, personal invitations, promotions,
adverts and receipts. Same-kind entries are grouped per calendar day and wallet,
including overlapping campaigns; their popup retains each original event, amount,
status and proof.
The subscription and copy icons retain the existing public ICS feed.

An ended schedule is not labelled completed or paid. Past dates show recorded
entries, never projections of today's rules. Empty old months do
not establish complete historical coverage. The schedule currently retains
limited dated events, the earnings index covers its configured contracts/blocks,
and each configured tip router supplies only its newest 25 incoming receipts
(older pages remain in Profile). Outgoing wallet activity and arbitrary contract
history are not exhaustively indexed here. Failed/restoring sources are marked
unavailable/partial in the information panel, with a compact visible warning,
not silently treated as successful empty results.

**Storage:** this UI makes read-only projections. Payroll/music/tip events use
existing Base contract-log/receipt provenance, and DVert terms use its contract
snapshot. Live fees and NFT gifts show separate indexed proof/status; promises,
pending verification, escrow funding and payment received are not equivalent.
Radio schedules, invitations and promotion ledgers/checkpoints are off-chain
(including IPFS), **not on-chain calendar storage**. No calendar contract is
deployed or written by this change. Literal new on-chain calendar persistence
requires an explicitly approved contract/authority/migration design before a
future deployment; no new authority, transaction or fund movement is implied.

Implementation boundary: `js/dbusk-calendar-core.mjs` projects allowlisted event
records (`id`, UTC interval, audience/owner, type/status, provenance, details,
proofs and portal). `dbusk-calendar-store.mjs` supplies bounded concurrent indexed
reads with abort/generation and wallet guards; `dbusk-calendar.mjs` renders the
public/personal overlay. Future repo-dev/pinning campaigns need real sources
before adding adapters; none are fabricated. This is Busking-first, not a claimed
completed reusable DecentCalendar extraction.

Reuse decision: adapted Busking `radio-calendar.mjs` (`radioCalendarOccurrences`,
NY time conversion) and `radio-programming-calendar.mjs` (`programmingWeek` /
continuous-bar layout) at `3230c38`, plus the existing `performerRoomUrl`,
`formatLiveAsset`, earnings and tip indexes. DecentCalendar
`decent-calendar-vanilla/js/calendar-layers.js:createLayerStore` at `08e60c4`
(Apache-2.0) provided generation/partial-state prior art, not a bundled dependency:
its Base appointment registry, global FullCalendar and wallet hooks differ.
The DCal presentation refresh also reuses Busking's `wallet-label.mjs:renderWallet`
and `ens-client.mjs:lookupEnsName`; no donor source is copied or new dependency
introduced. DecentCalendar's `calendar.js` event-click/booking modals at
`08e60c4` were inspected as prior art, not integrated.
Scope checked: Canopy's curated DecentCalendar lead, the receiving sources and
relevant local worktrees; no finished public weekly/monthly widget was found
within those checks. Admin rendering/actions remain in their existing overlay.

First-time voters, uploaders and Discord uploaders are asked once, skippably,
**👽 Who brought you here?** The answer is a public, one-per-wallet inviter
record, shown as a subtle **🛸 via …** pill on the profile banner. Saving it
opens **What happens next** — a live checklist (inviter saved ✓ → song → votes →
claim filed → admin review/approved → paid on Base) that also lives on Profile → For you.
Campaign cards leave For you once everything owed is paid (after a 7-day **✅ Paid**
celebration) and live on in Profile → **🏅 Campaign history**; owners see totals,
fund bars and conversion funnels in **Payroll → 🏅 Campaign history**.
Claims awaiting the owner light a purple badge trail from the left ankh to
**Payroll → 🎟 Campaign payouts**, just below referral fund matches. Each claim
is one card: inviter → musician (avatar, ENS, wallet last four), campaign and
terms, ✅ proof chips (inviter record, minted song, votes, deadline), a
Review → Approved → Paid stepper and one Pay button per payout line on Base.
The calendar's **💸 Payouts** pill jumps there. Once a musician's claim is filed,
later uploads skip referral re-attribution, so there is nothing extra to sign. See
[docs/PROMOTIONS.md](docs/PROMOTIONS.md#who-brought-you-here-inviters).

**🪪 Wallet-tagged votes.** With a wallet connected, one free signature (valid
7 days) tags every radio 👍/👎 with that wallet, so campaign members' votes
count automatically. Without a wallet, votes stay anonymous. See
[docs/PROMOTIONS.md](docs/PROMOTIONS.md#wallet-tagged-radio-votes).

Open **Left ankh → Radio Programming**, refresh the shared calendar, and check one
**dated occurrence** under **Promote a radio-hour occurrence**. This covers Top10,
live blocks, other playlist hours, and one-off shows; selecting a recurring show
never promotes its entire series. Checking/unchecking only selects — it never
posts. Edit the reason to tune in, select mention targets, click **Preview
announcement**, then **Confirm — send to Discord** and sign with the owner wallet.

The preview names the server-configured destination (default **#themessagebox**,
`943117480883265539`) and includes New York date/time, Discord-localized times,
and website/voice listening links. **@everyone is selected by default**; uncheck
it and select mentionable guild roles (such as JukeboxHero), or uncheck everything
for no mentions. Operators can change the default with `ANNOUNCE_DEFAULT_MENTION`.
After delivery the panel shows the Discord message link and last-announced time.
Retries do not create a second post; a deliberate repeat requires checking
**Intentionally re-announce** and making a new preview/confirmation.

Schedule changes, cancellations, ended/removed occurrences, missing permissions,
and storage/Discord failures are rejected visibly. Refresh and preview/reconfirm
changed events. An uncertain delivery is reconciled rather than blindly resent;
see [bot operator instructions](discord-bot/README.md#manual-calendar-announcements).
Public calendars have no promotion controls. This does not change playback or
start-of-show announcements, create Discord Scheduled Events, or send reminders.

### Cancelling a live slot

Use **Left ankh → Radio Programming** with the authorized owner wallet for
existing cancellation/edit actions; the right-ankh public calendar has no
cancellation controls. Cancel only the dated occurrence with a public reason.
Future recurring Fridays remain unchanged. The shared worker persists
cancellations across restarts; the public calendar refreshes at most every five
minutes while open and visible (or via Refresh). Cancellation does not approve,
refund, or settle performer payments.

Listeners can select a future public radio event for its **🔔 reminder** links.
Apple/Outlook `.ics` downloads include a 15-minute display alarm.
Google Calendar opens a prefilled event; select a 15-minute notification before
saving (Google's event-template URL does not set notification preferences).
Save into an account synced across devices; imported individual events do not
receive later schedule updates.

**Sync the community radio calendar** exposes the public
`GET /api/radio/calendar.ics` subscription for Google, Apple and Outlook.
The feed includes weekly shows and live bookings for the next 90 days plus
seven days of recent occurrences. It uses stable occurrence UIDs, UTC timestamps
calculated from New York wall-clock times (including DST), cancellation status
and 15-minute alarms. Calendar clients control refresh frequency and whether
subscription alarms are enabled; updates are not instant. During calendar
restore the endpoint returns 503 rather than an incomplete feed that could
remove subscribers' events. No wallet, notification permission or personal
calendar credentials are needed by DecentBusking.

Cancelled live slots leave automated radio running. After Friday Hype, or when starting in a cancelled live slot, the radio tries an eligible advert before returning to music, subject to existing campaign capacity, availability, and paid-request priority. Never-played campaigns get preference in ordinary main-radio advert selection; paid priority boosts remain ahead of that preference.

**DVert campaigns cost $5 USDC for one week.** To run an ended advert again, open **My Ads**, select the minted ad, check its name under **Run Campaign**, choose weeks, and press **Purchase Campaign**. The upload draft in **Submit Ad** is separate; you do not need to upload or mint the advert again. Checkout displays selection, network, availability, and payment progress messages. Optional priority payments do not buy or extend a campaign. A **queue bump** starts at $1 USDC, doubling every seven pending requests, and moves an active approved advert to the next normal advert break. **Play after this song** costs **2x that queue price** for an extra break. Immediate requests take priority over bumps, FIFO is preserved within each tier, and both defer during protected shows. Payments remain reserved until naturally completed playback; removed unplayed requests have payer-claimed full refunds. Checkout pauses when the required local checkpoint mirror or main radio is offline; existing payments remain queued and retry when service returns. The next-ad notice identifies paid requests and any delay. The replacement two-tier contract is deployed and source verified; a real $2 immediate request was recovered, played and settled into all four funds on 2026-10-19. Deploy the updated worker and static site together for availability gating and paid notices. See the [paid advert queue policy and deployment checklist](docs/DVERT-PAID-QUEUE.md).

### Songs Awaiting Your Vote — one-off playlist hours

The owner can schedule **Songs Awaiting Your Vote** in **Left ankh → Radio Programming**:
choose **Playlist show**, keep the reusable **Songs Awaiting Your Vote — no votes ever**
definition, enter the title and New York start/end dates, review the rule/count/duration
preview, then **Schedule event** and authorize the calendar update with the owner wallet.
For tonight, **Thursday October 22, 2026**, use **2026-10-22 21:00 → 22:00**
(America/New_York; stored as **2026-10-23 01:00Z → 02:00Z**). This is a one-off,
not a change to Friday's weekly shows. See [tonight's runbook](docs/DJUKE-ROLLOUT.md#tonights-songs-awaiting-your-vote-runbook).

Only eligible music with known all-time human **0 up AND 0 down** is selected,
including site and Discord votes; 1 up/1 down, adverts and unapproved submissions
are excluded. The full catalog is snapshotted and shuffled when the hour begins.
Songs voted on before their turn are skipped; songs already playing finish.
The order/progress survives restart. Empty/exhausted pools use normal rotation.
Live/Top10 take precedence. Paid DJuke requests wait until the hour ends;
ordinary DeVert breaks continue. Both the site and Discord invite **up OR down** votes.

## Bring A Track

**New here? Start with one song.** Post audio or MP4 in [#DecentJukebox](https://discord.gg/SCtcBggHPa), or click the guitar case on the site. Discord decides what you can post based on your account and server; DBusker pins audio/MP4 attachments up to 20 MB. The site accepts files up to 50 MB, or an existing IPFS file CID for larger media. You do not need a Pinata account.

After a Discord upload is pinned, the bot replies with a **Request NFT** button. Click it to provide your Base artist wallet and optional artwork; submitting the private form automatically adds the request to the owner mint queue. For the site guitar case, connect your artist wallet, enter the track details, and submit. Neither flow mints automatically; the owner reviews and approves requests.

The site's creator briefcase is a three-part flow: drop audio/MP4 video (or paste
a pinned file CID), add title/artist and optional artwork, then review earning
wallets. Local media is detected from its content and previewed without
autoplay; there is no manual format selector or MP3 fallback for unknown files.
Pinned media uses `GET /api/ipfs/media-type?cid=...`, which normalizes the CID
and reads bounded 64 KiB header/tail samples rather than downloading the whole
file. The worker uses its discovered authenticated Pinata gateway (keeping the
access token server-side), with public Pinata and ipfs.io fallbacks and an
eight-second timeout per probe within a shared 30-second budget. Gateway failures
are shown explicitly; a failed probe does not mean the file needs uploading again.
Artwork accepts an image upload
or a file CID independently of the main media source.

Check **This is a DVert advertisement** for ad submissions. Approval marks the
NFT and recording as an advert, excluded from ordinary music rotation, music
Top 10 and DJuke song registration. Advertisers still book and fund airtime
through DVert separately; this checkbox does not create a paid campaign.

Main-radio adverts play for at most 120 seconds of content, not until the
original file ends. Short adverts finish early. Both the worker's audio stream
and the website player enforce the limit. The site plays a three-second TV-snow
and radio-tuning transition before and after each advert, outside that content
limit, then starts the next queued song from its beginning. Tuning audio follows
the radio mute/volume controls; reduced-motion mode replaces moving snow with a
static panel. The snow asset is adapted from the steward-supplied screen
recording, with generated tuning audio rather than the recording's audio.

For songs, add up to nine collaborator wallets alongside the artist. Adding or
removing a collaborator defaults the shares to an even split (10000 basis
points, with deterministic rounding); each share can be edited to two decimal
places and the total must be exactly 100%. Duplicate/zero wallets and zero
shares are rejected. These are **DJuke creator-earnings shares only**, not
ownership of a wallet or multiple NFT recipients. The artist still receives
the NFT, ERC-2981 royalties and weekly radio prizes; direct tips still go to
the specified tip wallet. Shares are signed by the submitter, checked server
side, checkpointed with the request, shown during owner approval and included
in minted metadata. DJuke registration and its manifest use the approved
shares; existing registered/requested on-chain splits are never silently
rewritten. A conflicting registration logs an explicit admin-review warning.
Resubmitting the same recording with changed shares or advert classification
requires owner review instead of silently returning the old settings.

### Editing collaborators on an existing song

Open a song card and choose **Add collaborator / split payments**, or open
**Profile → My songs**, search for a song, and choose the pie-chart edit icon
beside its title. Both paths open the same editor, labeled with the song title,
NFT token (when available), and DJuke song ID. The song editor is separate from
album creation; no album is needed to add a collaborator.

Each registered song row reads its current DJuke split on Base and shows a compact,
interactive pie; unavailable or mismatched chain data is not guessed. The pencil
opens the editor. Review adds a proposed-split pie beneath the collaborator
fields. Confirm signs the request and sends it to the admin queue without asking
other payees to approve. The queue compares current and proposed splits with
compact pies and BaseScan/ENS details on hover.

Total earnings, Song collaborators & payments, and Albums & default payments
use the same compact profile dropdowns as My songs, with padded content when
expanded. Selecting a song opens its collaborator dropdown automatically.

The poster links directly to `?tutorial=splits`, a seven-card white-rabbit
walkthrough of standalone-song collaborator edits. It opens the actual Profile
modal, My songs dropdown, song editor, request status and Admin NFT Requests
panel, with the bunny and spotlight beside each subject. Loaded song settings
are preserved; when no song or request is loaded, disabled, labeled examples
use the existing editor and request markup in place. Panel controls are inert
during the walkthrough; no wallet connection, signature, proposal, purchase or
payment change is triggered. Leaving restores panel visibility, dropdown state,
scroll and interactivity, and removes all examples. Its progress and completion are
independent of the general and playlist tours. Leave hides it until refresh;
an incomplete linked guide resumes its furthest card, even if the general tour
is complete. A completed linked guide stays hidden until explicitly replayed
using **About → Collaborators & payments guide**.

If older NFT metadata lacks a DJuke song ID, the editor matches the recording's
exact IPFS CID against the configured deployment's public DJuke catalog, then
checks the recording and current splits on-chain. Missing, ambiguous, mismatched,
or unavailable registrations produce an explicit error rather than a guessed
song or an editable empty split. The app targets the deployed v0.5.
Opening an editor alone does not mean approvals or payments have changed.

The header reuses DecentHead's compatible menu/wallet components at MIT-licensed
commit `7baa1c8c47ee33a2162b4dbd4570a14108a24d53`, rather than tracking mutable
`main`. App-specific menu controls and the shared app wallet state remain local.
This release builds on production commit `be3fb9b`, preserving its existing
`purchaseDjukeSong` in `js/djuke-payment.mjs`, live-show and playlist flows.
Approval persistence reuses `createPinataStateStore`; no shared package or new
contract is required for standalone-song edits on v0.5. Album migration and
inheritance changes below remain gated on the undeployed v0.6 candidate.

Split proposals preflight `GET /api/creator/split-status` against the configured
chain and contract before requesting a wallet signature. Song split requests
from the NFT creator or a current payee go straight to the owner's Admin queue;
other payees do not sign. Album and migration proposals still need every
current payee's gasless approval through the `?splitProposal=…` link. The owner
rechecks expiry and the live split before applying `configureSong`; reconciliation
requires a confirmed on-chain result. Proposals persist in a dedicated Pinata
checkpoint and expire after seven days.

Release order: deploy the matching worker, verify `/api/creator/split-status`,
then use the matching published frontend. Production authenticated APIs do not
allow arbitrary localhost origins; use the public app for real signatures.

The editor shows the current split as a pie chart. Hover or focus a slice to
open its ENS or wallet label and BaseScan link. Enter wallet/ENS, role, and
percentage in each row; the total must be exactly 100%, with 1–16 distinct
nonzero wallets. Choose **Review** to resolve names and show the proposed split.
Editing any row invalidates that review. **Confirm** requests a gasless
signature only after checking that the matching approval service is available.
The request then shows only the proposed chart and its status (⏳ with admin,
✅ live, ✖ declined). The admin applies the song change on-chain; creating a
request does not change payments. Once live, split shares cover DJuke playback
purchases, weekly radio playback payroll, Top 10 song prizes and recording tips.
Weekly payroll receipts (schema 6) freeze each song's split when the week closes,
so a later change never rewrites a closed week. Shared-song tips use the
`tipSplitRouterAddress` contract (DecentBuskingTipRouter v0.2), which forwards
every owner's share in the same transaction and holds no funds; the worker
reads it with `TIP_SPLIT_ROUTER_ADDRESS` and `TIP_SPLIT_START_BLOCK`. Until that
address is configured, tips on shared songs stay disabled rather than paying one
wallet. Live performance tips still pay the booked performer in ETH. Credits
and these shares affect DJuke artist payouts, not NFT ownership or ERC-2981
royalties.

Recording tips can also be sent through v0.2 with the tip modal's asset
picker (Ξ ETH, $ USDC, 🎁 NFT gift). USDC tips split by the same owner shares;
the tipper approves the exact amount and the router forwards it in one
transaction. The router owner can allow or remove ERC-20 tokens with
`setTokenAllowed`; only Base USDC is allowed at launch, and further tokens such
as OMMM are added once they exist on Base. NFT gifts send up to 32 ERC-721 or
ERC-1155 tokens in one transaction, each to a chosen owner or to every owner
(ERC-1155 only). ERC-721 gifts use a per-token approval, and ERC-1155 gifts use
a collection approval. The worker ledger records ETH, token and NFT events from
v0.2, and the Profile tip ledger shows USDC totals and gifts beside ETH. As a
prototype safeguard, the router owner can recover tokens or NFTs sent to the
contract by mistake.

The v0.6 candidate treats an untouched single-payee song as using the album
default when it joins an album, after that payee approves migration. Existing
multi-payee or explicitly configured song splits stay custom, even if their
percentages happen to match the album default. New default changes update only
inheriting songs, with current album-payee approvals. A song-specific update on
v0.6 makes an album track custom; v0.5 cannot do that without removing album
membership. Whole-album artist proceeds on v0.6 are divided equally by track
(the last track receives the integer rounding remainder), then distributed
using each track's current split. Requests already purchased retain their
on-chain payment snapshot.

This UI/worker work and v0.6 remain uncommitted release candidates. Deploy the
matching worker routes and coordinate the app's contract address/version before
attempting paid end-to-end validation. Do not point this interface at v0.5 and
expect v0.6 album inheritance behavior.

Deploy the updated worker before publishing the redesigned briefcase: it needs
the media-detection endpoint and signature support for creator splits.

Artwork is optional. Attach PNG, JPEG, WebP, or GIF up to 10 MB, enter an IPFS image CID for a larger image, or leave it blank to use your Discord profile image. The owner reviews the request and mints approved NFTs directly to the artist wallet.

For Discord NFT requests, including `/jukebox submit` with a media CID, the profile image is queued as the default artwork. Admin shows that image in the preview; leave both replacement fields empty to keep it, choose a new image up to 10 MB, or enter an image/GIF file CID for larger artwork. CID mode references the existing file rather than re-uploading it. A valid CID is not a guarantee of availability; review the image preview before minting. Website-only submissions have no Discord profile association.

## Earn From Radio Plays

Use the same Base wallet for your music NFT and artist payout. A qualifying play is a completed, audible Discord playback of at least 30 seconds. Likes and dislikes influence rotation; they are not paid plays.

Playback rewards are paid only from a funded weekly USDC budget. The owner reviews the completed week's allocation before paying on Base. **Playback Tally counts activity; it does not guarantee a payout.** If no budget is funded or approved, no playback payment is due.

## Help Without Coding

You can help without writing code:

- **Make or share art:** offer original cover art, posters, or video assets. Artists can attach optional cover art to a mint request. For art used across the project, open an issue first and say how we may use it. Only share work you made or have permission to share.
- **Help shape a gallery:** suggest an artist spotlight, a themed listening playlist, or a way to show community artwork in the archive. A broader gallery is an idea to shape, not a separate paid feature today.
- **Test and welcome people:** listen to JukeLoop, vote, test the site on mobile, report a reproducible problem, invite an artist, or host a listening session.

These activities are welcome, but are **not automatically paid**. If you want payment for a specific art, testing, or outreach task, ask the maintainer to agree on the task and bounty before starting. The work must have an eligible GitHub issue and accepted submission to enter repo payroll.

## Build And Earn

1. [Choose an open issue](https://github.com/TheJollyLaMa/DecentBusking/issues) and ask to be assigned. If you are new to the project, start with a small issue and ask questions.
2. Work on it and open a pull request that includes `Closes #issue-number`.
3. Use the bounty amount and token shown on the issue, for example `bounty: 10 USDC` or `bounty: 10 ART`. Do not guess an amount or add a payout label yourself.
4. After the pull request is merged, an issue with an approved bounty label can enter the repo payout queue. The owner reviews and settles eligible rewards from the funded Base treasury.

Contributor payouts are separate from radio playback rewards. See [Contributor Payroll](docs/PAYROLL.md) and the [Contributor Request form](https://github.com/TheJollyLaMa/DecentBusking/issues/new?template=whitelist-request.yml) to add your payout wallet. Participating is free; rewards depend on an approved bounty, an accepted merged contribution, and a funded treasury.

## Owner Mint Queue

The contract owner opens **Admin** from the DecentBusking header menu, connects the `DEFAULT_ADMIN_ROLE` wallet on Base, and signs to load pending community requests. The queue shows the artist, destination wallet, track, and submitted artwork. Owners can mint requests one at a time or select several for batch processing in groups of up to 20.

Orange notification counts follow **Left ankh → Admin Nft Mint → NFT Requests**.
Opening the menu or Admin does not mark requests handled or clear their count.
Neon-blue counts are separate live-performance actions: follow **Admin Nft Mint →
Live Performance → the marked booking group → booking actions**. Counts clear
when their source confirms the work is handled, or when the owner disconnects.

New owner-approved mints use DecentNFT v0.3 and require one Base confirmation per batch. The owner wallet pays gas; each NFT is minted directly to its approved artist recipient. Existing v0.2 NFTs remain unchanged and continue to appear in the archive. After confirmation, the bot verifies the collection-qualified Base receipt, updates the durable queue, and announces the minted NFTs in Discord. The newest fresh mint airs on the main radio after the current song, never interrupting it; due paid DJuke picks and playlist batches, DeVert ads, Top Ten Hype, playlist shows and live performances still go first. If the admin's completion report is lost, the next Base mint sync queues it instead, and each mint is prioritized once. Reviewed album imports are queued for owner review but never minted automatically.

## DecentNFT On Base

Existing DecentBusking music NFTs use the DecentNFT v0.2 ERC-1155 contract on Base Mainnet:

- Contract: [`0xe63EC9f8228720bAAC2fD528C0A6d06B3Dc5439B`](https://basescan.org/address/0xe63EC9f8228720bAAC2fD528C0A6d06B3Dc5439B)
- Network: [Base Mainnet](https://basescan.org/)
- Metadata and audio: IPFS, pinned through the DecentBusking service
- Artwork: optional IPFS image included in the NFT metadata
- Current royalty: 5% ERC-2981 royalty receiver set to the artist wallet

New owner-approved mints use the deployed DecentNFT v0.3 batch-capable collection. The v0.2 collection remains in the archive; v0.3 does not migrate or renumber existing v0.2 NFTs.

Minted music appears in the DecentBusking 3D timeline and archive for listening and selection. Marketplace purchase, resale, and richer multi-artist royalty splits are still being developed; a DecentMarket link does not necessarily mean a track is currently listed for sale.

The archive initially loads the latest 25 music NFTs. Search the full indexed
archive by artist or song title, select an artist to browse their collection,
or use **Load 25 more** and the timeline to explore older mints. There is no
automatic full-collection download. Admin reviews mint requests in pages of 20.
Deploy the worker's `/api/nfts` and paginated mint-queue API before publishing
the updated browser. A worker cold start may show an explicit catalog-restoring
message until its first verified Base scan finishes.

## How It Works

- **JukeLoop:** Discord voice radio plays community tracks and applies vote-weighted rotation.
- **3D archive:** Base music NFTs are placed on a timeline by mint date; select an archive entry to listen and view details.
- **Pinata + IPFS:** Audio, artwork, and metadata use the shared upload service. The bot checkpoints playlist, vote, and mint-queue state to IPFS so the Render free-tier service does not require a persistent disk.
- **Owner controls:** Admin handles the NFT mint queue. Payroll shows repo rewards and weekly radio payout drafts; the owner approves reviewed payouts from funded Base funds. Discord `/jukeloop restart` reconnects the radio; `/jukeloop stats` shows track ratings.

## Build With Us

Everyone is welcome: code, testing, documentation, art, accessibility, and ideas all help make the town square better. Browse [open issues](https://github.com/TheJollyLaMa/DecentBusking/issues), ask to be assigned, and link your pull request with `Closes #N`.

Contributor rewards may be available in ART or USDC from the Base `dbusk-repo-dev` fund. See [Contributor Payroll](docs/PAYROLL.md) and the [Contributor Request form](https://github.com/TheJollyLaMa/DecentBusking/issues/new?template=whitelist-request.yml).

## Shared Ommm promotions and Canopy First Project (not activated)

Custom promotional campaigns can use the shared Base Ommm v1 as their reward and
same-token participation/completion gifts. Amounts use exact eighteen-decimal units;
gift reserves are additional to the reward budget. Ommm does not enter the existing
ETH/USDC musician-referral conversion/matching flow. Unknown assets and all three old
Ommm prototypes are rejected, never silently treated as USDC.

Shared Ommm v1 is deployed on Base at
[`0xD3244Ac3552e983bdf2b9DD5c0FE51410447b778`](https://basescan.org/address/0xD3244Ac3552e983bdf2b9DD5c0FE51410447b778)
and is the bot's default (`OMMM_V1_ADDRESS` overrides it). Ommm campaigns stay
unavailable until the Settlements Router approves Ommm and the Promotionals fund holds it. Fund summaries distinguish actual token addresses.
The optional ArtFi `OmmmSettlementFundingAdapter` credits named allowlisted router
funds from its own Ommm pool; it does not pay participants or consume DLang's learning
allowance. Actual contract-backed local rehearsal verifies mint-time price invariance,
independent learning allowance, the on-chain 10% dilution threshold and rollback.


Canopy First Project reuses this worker's durable promotion journal, with a distinct
signed authorization domain, `decentcanopy-promotionals` allocation and once-per-wallet
work reference across campaigns. Twelve registrations maximum; up to twelve reviewed
five-USDC rewards. Qualification checks the current signed Canopy publication, actual
post-registration v0.2 collection mint via its creator sidecar, current creator/project approvals and active seller listing
at claim, review and payment preparation. A human-review acknowledgment is mandatory;
wallets do not establish unique people. Canopy offers are excluded from Busking's
normal calendar and promotional templates.

Reuse: unchanged canonical Canopy `creator-records.js` at
`e9fceef06afb381ec93164e08ea4c0cc440394b8`, with LICENSE/NOTICE; existing promotion
engine and extracted `routerPayout` from this uncommitted branch, base `1c3a7a6`.
Current local receiving tests include the twelve/thirteenth registration boundary,
exact Ommm rewards/gifts and cross-app mint/list/five-USDC settlement.

The sidecar and listings are deployed, verified, configured as the listings
`creatorSource` and granted `DEFAULT_ADMIN_ROLE` on the existing Base v0.2 Supporter
collection ([Market deployment record](https://github.com/TheJollyLaMa/DecentMarket/blob/feat/supporter-community-integration/DEPLOYMENTS.md)):

| Variable | Base address |
| --- | --- |
| `SUPPORTER_CREATOR_COLLECTION_ADDRESS` | `0xe63EC9f8228720bAAC2fD528C0A6d06B3Dc5439B` |
| `SUPPORTER_CREATOR_MINTER_ADDRESS` | `0x3E62Ef3E204799fFD658B37b32Ff8A359c0AF4aD` |
| `SUPPORTER_SELLER_LISTINGS_ADDRESS` | `0x77a4D39E1926dB9870De6172aB8079c2CfA68946` |

When this worker is upgraded, preserve its journal, set those three variables, allow
the actual Canopy/Market ENS or IPFS origins through `IPFS_ALLOWED_ORIGINS`, and
confirm `/api/promotions` reports matching `features.supporterContracts`. Canopy and
Market already carry the same addresses. The shared
GitHub Pages origin is already permitted. Radio-only origins do not authorize
promotion mutations. Funding and publication remain explicit later actions.

## Run Locally

```sh
npx serve .
```

The static dapp can be explored without a wallet. Connect MetaMask on Base for wallet features. Local IPFS upload can use Kubo/IPFS Desktop; production uploads use the Render service and Pinata.

### Tests

```sh
npm ci --prefix discord-bot      # worker deps that tests import; refresh after lockfile changes
node test/run-affected.mjs       # tests affected by your changes vs origin/main
```

The runner follows imports and test files that read sources by path, so a change to `discord-bot/promotions.js` runs about 9 of ~190 test files instead of the whole suite (about 90 s). Failing files are rerun once on their own (tests that then pass are listed as flaky) and once on the merge base: only **NEW** failures exit non-zero, while failures that also happen on `main` are listed separately. `--list` shows what would run and why, `--full` runs everything, and `node test/run-affected.mjs <files…>` treats the named files as the change. Changes to a package manifest/lockfile, `.nvmrc` or the runner itself run the full suite. Pull requests run the same selection in the **Tests** workflow; run that workflow manually for the full suite. The import graph cannot see contracts with other repositories (for example modules vendored into DecentCanopy), so run the affected tests there too.

### Base RPC

Browsers read Base from free public RPCs and only fall back to the worker's read-only `POST /api/rpc` proxy when those are rate-limited. Fund breakdowns and creator earnings come from the worker's indexes (`/api/funds`, `/api/earnings/:address`), not browser log scans. The worker keeps the paid (Alchemy) URLs in Render env vars only, paces them against a monthly compute-unit budget and falls back to public endpoints when that runs low; see `discord-bot/.env.example` and `GET /api/rpc-health`. Never put RPC keys in `decent.config.js`.

For account pacing, configure `ALCHEMY_USAGE_TOKEN` in the worker's private environment with a dedicated server bearer authorized for the team's Alchemy Usage API (early access). Set `ALCHEMY_USAGE_TEAM_ID` when the token spans teams. Do not use an app RPC key or copy a personal CLI session. The worker reads `GET https://admin-api.alchemy.com/v1/usage/summary` at startup and every five minutes; it never changes the cap. It compares the team's USD usage to the live USD limit, adding only local paid attempts since the reported minute cutoff at the month's average price per CU. Before the first billed cent it estimates that tail as a fraction of the configured CU budget.

`GET /health` reports `rpc.budget` and `rpc.computeUnits`. Check `budget.source`, `sync`, `dataThrough` and `mode` on `/api/rpc-health`. `local` uses the configured CU budget until the first valid reading of the UTC month, including after a restart. `unconfigured` means no active connection; `unavailable` means a read failed. The last good reading plus local attempts stays in force on failure (`alchemy-stale` after 15 minutes) until replaced or the month rolls over. Other apps' new spending and cap changes are unknown while stale. On `alchemy` or `alchemy-stale`, CU counters remain worker-only and `monthlyBudget` is null; account amounts and authorization are never published or checkpointed.

`overBudget` means `exhausted`, including a provider spending-cap refusal, not merely `conserve` or `critical-only`. Conserve starts above the existing pace line and ends at or below the recovery threshold, a quarter-day of spendable-budget headroom below that line; reserve and exhaustion thresholds still apply immediately. A restart resets the in-memory hysteresis state.

CU values mirror Alchemy's published EVM method costs (for example, `eth_getLogs` 60 CU, `eth_estimateGas` 20 CU and `eth_sendRawTransaction` 40 CU) and are approximate costs charged per paid attempt, including failures and split log scans—not provider billing. The 60M monthly setting is a local routing limit, not an Alchemy account spending cap; at the published $0.52/M PAYG rate, $33 is about 63.5M CU, so the default leaves a margin. Verify actual usage and billing in Alchemy's dashboard. The checkpoint persists only day/month totals: after a restart `todayByMethod` and `todayByConsumer` cover this process's paid attempts, while `todayUnattributed` is the restored daily total without those breakdowns. Thus the Nov 14 total-versus-method gap is consistent with restored totals, but its exact historical callers cannot be reconstructed from that checkpoint. Consumer figures attribute a coalesced paid request to its initiating caller; cache hits and public requests cost no estimated paid CU. Counts can also lag or miss unsaved usage after a crash.

The shared router coalesces identical in-flight noncritical reads and retains its existing short `eth_call`/block-number caches. The browser proxy additionally caches successful finalized code for 10 seconds and finalized block headers for 2 seconds, keyed by method and complete parameters within the chain-specific router. Latest code and headers, critical-tier reads, errors and null results are not newly cached. These limited finalized reads do not imply savings for every screen workload. Reproduce the offline before/after comparison with `node scripts/rpc-cache-measure.mjs`: it compares the issue base commit with the working router on identical mocked requests and virtual time, not live provider CU or a staging soak. Actual staging stability and matched production traffic measurements remain deployment prerequisites for closing #360.

Optional push updates: create an Alchemy **Custom Webhook** on Base Mainnet that sends logs from the settlement router, DeVert, DJuke and DecentNFT contracts to `POST /api/webhooks/alchemy`, and set its signing key as `ALCHEMY_WEBHOOK_SIGNING_KEY`. The worker verifies the `X-Alchemy-Signature` HMAC and only uses a delivery as a signal to refresh the matching ledgers from the chain, so payload contents are never trusted. While it is configured, background pollers slow to a 5-minute safety net (`WEBHOOK_SAFETY_POLL_MS`). Delivery stats appear under `webhook` in `GET /api/rpc-health`.

## Links

- [Listen in the DecentBusking town square](https://thejollylama.github.io/DecentBusking/)
- [Join the Discord community](https://discord.gg/SCtcBggHPa)
- [View DecentNFT on BaseScan](https://basescan.org/address/0xe63EC9f8228720bAAC2fD528C0A6d06B3Dc5439B)
- [DecentMarket](https://thejollylama.github.io/DecentMarket/)
- [DecentBusking issues](https://github.com/TheJollyLaMa/DecentBusking/issues)
- [DecentMarket v0.3 contract plans](https://github.com/TheJollyLaMa/DecentMarket/issues/47)

## License

Code: [Apache-2.0](LICENSE) · Art and docs: [CC BY 4.0](LICENSES/CC-BY-4.0.txt) · Please keep the [NOTICE](NOTICE) and give The Jolly LaMa / A Decent Agency a head nod when you reuse this work.
Support the work with a [Supporter DNFT](https://thejollylama.github.io/DecentMarket/).

### Scheduled live performances

An empty recurring live-performance window does not pause JukeLoop. Only an
explicit, active live event takes over automated playback. At an unbooked
occurrence the worker selects up to four distinct eligible adverts from the
existing main-radio queue, plays the available ads once, then resumes music.
Fewer than four ads are not repeated to fill the break; no eligible ads, selection
errors or unavailable media return to music instead of waiting for a performer.
The occurrence marker and remaining ads use the existing durable ad journal so
restarting the worker does not schedule another four-ad break for the same slot.
Ad eligibility, impression accounting, two-minute limits and snow/tuning
transitions are unchanged. Explicit bookings and cancellations retain priority.

The dedicated admin Live Performance panel, public Live Performers fund and performer cards share dated booking IDs. Tomorrow’s Phase 0 uses **earmarked, NOT escrowed** router funds; Phase 1 stays disabled without an explicitly configured escrow. See [operator runbook and DRAFT v1 terms](docs/LIVE_PERFORMANCE_RUNBOOK.md) before any owner signing. No deployment or financial operation is implied by these docs.
# Embed the DBusk radio

The portable [DBuskRadio](https://github.com/A-Decent-Agency/DBuskRadio) product
displays **DBusk.decentagency.eth**. This repository remains its upstream radio
protocol source. The website player retains its archive, fade, preload and
Discord synchronization behavior; `js/radio-client.mjs` shares transport,
listener identity and media URL construction with the scoped widget.

Serve this checkout over HTTP and open `widget.html`, or mount it in a host:

```html
<div id="radio"></div>
<script type="module">
  import { mount } from './widget.js';
  const radio = mount(document.querySelector('#radio'), {
    workerUrl: 'https://decentbusking.onrender.com',
    compact: true, theme: 'dark', volume: 0.08,
    // Optional additional station; no station starts automatically.
    stations: [{ id: 'wqxr', label: 'WQXR', url: 'https://stream.wqxr.org/wqxr-web' }],
  });
  window.addEventListener('pagehide', () => radio.destroy(), { once: true });
</script>
```

`mount` is also exported from `widget/radio-widget.js`. Mount never connects a
wallet, requests accounts, switches chains or starts audio. A host DecentHead
session is reused (including late `decenthead:ready`); votes retain the current
anonymous browser identity and the server's per-play duplicate rules, not
unimplemented wallet-bound authentication. Destroy aborts requests, stops media,
unsubscribes the wallet listener and removes scoped DOM. Remount is supported.
Theme/compact controls remain local. The default shadow view exposes stable
`::part()` names: `panel`, `brand`, `controls`, `play`, `station`, `volume`, `up`,
`down`, `net`, `now`, `status`, `settings`, `theme`, `compact`, `session`, `audio`.
Inherited tokens: `--dbusk-color`, `--dbusk-background`, `--dbusk-border`,
`--dbusk-border-width`, `--dbusk-accent`, `--dbusk-padding`, `--dbusk-gap`,
`--dbusk-radius`, `--dbusk-max-width`. Tokens override all theme modes.

For complete host-owned markup, supply `render({ element, document, controls,
stations, selectStation })`. This opts out of product chrome/styles and renders
in the host's light DOM. Move the provided native control nodes into your own
layout using `element.replaceChildren(...)`; do not clone them or replace their
engine listeners. `controls` contains the same names as the parts above (the
`panel` node is the default section). The engine retains playback, polling,
seeking, votes/rollback/deduplication, identity and request ownership. Keep
`controls.audio` mounted, preserve accessible labels/focus, and place omitted
optional controls in a discoverable host disclosure if desired.

The renderer may return `{ update(snapshot), destroy() }`. Each `update` receives
`{ station, listening, now, status }`, after engine controls have been updated;
decorate labels there without changing playback state. `selectStation(id,
{ play: true })` switches and starts only following a host user gesture;
without `play` it preserves paused/listening state. Invalid IDs and calls after
destroy are ignored. `destroy` removes host-added listeners; the engine removes
its own listeners/requests/media and empties the host. A reused shadow host
bridges the light-DOM adapter through a slot. Example:

```js
mount(host, {
  render({ element, document, controls }) {
    const row = document.createElement('nav');
    row.setAttribute('aria-label', 'Radio');
    row.append(controls.play, controls.station, controls.volume);
    const details = document.createElement('details');
    const summary = document.createElement('summary');
    summary.textContent = 'Radio details and voting';
    details.append(summary, controls.now, controls.up, controls.down,
      controls.net, controls.status, controls.session);
    element.replaceChildren(row, details, controls.audio);
  },
});
```

### Origin permissions and rollout

Public radio/media/history reads already support cross-origin requests.
`RADIO_ALLOWED_ORIGINS` adds **exact origins for `/api/radio/vote` only**;
it does not grant signed upload, admin, schedule, or transaction permissions.
Defaults cover `https://thejollylama.github.io` (Busking and Canopy),
`https://a-decent-agency.github.io`, `https://decentagency.space` (plus
`www`), `https://decentcanopy.eth.limo`, and
`https://dbusk.decentagency.eth.limo`. Add the actual IPFS subdomain gateway
origin or custom ENS gateway hostname explicitly; do not wildcard gateways,
authenticated APIs, or `null` origins. Local vote demos likewise need an
explicit localhost origin in operator-controlled configuration. This is
code-only preparation; no production configuration or worker restart is implied.

Merge/review the upstream extraction and worker CORS change first, verify
the worker deployment and exact origins separately, then freeze/sync the
standalone product and pin its complete commit dependency closure in Canopy.
PR commit pins are review-stage artifacts, not a version release. Real browser
live audio/codec, CORS voting and next-track smoke tests remain deployment gates.
No tags, releases, ENS/contenthash writes, IPFS credential pins or supporter
mint/list/transfer actions are authorized by these source changes.


## Link previews

Public entry pages include static Open Graph and Twitter large-image metadata,
with an absolute HTTPS image URL. The 1200 x 630 JPEG at
`assets/social-preview.jpg` previews this public website without a connected wallet.
Keep the image in the deployed artifact when changing the build. After updating
it, check the raw HTML and image response as a crawler; Discord and other services
may cache earlier previews. ENS/IPFS snapshots need a separate site publication;
metadata alone does not update an existing immutable snapshot.

### Share a Town Square poster

Crawlers never run the app and GitHub Pages ignores the query string, so a
`?ispy=2026-11-28&poster=…` link always shows the site-wide card. To share a
poster, use its share page instead. Each page carries a 1200 x 630 picture of
the close-up you land on, then sends visitors on to it, extra parameters
such as `?basket=86,87` included:

| Poster | Share link |
| --- | --- |
| Keep the Signal Alive | `https://thejollylama.github.io/DecentBusking/hype/2026-11-28/psyche/` |
| ’Tis the Season to Be Decent | `https://thejollylama.github.io/DecentBusking/hype/2026-11-28/supporters/` |
| Squash Hall | `https://thejollylama.github.io/DecentBusking/hype/2026-11-28/issues/` |
| A Decent New Year | `https://thejollylama.github.io/DecentBusking/hype/2026-11-28/new-year/` |

When a poster changes, bump its `version` in `POSTER_PREVIEWS` (defaults to
`PREVIEW_VERSION`) so Discord fetches the new picture. Run
`node scripts/link-previews.mjs render new-year` to refresh just that poster
or omit the poster name to refresh all (Chrome plus `discord-bot` dev dependencies). After deploying,
`node scripts/link-previews.mjs verify` checks the live pages as Discord’s crawler.
# Watch-party billing and fund attribution

The former Base escrow `0x0B8D553157cCe9cCc596f9433d72Eb09C23F092A` is immutable **legacy v1**:
$1 per started five minutes, with proportional aired-time refunds. Existing bookings retain those terms.
The [BaseScan-verified `WatchPartyEscrow` v2](https://basescan.org/address/0xB3dcFF996EB00E0b59b05D9748e75A7B6CD4B90e#code),
`watch-party-escrow.decentbusking.decentagency.eth`, starts at $1 per five minutes. It bills
`max(180, ceil(videoSeconds / 10) * 10)` seconds, then rounds the total price upward once:
`ceil(billableSeconds * unitPrice / 300)` USDC micro-units.
180 seconds costs $0.60; 300 costs $1; 301 bills 310 seconds and costs $1.033334.
Positive partial playback uses the same minimum/increments; zero playback refunds everything.
Actual video/calendar length is not extended to the billable length.
In **Admin Community Calendar → Watch-party rate**, the escrow owner can save a new Base USDC
rate per five minutes with one wallet transaction. The contract rejects stale quotes without
charging the payer and uses each paid booking's locked rate for settlement and refunds.

Verify the new Base contract, preserve the 50/50 Playback/Top10 router, and pause new legacy bookings
before checking again that `heldBookings()` is empty. Do not cut over during a paid song or watch party.
Then switch the worker's `WATCH_PARTY_ESCROW_ADDRESS` and
`WATCH_PARTY_PRICING_VERSION=2` together with the site's escrow address. Retain the old address/store
for recovery; do not point a new settlement worker at old records. Quotes check the contract price;
the browser uses the worker's pricing version, checks address/price before approval, and records
the payer, contract, version, billable duration and paid amount with the schedule.

Fund evidence retains the canonical `FundFunded.funder` contract. Only matched settlement-receipt
legs (router, token, fund, amount, log ordering), checked against `bookings(bookingId)` at the settlement
block, add `originalPayer` and a payer → watch-party contract → recipient-fund route. Missing or
unmatched evidence says “Original payer unavailable” and retries on refresh without rescanning history.
Neither the settlement transaction sender nor `tx.origin` is treated as the donor.

Reuse: adapted the MIT DecentMarket `contracts/WatchPartyEscrow.sol` / `priceFor` and `settle`
(main `f7cb337`, deployed donor record `6fc1c7e`), and the receiving app's receipt-correlated
`discord-bot/fund-ledger.js::classifySource`. Canopy's `fund-ledgers` offer is a discovery lead,
not live integration evidence; no public inventory synchronization is claimed.
