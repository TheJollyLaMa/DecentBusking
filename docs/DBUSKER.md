# DBusker invited pilot

DBusker is a separately hosted, read-only AI guide for public DecentBusking
knowledge. It is not a connection to a maintainer's VS Code session, personal
Copilot subscription, private repositories, or administrative tools.
Tracking: [issue #291](https://github.com/TheJollyLaMa/DecentBusking/issues/291).

**Invited pilot, not open community access** (except during an explicit
[open window](#temporary-open-window)). The site configuration points to
the separate `https://decentbusking-dbusker.onrender.com` service. The launcher
is hidden until an invited Base wallet connects. The service uses private
configuration and reviewed handoff approval. Offline tests do not establish
live answer quality.

The default `DBUSKER_ACCESS_MODE=signed` retains the signed-session and consent
workflow described below. An operator may explicitly set `address-only` for
the simpler pilot: a claimed invited address opens chat without a signature.
This is not wallet authentication: anyone who learns an invited address can
impersonate it, spend the shared allowance and make wallet usage attribution
unreliable. IP, origin, invitation and rate controls do not establish identity.
In address-only mode, private per-wallet usage and review APIs are disabled;
new unanswered questions are not captured and exchanges cannot be shared.
Existing records remain subject to their existing retention and purge rules.
The information control describes provider data use and the access tradeoff.
Do not treat this mode as protecting private per-wallet data or proving who
used the service.

The optional shared meter reads only the configured OpenAI project cost from
the organization Costs API. Set `DBUSKER_BILLING_KEY` to a restricted admin
key with Usage API read only, `DBUSKER_BILLING_PROJECT_ID` to the DBusker
project ID and `DBUSKER_MONTHLY_BUDGET_USD` to the matching project target.
Keep the key in the server's secret configuration, never the frontend.
The target is a separate operator-set value and must be updated if the OpenAI
project alert changes. It is not automatically synchronized, a prepaid credit
balance, or a guaranteed cap. Costs are provider-reported and may lag; the
display fails unavailable instead of treating errors as zero. Each UTC month
starts a new report. The existing durable call limit remains independent.

The initial remote site is `https://thejollylama.github.io/DecentBusking/`.
Other origins (including localhost and ENS gateways) are not implicitly allowed.
Independent forks should disable the supplied companion or configure their own
service and exact site origin; cloning grants no access to this pilot.

## The steward leads the handoff

We are not fine-tuning model weights. The first handoff consists of editable
guidance, a pinned public-source snapshot and review questions. You can revise
it quickly between tests without retraining or uploading a private workspace.

Edit these files together before the first live conversation:

- [Voice](../agent-service/handoff/voice.md): personality, welcome and mission.
- [Boundaries](../agent-service/handoff/boundaries.md): consent, rights,
  evidence, uncertainty and human handoff.
- [Participation orientation](../agent-service/handoff/participation.md): the
  steward's grassroots mission and welcoming routes through contributing,
  pinning, artist funds, advertising, playlists, collaboration and independence.
- [Topic routes](../agent-service/handoff/topics.json): editable vocabulary,
  public-file entry points and optional evidence anchors for each subject.
  An anchor may be a string or a list of strings to preserve separate essential
  excerpts from one file; the eight-source/three-per-file limits still apply.
- [Evaluation questions](../agent-service/handoff/evaluation.json): add the
  questions you want DBusker to handle, and what good answers should do.
- [Public excerpts](../agent-service/handoff/sources.json): generated from
  explicit public Git history, never from uncommitted local changes.
- [Routing policy](../agent-service/handoff/routing.json): reviewed model
  assignments, Balanced task routes and aggregate recommendation thresholds.
- [Stewardship and independent centers](../agent-service/handoff/stewardship.md):
  Jolly's supplied aliases/seed metaphor, role dependencies, independent forks
  and a staged multisig compatibility checklist.
- [First welcome](../agent-service/handoff/welcome.md): concise newcomer/artist
  guidance, added only for matching questions and short follow-ups.
- [Public chain evidence](../agent-service/handoff/chain.md): money-trail
  interpretation, supported coverage and no identity/trust inferences.
- [Current opportunities](../agent-service/handoff/opportunities.md): live fund,
  campaign and New York schedule interpretation, loaded only for relevant questions.
- [French and Spanish visitors](../agent-service/handoff/languages.md): reply
  language, faithful translation of the English evidence, and how to help a visitor
  turn an idea into an English-plus-original issue draft. Loaded only when the
  visitor writes French or Spanish, so English prompts keep their evidence budget.
- [Project pathways](../agent-service/handoff/project-pathways.json): a reviewed
  map from conversation topics to verified Agency landing pages. DBusker may show
  at most one relevant, localized project card per chat, only after a grounded
  answer; it does not interrupt abstentions or repeat suggestions.

Review process:

1. Read and edit the voice and boundaries with the steward. Agree on invitation
   policy, EOA-only wallet support, the provider's data terms, operating costs,
   an actual human-contact route, and the community covenant before approval.
2. Run `npm run review` in `agent-service`. This prints the handoff fingerprint,
   source commit/date, coverage/exclusions, topic routes and questions without
   contacting OpenAI. Run `npm run evaluate:retrieval` to check that each
   community question retrieves the required source files and key evidence
   text. Passing retrieval is not evidence that a model's answer is correct.
3. Only after the steward approves the material for a **private live test**,
   run `npm run approve -- "reviewer name"`. This writes a local ignored approval
   file, not a public endorsement or evidence that the evaluation passed.
4. With an explicitly configured provider key, enable the service and invite
   only the test wallet(s). Walk through every evaluation question in the site.
   Record expected/actual behavior, citations, errors and the handoff fingerprint
   in private review notes. Do not publish wallet addresses or raw transcripts.
5. Pause the service, correct the editable guidance or source selection, run
   offline tests, review the new fingerprint, approve and restart. Repeat
   until the steward accepts the answers and handoff.
6. Community launch is a separate human decision after private testing,
   accessibility checks, data-policy review and a real operating-budget review.
   There is no auto-publish or automatic learning from visitor messages.

Changing **any** handoff file invalidates approval. A running
service detects edits and refuses new answers; restart with the newly approved
pack. Approval is an operator workflow, not a cryptographic defense against a
server administrator who can edit both the pack and its approval.

The refreshed public snapshot includes the live pinner program and Earn by
Pinning guide. The pinning route distinguishes enrollment, admin approval,
independent checks and owner-signed weekly payment; unpublished bonuses are
never offers. Markdown section boundaries retain complete short procedures,
and reviewed code anchors keep nearby guard lines within the follow-up budget.
Run both retrieval evaluation and knowledge/routing tests after refreshing:
snapshot generation alone does not update the live assistant. Steward review,
fresh approval and the agent service's separate manual deployment are required.

### Pinner setup troubleshooting regression

The pinning topic also routes ownership-verification and block-fetch errors
to the guide's **Check my setup** section. Participation guidance distinguishes
peer/marker problems from a pinned/Public node whose verifier cannot transfer
blocks. It prohibits repeated valid-marker resets, payment retries, exposing
port 5001, repository deletion and invented approval or retroactive rewards.
The evaluation question checks that the actual troubleshooting evidence survives
retrieval/context fitting. Private marker details, network addresses and raw
diagnostic logs are not training material; the source is the public guide.
This is reviewed retrieval guidance, not automatic learning or model training.

A separate `pinning-outage` route covers **Registered IPFS peer is not
reachable** after a power outage or router restart. The setup route also
recognizes the relay-assisted setup check's messages. DBusker gives the
guide's outage steps (reopen IPFS Desktop, wait for Public, Check my setup),
says approval, marker and pins survive, and explains that a relay-assisted
setup pass does not replace a direct route for weekly reward checks. A
separate evaluation question covers this path.

Retrieval selects at most three chunks per file, and the general `pinning`
route anchors two of them. Each specific pinner route therefore relies on
its single anchored wiki chunk (one heading section, up to 1,800 bytes)
holding its key steps. When editing those wiki sections, rerun
`npm run evaluate:retrieval`.

### First-conversation regression

The newcomer route reuses the public README introduction and
[Bring One Song walkthrough](NEWCOMERS.md#4-bring-one-song), pinned in the
approved snapshot, rather than deriving artist onboarding from playback tests.
Its acceptance questions include the pilot's first "a radio I can add my music
to?" question and short overview/submission variants. Retrieval checks verify
the actual overview, submission, review and rights text survives context fitting.
No new knowledge service or cross-repository dependency is needed.

Voice review is separate from retrieval: the model should welcome visitors as
the project's AI host, explain supported steps directly, and keep source IDs in
the structured citation field instead of reciting an evidence report. The
steward welcomes natural street-corner slang, contractions and informal grammar,
not forced catchphrases or stereotyped accents. Uncertainty
must remain explicit for genuinely unknown facts, especially live availability,
approval, rights and payment. Offline tests cannot prove tone or factual quality;
after steward approval, repeat the first question in a fresh private chat and
review the real answer before expanding access.

## Local setup

Requires Node **24.3 or newer** with `node:sqlite` (experimental in Node 24.3),
and npm. This service is independent of the Discord/radio process.

```sh
cd agent-service
npm ci
cp .env.example .env
cp access.example.json access.json
npm test
npm run review
npm start
```

By default it binds to `127.0.0.1:8788` and refuses chat. Its `GET /health`
reports process liveness and the environment enable flag, **not** approval,
provider readiness, or deployment validation.

Before any real model call:

- In `.env`, set `OPENAI_API_KEY` from a dedicated provider project. Review
  all three model assignments in `handoff/routing.json` for project access,
  current availability, structured-output support and pricing. The old
  `DBUSKER_MODEL` environment override is rejected; remove it rather than
  bypassing the fingerprinted policy.
- Review provider terms/retention. `store:false` avoids Responses conversation
  storage but does **not** promise zero provider retention or opt out of every
  provider-side logging mechanism. Review the
  [provider's data controls](https://developers.openai.com/api/docs/guides/your-data);
  default abuse-monitoring retention can include prompts and responses for up
  to 30 days, subject to exceptions and approved account controls.
  When chain evidence is enabled, requested public wallet addresses and payment
  evidence can be sent to the model, as disclosed by the provider-consent notice.
- Set `DBUSKER_SITE_URL` to the exact frontend URL, including its path, e.g.
  `https://thejollylama.github.io/DecentBusking/`. Only its origin receives CORS
  permission. The login message binds the full URI, domain, Base chain,
  single-use nonce, issue time and expiry.
- Put checksummed or lowercase test EOA wallet addresses in the local
  `access.json` `wallets` list. Set its `enabled` to `true` only for testing.
  The file is validated and reread on protected requests. Missing/invalid
  access configuration fails closed.
- Obtain steward approval as described above; set `DBUSKER_ENABLED=true`.
  The service needs both flags, valid approval, unchanged guidance and a key.
- Start the service. In a **local feature-branch build** of
  [site configuration](../decent.config.js), set `dbusker.enabled=true` and
  `dbusker.serviceUrl="http://localhost:8788"`. Serve the site at the exact
  configured frontend origin. No provider key belongs in site configuration.
- Connect an invited wallet to Base using the existing site header. Open
  DBusker, read/accept the data notice, and explicitly sign in to chat.
  Authentication is a gasless signature, not a transaction or token approval.

There is no live mock mode: automated tests inject a fake provider only inside
the test process, and never pretend to be a real knowledge evaluation.

The question composer defaults to automatic Balanced routing; its answer-style
selector can choose Efficient or Deep dive for the next question.

### Creating the provider key

1. Sign in to the [OpenAI API platform](https://platform.openai.com/), not the
   ChatGPT subscription page. API billing is separate from ChatGPT and Copilot.
   Configure API billing before making a live test.
2. In the organization/project selector, create a dedicated **DBusker pilot**
   project. Keep its membership limited to the people operating this service.
3. In that project's **Limits**, enable the three reviewed models and set a small
   monthly budget and usage alerts. Project budgets are alert thresholds,
   **not hard spending caps**. The service's persistent `DBUSKER_MAX_CALLS`
   counter is a separate call-count limit, not a dollar cap.
4. In the selected project's **API keys**, create a new secret key named
   **DBusker local pilot**. Prefer restricted permissions: allow writing to
   `/v1/responses`, with the reviewed models available to the project. This
   model service does not need Files, Assistants, fine-tuning, or an admin key.
   The optional billing meter uses a separate restricted usage-read key as
   described above. If access fails, inspect the provider's error and adjust
   only the required permission; do not use a broadly privileged key.
5. Copy the secret directly into the ignored `agent-service/.env` file after
   `OPENAI_API_KEY=`. Do not paste it into chat, a GitHub issue, site
   configuration, a terminal command, or a screenshot. Restrict `.env` to
   your OS account (`chmod 600 .env` on macOS/Linux), and close the editor tab
   before screen sharing. If exposed, revoke the key and replace it.
6. Leave `DBUSKER_ENABLED=false` and `access.json.enabled=false` until the
   steward has reviewed and approved the current handoff for a private test.
   Start with `npm start` from `agent-service` so Node loads `.env`. A process
   already running will not pick up a newly pasted key; restart it after the
   approval and enablement step. Never print `.env` to verify setup.

See the provider's [project and key administration guide](https://help.openai.com/en/articles/9186755-managing-projects-in-the-api-platform)
for current controls. Key creation and adding billing do not approve DBusker's
handoff, invite a community member, or make a model call.

## Modes and bounded self-review

The pilot supports OpenAI Responses models, not access to a maintainer's
Copilot session. Each mode uses the same community guidance and public corpus.
The [reviewed policy](../agent-service/handoff/routing.json) starts with these
assignments; availability and actual quality still require a private live test:

| Mode | First pass | Maximum provider calls per question |
| --- | --- | --- |
| Efficient | Light model (`gpt-5.6-luna`) | 1 |
| Balanced (default) | Local task triage: navigation -> light; general guidance -> standard (`gpt-5.4-mini`); technical or sensitive questions -> deep (`gpt-5.4`) | 2, only when a higher tier is available |
| Deep dive | Deep model | 1 |

These are initial test assignments, not a measured optimal ranking. Provider
documentation was checked on 2026-10-27: [Luna](https://developers.openai.com/api/docs/models/gpt-5.6-luna),
[5.4 mini](https://developers.openai.com/api/docs/models/gpt-5.4-mini) and
[5.4](https://developers.openai.com/api/docs/models/gpt-5.4) support Responses
and structured output. Project access is not established by documentation.
The former 4.1 nano default was not retained: its model page marks it shut down.
This pilot explicitly uses `reasoning.effort=none` and an 800-token output
ceiling in every tier. Deep dive selects a stronger model, not an unbounded
hidden-reasoning budget. Revisit these limits during human evaluation.

Triage is a small, deterministic English-language heuristic, not another paid
model call or a reliable semantic classifier. Risk/technical words take
precedence over simple navigation; short referential follow-ups inherit the
previous task unless a more explicit task matches. It is not a security or
truthfulness boundary. Users can choose a mode; all modes retain the same
evidence, privacy and permissions boundaries.

1. Retrieve approved public evidence first. With no matches, return an
   explicit evidence-limit answer and make **zero** provider calls.
2. Select the reviewed model locally. Each answer includes a structured
   checklist verdict: `ready`, `insufficient_evidence`, or
   `needs_deeper_review`. This is a self-assessment, not independent validation
   or proof of factual entailment.
3. Only Balanced may move up one tier after `needs_deeper_review`. The second
   pass sees a clearly untrusted earlier draft (at most 2,000 characters, with
   truncation labelled), the visitor question and approved evidence. Its exact
   escaped JSON context must fit 28,000 bytes too. Drafts are not new facts.
4. Stop after that pass, even if it requests another. Withhold an unresolved
   draft and return an explicit limitation instead. Missing/stale evidence
   does not justify another model call. HTTP/provider failures, incomplete
   output, malformed self-checks and invalid citations fail explicitly with
   **no** automatic retry or fallback model.
5. Every pass reserves a durable call allowance and a session call slot
   **before** dispatch. Both passes share the original 45-second deadline.
   Revocation, sign-out, origin/consent checks and shutdown still apply.
   Budget exhaustion between passes returns an error, never an unchecked
   first-pass draft. Only the final answer enters the session history.

The UI sends the selected mode and reports the models used, number of passes
and review verdict after the complete response. It does not claim live
streaming visibility into the router. A mode change alone sends no request.

Chain display-reference lists stay in the response for clickable transaction,
contract and block citations, but are excluded from the model payload and its
28,000-byte context calculation. The verified chain evidence text, including
amounts, transaction hashes, blocks and coverage limits, is preserved unchanged.
Duplicating those links in the model payload can otherwise prevent a wallet
with a larger payment history from receiving an answer before any provider call.

## Learning with steward approval

This is **review-gated routing feedback, not autonomous training**. DBusker
does not rewrite instructions, change model assignments, ingest conversations
as knowledge, or share a visitor's chat with another visitor.

The existing private SQLite routing table stores aggregate provider-pass counters,
keyed only by handoff fingerprint, fixed mode/task/tier, configured model,
attempt number and fixed outcome code. Counters accumulate latency,
provider-reported input/output tokens and counts of calls with missing usage.
Failed or cancelled calls still spend the allowance; their unknown tokens are
not silently estimated as zero-cost. There are no per-request rows, individual
timestamps, prompts, draft/final answers, signatures, session IDs or wallets.
No-match answers make no provider call and are not counted as provider samples.
There is no public statistics endpoint or automatic export.

After starting the service once to initialize its tables, run locally:

```sh
cd agent-service
npm run routing:report
```

The command loads `.env`, opens the private database read-only and reports only
the current handoff fingerprint. It does not contact OpenAI, change the policy,
approve a handoff, reset budgets or publish anything. Keep reports private.

Recommendations require at least **20 first-pass samples per route** by
default; second passes cannot inflate that threshold. At a provider-error rate
of **10%** across all passes (including escalation failures), investigate
configuration/provider issues first. The report also shows deeper-pass
ready/cancellation counts, mean provider latency and token totals. At an
evidence-limit rate of **25%**, review source coverage instead of buying more
compute. At a deeper-review rate of **25%**, test a higher starting tier in
Balanced against the same steward evaluation questions. These rates are
review triggers, not statistical proof of improvement. Low review rates do
not prove correctness, justify automatic downgrades, or establish optimality.
Token totals with missing usage are lower bounds, not dollar costs.

Compare correctness/citations, helpfulness, latency and actual token usage on
the evaluation set. Approve a routing change only when that evidence supports
it. Edit the reviewed policy, rerun tests/retrieval, review the new fingerprint,
explicitly approve it and restart. Counters never activate a recommendation.
Each new fingerprint begins a separate report cohort; older aggregate rows
remain private and do not reset or refill the lifetime call budget.

## Companion quick pathways

The drawer borrows DJuke's platinum finish and cyan/mint palette, with an
inside avatar and the welcome "How can I help you, Earthling?". Hover or focus
the avatar to reveal a brighter circle of illustrated shortcuts; tap it to
toggle on touchscreens. Hovering enlarges an icon and names its path in the
center. Escape closes the circle before closing the drawer. Reduced motion
keeps the controls without the zoom or animation.

Choosing a shortcut submits its question once through the normal chat path;
it does not just fill the composer. The earning shortcut asks about today and
this week. Signed mode still requires consent and sign-in first; a blocked
question remains editable and is explicitly marked not sent. The bug bubble's
overlaid information button opens guidance without asking or filing anything.
The local report helper is available inside that guidance. Rabbit selection
asks DBusker and reveals the existing tutorial links; it does not start a tour.
The sound button/chimes and avatar plus are removed. The borderless chat area
fills the space between the welcome separator and budget footer.

## Live earning guidance

[The opportunity reader](../agent-service/live-opportunities.mjs) fetches the
existing public fund ledger, promotions, weekly pinners and radio schedule on
each relevant question and short follow-up. Plain Supporter questions also
read current campaigns, so earning a Supporter dNFT is not reduced to the
purchase route in the static guide. Reviewed guidance separates campaign gift
tokens and completion rules from the purchase listing; an unverified NFT
inventory is a delivery caveat, not proof there is no earning route.
It resolves this week and today
in `America/New_York`, including dated overrides and cancellations. It does
not send automatic weekly announcements or expose administrative actions.

Ordinary USDC funds use the ledger's available balance and observation time;
balances older than ten minutes or marked erroneous are unavailable, not zero.
The larger fund-ledger response has a bounded 20-second read deadline; other
public reads retain eight seconds, within the overall 45-second chat deadline.
Campaign funds are checked separately on Base at one current block. Mixed
referral awards are split into ETH/USDC legs, never treated as eight ETH.
Coverage includes published, paused and closed budgets minus payments already
made, plus monetary gift/bonus obligations. Archived/draft campaigns and
DecentCanopy offers are not Busking opportunities. A covered budget is still
recoverable earmarked money, not guaranteed payment; NFT inventory and payout
authority are not established by this read.

Signed sessions may receive their own public invitation, enrollment, claim and
weekly pinning fields. Historical campaign keys reuse verified profile links.
Address-only sessions get conditional paths, not asserted personal eligibility.
Peer IDs, node diagnostics, other participants and full ledger histories are
not sent as opportunity evidence. Partial failures remain visible; if every
category is unavailable the service makes no model call. The existing consent,
allowance and private retention rules remain unchanged.

Reuse: Canopy's inventory led back to Busking's own fund ledger. This adapts
`campaignAssetBudgets`, `campaignExtraRewards`, `promotionRecordWallet` and
`pinnerCampaignWindow` from [promotions](../js/promotions.mjs), plus
`radioCalendarOccurrences` and the existing New York payroll-period helpers.
No new index, cross-repository runtime dependency or payroll/payment path is
introduced. Focused service/evidence/widget tests cover mixed assets, unpaid
commitments, unavailable data, window boundaries and actual shortcut sends;
desktop and touch browser checks verify the layout separately.

## Public money-trail pilot (not enabled by default)

This is retrieval of public evidence, not fine-tuning, financial advice or a
connection to the maintainer's chat. Describe DecentBusking as a **community
music platform powered by an open protocol**: a participation surface backed by
inspectable contracts, rules and interfaces, not a promise of trustlessness.

After review of the new handoff, set `DBUSKER_CHAIN_ENABLED=true` on the separate
assistant service to allow bounded read-only lookups. The example defaults to
false. Do not deploy this handoff over the live pilot without a new approval.
The existing broadcast worker is only a public read source; no new worker route,
deployment, scheduler, signer or background index is introduced.

- "When was I last paid?" uses the authenticated session's wallet, only for a
  first-person payment question. An explicit public `0x` address investigates
  that wallet; names alone never establish an address. Short financial
  follow-ups can reuse the previous lookup target within that session.
- A Base transaction hash or BaseScan transaction link traces that receipt.
  The service extracts a hash; it never fetches a visitor-supplied URL.
- Wallet history reuses
  [`DJUKE_EARNING_CONTRACTS`](../js/creator-earnings.mjs) and the existing public
  `/api/earnings/:address` index to locate receipts. Direct totals and unclaimed
  credits come from separate contract views at a confirmed Base block.
- The reader checks chain ID, waits three confirmations and compares receipts
  to their canonical block. It verifies at most twelve indexed transactions per
  question against actual recipient/amount/log-index/block evidence. Index
  descriptions, identity labels and track titles are not trusted as facts.
- **Not all-time/family-wide completeness:** cumulative direct totals cover only
  the listed DJuke v0.3/v0.5 contracts. The index lacks a start/error coverage
  manifest and excludes other deployments, including v0.4. Recent router payroll
  subtotals cover only receipt-verified candidates. Empty/behind indexes are not
  proof of no payments, and "latest indexed payment" is not necessarily latest
  on chain. Unclaimed credits, withdrawals and cumulative totals are separate.
- Transaction tracing recognizes native top-level ETH value, Base USDC/ART
  transfers, configured DJuke artist/playlist events and router fund/payout
  events. Internal ETH traces, arbitrary tokens and automatic multi-hop
  attribution are not included. Anyone can inspect a public transaction, but
  this does not establish who controls its addresses or that they are safe.
- Amounts use exact integer units and ethers `formatUnits`, not the existing
  two-decimal display formatter: 0.225 USDC must stay 0.225, not 0.23. Semantic
  payout events and token transfers describing the same money are never added
  together. Cumulative batch-fee events are not new charges.
- Evidence links include the transaction, Base block and relevant contracts,
  even if the model omits the chain source in its answer. The UI accepts only
  strict BaseScan transaction/address/block routes and the existing public
  GitHub code citations.

Public RPC/index calls use fixed HTTPS endpoints, a shared request deadline,
bounded receipts/events/context and existing authenticated concurrency/rate
limits. Failures are explicit; no zero-income fallback or signing methods exist.
No wallet lookup occurs for ordinary code questions. No extra model call is
added to discover tools, and no wallet alias roster is published.

The existing provider-consent notice now discloses requested public-chain
evidence: it may include connected or explicitly supplied wallet addresses,
amounts and public payment history. There is no separate per-lookup opt-in.
Evidence and lookup targets remain session-memory data, not SQLite routing
metrics or routine application logs. Public RPC/index operators receive the
requested address/hash; their own retention/access logs are outside this service.

Acceptance questions include connected-wallet latest/history, another public
wallet, the twelve-song batch's final settlement, failed/pending transactions,
stale/unavailable/empty indexes, and requests whose coverage is missing. Offline
tests do not establish live model answer quality. Enabling or deploying requires
steward review of the updated fingerprint and separate launch approval.

Reuse decision: adapt the existing committed creator-earnings contract registry,
fund labels and public index; reuse its event semantics and canonical receipt
comparison pattern from `discord-bot/payment-ledger.js`. The Canopy curated
`fund-ledgers` offer led to these concrete sources; no cross-repo extraction or
dependency is needed. The index's missing coverage manifest and its browser
formatter's rounding are explicit incompatibilities, not silently trusted
interfaces. Keep broader index/contract coverage as a follow-up rather than
claiming a tested whole-ecosystem integration.

## Access, privacy and shutdown

Before enabling Busking wallet migration, configure `DBUSKER_PROFILE_IDENTITY_URL` on this service to the **exact HTTPS `/api/wallet-migration/identity` endpoint on your trusted Busking worker**. Do not configure a client-supplied host. Deploy the worker endpoint before configuring the pilot; when configured, failed or malformed identity reads deny access rather than restoring an old grant. The pilot still uses its private `access.json`, not the contributor/payroll registry. Challenges, session creation and subsequent requests re-check the currently authorized wallet. An existing grant follows the profile without listing both wallets. If both already have independent invitations, the steward must review the conflict before linkage. Private reviews, prior usage, and steward commands remain bound to their actual wallets; the shared budget is not reset. No roster or private review data is published by the migration check.

### Wallet credits and voluntary review

The private persistent database now also contains `wallet_usage`: lowercase
signed-in wallet, reserved provider passes, summed input/output tokens, missing
usage, failed and cancelled pass counts. It contains no prompts, answers or
per-call timestamps. One **credit** is one reserved provider pass, not one
question or a dollar amount; Balanced may consume two. Reservations update the
global budget and wallet tally in the same SQLite transaction **before**
dispatch. A crash leaves that pass counted with unknown usage. Failed and
cancelled passes count; known provider usage on invalid/incomplete responses is
included. These are conservative service accounting totals, not invoice proof.

The migration records its start time and preserves existing global calls as
**legacy/unattributed**: old anonymous aggregate metrics cannot tell us which
wallet spent them. No budget is reset. A signed-in wallet can read only its own
`GET /usage` totals; the widget displays these on sign-in and refreshes after
answers/errors. There is no public roster or browser-accessible steward report.

For private operator reporting in the service shell:

```sh
DBUSKER_STATE_FILE=/var/data/state.sqlite node accounting-report.mjs
DBUSKER_STATE_FILE=/var/data/state.sqlite node accounting-report.mjs reviews
DBUSKER_STATE_FILE=/var/data/state.sqlite node accounting-report.mjs unknowns
```

The first prints totals and legacy attribution limits, **not conversations**.
The second is a deliberate private steward action that prints only voluntarily
shared exchanges and captured unknown questions; `unknowns` prints only the
latter. Do not copy any output into public issues or analytics. Local
equivalents are `npm run accounting:report`, `npm run reviews:report` and
`npm run unknowns:report`.

### Owner steward panel (left ankh → DBusker)

The owner wallet sees a **DBusker** item with his avatar in the left ankh menu.
It opens a monthly panel: questions asked, answered, couldn't answer,
clarified, deeper reviews, errors/cancelled and tokens; credit left this cycle
(provider dollar spend against `DBUSKER_MONTHLY_BUDGET_USD` when billing is
configured, otherwise "unavailable", plus the lifetime `DBUSKER_MAX_CALLS`
counter); handoff digest/approval; and the grouped list of questions DBusker
could not answer, most-asked first. Mark each **Trained ✓** or **Dismiss**, or
copy the month as Markdown for FAQ training. A trained question reopens if a
newer handoff still cannot answer it.

The panel calls `POST /steward` with a fresh personal-sign message
(`DBusker steward dashboard v1`, wallet, site origin, issued time, command).
The server accepts it only from `DBUSKER_OWNER_ADDRESS`, the configured site
origin and within five minutes; it works even while chat is paused. Opening
the panel is a read-only signature (no transaction); marking signs again.

The panel's question log is separate from the per-wallet capture above. Only
the question text from signed-in sessions is kept, after removing emails,
links, transaction hashes, wallets, ENS names, CIDs, handles, phone and long
numbers. No wallet, session, answer or exact time is stored: near-duplicates
are grouped per month with a count and first/last day, and entries are deleted
after 120 days. The consent text discloses this.

The latest successful provider-backed answer offers a collapsed **preview**
containing exactly one question, answer, public source links, routing receipt
and handoff digest. Opening it does not save anything. The clearly labeled
**Share this preview with the steward** button explicitly sends consent and a
server-held exchange ID. The server stores its own matching exchange, not a
client-supplied replacement. Earlier turns and raw chain-lookup evidence are not
stored. The preview notice discloses attached wallet, sharing time and 30-day
retention. Sharing is optional, idempotent and uses no AI credits.

Shared exchanges stay in `shared_reviews` on the existing private disk for up to
30 days (cleanup on access and while the service runs). The signed-in owner can
delete them through the list below chat, including after a fresh sign-in. Limits
are ten retained exchanges per wallet, 500 total, plus rate limiting. Deleting
or expiry removes them from the active inbox; provider/operator backups have
their own retention policies. Clearing chat is not deletion of a deliberately
shared exchange; use its delete button.

### Signpost answers and unknown-question capture

DBusker answers in a few short sentences and points visitors to where they can
check facts themselves (for example **My Playbacks** or Profile → **Total
earnings**) rather than reciting earnings totals. Chain evidence still supplies
transaction, block and contract links beneath the answer.

When DBusker abstains (the model returns `abstained=true`, or no approved
evidence is found and no provider call is made), the server stores that one
question, its reply, source links and routing receipt in `shared_reviews` with
`capture: "unknown"`, the signed-in wallet and capture time. The consent text
discloses this before sign-in. The response includes a `captured` receipt and the
widget lists it as an **Unanswered question** the owner can delete. Captures
share the 30-day expiry and 500-row total but have their own 50-per-wallet cap,
so they never use up the ten voluntary shares. When a cap is reached the
question is simply not captured. Chain clarification prompts, provider failures
and answered questions are not captured. Earlier turns and raw chain evidence
are never stored. Captures cost no extra credits.

No transcript publication, model training, prompt rewriting or policy activation
is introduced. Steward review of shared and captured questions can inform a
later explicitly approved handoff.

- Pilot supports ordinary externally owned accounts. Smart-contract wallets,
  delegated keys and universal-signature schemes are not supported yet.
- Sessions use random bearer tokens held only in browser memory. No tokens,
  prompts, signatures or addresses are placed in local storage or routine
  request logs. The dismissal preference alone uses local storage.
- Chat history stays in server memory, bounded to recent turns and a
  15-minute session. It is not sent to another session or saved to SQLite unless
  DBusker could not answer the question (captured as above) or the visitor
  deliberately shares an exchange through the separate preview.
  Closing the drawer does not sign out. **Clear chat & sign out**, consent
  withdrawal, account changes and disconnects clear the browser conversation
  and attempt server-session deletion. If offline, the session expires.
- Removing a wallet blocks its next protected request and aborts in-flight
  work within about one second. Pausing `access.json` does the same globally.
  A provider may still bill already-started work after a cancellation.
- Set `access.json.enabled=false` for an immediate operational pause; set
  `DBUSKER_ENABLED=false` and restart for a deployment-level disable. Also
  disable the site launcher if appropriate. None of these stops the radio.
- The allowlist and approval are private ignored files. Keep them out of
  static-site publishing and Git. Protect them and the database with host
  filesystem permissions. No on-chain allowlist is used.
- Human handoff is currently guidance/drafting only. Visitors choose whether
  and where to share it. No transcript is automatically sent to Discord,
  GitHub, a maintainer or another user.
- Chat access is not contributor reward enrollment, recipient approval or
  artist/pinner eligibility. The public Contributor Request form links a GitHub
  handle to a payout wallet publicly; DBusker must explain that before helping
  someone submit it. It cannot whitelist contributors or grant a bounty.

## Bounds and deployment

### Mode feedback and failed answers

Changing mode selects the route for the **next** submitted question; it never
resends a question, rewrites an existing answer or spends a provider call by
itself. The selector announces this, and the previous routing receipt is labeled
"Last answer". An unsuccessful chat request names the selected mode and keeps
the question editable.

Model failures expose fixed, safe categories: connection failure, provider HTTP
rejection, unreadable provider/answer JSON, refusal, incomplete response, output
limit and evidence-validation failure. The same category appears in operator
logs without provider bodies, prompts, answers, credentials or private reasoning.
An output-limit failure withholds the partial answer; it does not silently raise
the 800-token limit or buy another pass. Existing aggregate counters still record
these as failures, not successes. No automatic retry is added.

### Invitation-only launcher

The companion starts hidden. Once a wallet is connected to Base through the
existing site header, it checks `POST /invitation` on the separate DBusker API.
This sends that connected address and chain ID to the operator's service,
without a signature, chat content, model call or provider consent. The response
contains invitation status and an optional access mode, never the private
roster or a session credential. The launcher and the tour's **Ask DBusker**
action stay hidden until the invitation is confirmed. The tour action exits
the tour and opens the guide in one press. The guide starts independently of
the 3-D renderer.

[Open DBusker directly](https://thejollylama.github.io/DecentBusking/?dbusker=1)
skips the automatic tour. The link shows the existing wallet connection action,
Base or invitation guidance, or a retry on check failure. It opens the panel
only after a successful check, without starting a session on page load.
Wallet changes and page return recheck access; stale responses cannot reveal
the companion for another account. Server revocation still denies the very next
protected request, even if an old launcher remains visible until its next check.

This is discoverability, **not secrecy or authentication**: public frontend
code is visible to anyone, and someone who knows an address can query its
invitation status. In signed mode a valid, one-time wallet signature is required;
the server rechecks the private allowlist for chat. Do not publish invited
addresses in frontend configuration. Infrastructure access logging must not
capture request bodies, signatures or credentials.

The "Follow the white rabbit" shortcut reuses the site's newcomer, payroll,
playlist and collaborator teaching routes. It asks DBusker and reveals the
links, without signing or starting a tutorial or audio. Decorations are hidden
from assistive technology; shortcuts, information buttons and links remain
keyboard-accessible.

In the question box, **Enter** sends and **Shift+Enter** inserts a new line.
The arrow keys move the cursor instead of flying the camera. Enter used to
confirm text in an input method does not send the draft.

### Temporary open window

For a limited trial the operator can let **every wallet connected on Base** use
DBusker, not only invited wallets. It is off unless `DBUSKER_OPEN_ACCESS_UNTIL`
is set to an ISO time with a zone (for example `2026-06-01T00:00:00Z`); a value
more than 45 days ahead, or without a zone, stops the service from starting, so
the window can never be open-ended. When the time passes, new sessions are
refused and open sessions and in-flight answers end within about a second, with
no redeploy. Invited wallets are unaffected.

An open window removes only the invitation. The profile identity rules still
apply: the signing wallet must be the profile's *current* wallet, so a wallet
that was migrated away from stays denied, and an unreachable identity service
fails closed. `access.json` `enabled=false` remains the immediate kill switch
for everyone. `address-only` mode (if configured) still means no signature check
and no private review capture; sybil wallets are free in that mode, so the real
defences are the caps below.

Open wallets draw on a separate, capped pool as well as the lifetime
`DBUSKER_MAX_CALLS` budget, so strangers cannot use up the allowance that invited
wallets rely on:

| Setting | Default | Meaning |
|---|---|---|
| `DBUSKER_OPEN_WALLET_CALLS` | 20 | provider calls per wallet in this window |
| `DBUSKER_OPEN_TOTAL_CALLS` | 300 | provider calls by all open wallets in this window |

These counters belong to one window (keyed by its end time) and survive restarts;
a later window starts fresh, while `DBUSKER_MAX_CALLS` never refills. Every call
still costs real provider money: size the two caps to an amount you can afford.
`POST /invitation` adds `openUntil` while the window is open.

### Sharing the closed pilot without changing the radio

The invited deployment uses one separate Render web service, manual deploys,
Node 24.3.0, a 1 GB disk at `/var/data`, and
`DBUSKER_STATE_FILE=/var/data/state.sqlite`. The startup command loads a private
Render secret file; host environment variables override its local-only values.
Private access and approval files also live under `/etc/secrets`, not in Git.
The local model service was stopped before the existing SQLite budget and
aggregate metrics were transferred and compared by checksum. Do not start a
second spending service against a stale copy of that database.

The steward approved approximately $7.25/month base hosting at the checked
Render prices ($7 compute plus $0.25 for 1 GB disk), excluding model usage,
taxes and other account/usage charges. Recheck prices before future provisioning.
Remote invitation/origin/unsigned-access checks are not a substitute for a real
visitor signing in and reviewing the answers.

Adding `OPENAI_API_KEY` to Render alone is **not** a deployment. Create a
**separate** Node service for `agent-service`; do not add it to or restart the
existing radio/Discord service. Use Node >=24.3, install from the service's lock
file, and start `node server.mjs` with host-provided environment variables.
Configure its own HTTPS URL, port/host binding, exact HTTPS `DBUSKER_SITE_URL`,
enabled flag, private access/approval paths and persistent SQLite state path.
Supply the key only through host secrets; supply the reviewed private access
and matching approval files through private configuration, never static assets.

Choose the frontend URL first: wallet sign-in binds its domain/URI and CORS
allows only that origin. A feature-branch static preview or sanitized IPFS
export can point `dbusker.serviceUrl` at the new API. Prefer a stable HTTPS
pilot hostname or isolated CID subdomain gateway; do not upload the repository
root, private environment/configuration, database or dependencies to IPFS.
An IPFS link is public, even when chat is invite-only.

Keep one service replica and preserve the existing durable budget. Migrating
SQLite needs a consistent backup with the writer stopped or SQLite's backup
facility, not a casual copy of a live WAL database. Do not create a fresh
database simply to reset the allowance. Verify private-file exclusion, current
approval, invited/stranger checks, actual wallet sign-in and chat on the chosen
origin before sending invitations.

A preview leaves the main frontend deployment untouched. Putting the gated
launcher on the main site is still a frontend release, requiring the normal
review and deployment process. Either way, wallet hiding does not disable real
financial/radio controls elsewhere on a full-site preview. No radio process,
contracts, treasury permissions or broadcast configuration need change.

The pilot uses one Node process/replica with a persistent writable volume for
`state.sqlite` and private configuration. HTTPS must terminate at a trusted
reverse proxy. Set `DBUSKER_HOST=0.0.0.0` only when needed by the host. Do not
expose a public unauthenticated proxy to localhost or the wallet service.

The SQLite call allowance is durable and atomically reserved **before** each
provider request. `DBUSKER_MAX_CALLS` defaults to 100 lifetime requests for that
database, including failed/cancelled calls. Restarting does not refill it.
Do not delete the database to work around an exhausted allowance; a steward
must deliberately review spending before increasing the configured ceiling.

Additional bounds: at most three active calls, one per session; six requests
per wallet per minute; 20 provider calls per session, including deeper passes;
2,000-character questions; 28,000 UTF-8 bytes of instructions/evidence/context
per pass; 800 maximum output tokens per pass; 45-second whole-question model
deadline, shared by both passes. Challenge/signature endpoints are also IP-limited.
The service does not trust forwarded IP headers, so a reverse proxy can make
the sign-in limit shared by visitors. Review proxy-level limits before launch.

**A call/token envelope is not a dollar billing cap.** Confirm current model
pricing and provider spending controls, use a dedicated project, and select an
allowance you can afford at the maximum request size. Provider budget alerts
are not necessarily hard spending limits. Never describe this pilot as having
a verified monetary ceiling. Multi-replica session storage, external abuse
protection and expanded access require further work.

Responses are delivered as complete JSON answers after citation-ID validation,
not token-by-token streams. The UI explicitly shows a waiting state. This is
intentional for the first pilot: incomplete or invalid citations are not
presented as finished answers. Citation validation checks membership in the
approved excerpts; it does not prove that the prose accurately interprets them.
Human factual evaluation remains essential.

## French and Spanish

DBusker answers in the visitor's language. The model already handles French and
Spanish; the weak point was the evidence, which is English. Three small pieces
close the gap without a translation service:

- **Retrieval.** Matching folds accents (`é`→`e`, `ñ`→`n`), ignores French and
  Spanish filler words in the question, and `handoff/topics.json` carries French
  and Spanish aliases for the main topics (contribution, referrals, pinning,
  funds, jukebox and others). A matched topic pulls its English search terms, so a
  French question reaches the same evidence as its English twin.
- **Prompt.** A deterministic detector ([language.mjs](../agent-service/language.mjs))
  guesses French or Spanish from function words, accents and elisions
  (`j'ai`); only then is [languages.md](../agent-service/handoff/languages.md)
  added. A very short follow-up inherits the previous message's language.
  Anything else, including other languages, behaves exactly as before.
- **Fixed replies.** Standalone greetings and language checks such as
  "Parlez-vous français ?", "parle vous francaise?" and "¿Hablas español?"
  get a direct reply without a search, provider call or unanswered report.
  Short follow-ups inherit that language. A greeting followed by a real question
  still uses the evidence path, including the localized "I don't know" reply
  when no evidence matches.

**Filing an issue in your own language.** A visitor can describe an idea in French
or Spanish and ask DBusker to help. It asks short questions, then returns an
English version (labelled as translated, for the visitor to check) and the original
words, adds nothing the visitor did not say, and never posts for them. The
model-free **Report a bug on GitHub** helper's credential redaction now also knows
French and Spanish terms (`mot de passe`, `clé privée`, `contraseña`, `frase
semilla`, …). It remains best-effort: street-address redaction is English-only.

Limits: detection is a heuristic, not language identification; the site's own
buttons, greeting and starter questions are still English; retrieval stays lexical
over English text, so a question with no matching topic alias can find no evidence
and gets the translated "I don't know". Real answer quality in either language
needs a steward-led live check; offline tests stub the model.

## Community context and updating knowledge

The central frame is **how people participate and how value reaches them**.
For a quick, current map of earning and contribution routes, use the
[participation handoff](../agent-service/handoff/participation.md).

- Repo development: a useful issue/test, agreed bounty, contributor request,
  accepted work, queue and owner-authorized settlement are separate stages.
- IPFS: additional available community copies are useful. The current public
  guide documents weekly Base USDC rewards for approved, qualifying pinners;
  use the live IPFS panel for current node health and eligibility. A source
  snapshot cannot establish a visitor's status or guarantee a future payout.
- Top 10, Playback and Live Performance: explain their distinct qualification,
  allocation, review, funding, escrow/earmark and actual transfer/claim stages.
- DVert: distinguish campaigns and optional priority from settled fund deposits,
  then from final artist/builder payments. Trace evidence, not just percentages.
- DVert AI Ad Studio: when someone plans a project's debut or announcement ad,
  walk them through the [Studio playbook](DVERT-STUDIO.md) one step at a time:
  what each locked step needs, what to pin, which images the moving backdrop
  should travel through, line rewrites and what each paid action costs. In the
  Studio, DBusker drafts the weekly brief, storyboard and line rewrites only.
  It never spends Runway or ElevenLabs credits, submits a cut or mints; the
  owner clicks and confirms those. DBusker learns the playbook only after the
  steward adds it to an approved knowledge snapshot.
- DJuke, playlists, collaborators and albums: listener choices, save versus pay,
  personal versus radio, rights/consent, splits and version-specific delivery.
- Bunny tutorials: general tour, playlist hops, splits and the payroll/fund proof
  walkthrough are actual teaching sources, not invented UI instructions.
- Independent communities: help people learn enough to maintain their own
  beacon while respecting artists, attribution and operational independence.

For music questions, DBusker also reads the public, newest-first music catalog
and radio now-playing endpoint on demand. It receives at most the latest 25
catalog entries plus the current radio state, with their service timestamps.
This is not a complete archive search or a claim that every catalog item is
currently playing. If either live endpoint is unavailable or malformed, the
current-music answer fails closed instead of falling back to an old snapshot.

### Jolly, the seed, and handing responsibility onward

The [reviewable stewardship guide](../agent-service/handoff/stewardship.md)
recognizes **Jolly**, **TheJollyLaMa/thejollylama** and **jollyEast**, including
questions about "the one who made all this." These aliases and the seed image
are supplied by the steward in this handoff, not independently verified
identity/wallet facts. Public attribution comes from [NOTICE](../NOTICE),
which also credits contributors. DBusker must not invent a biography, attach
private wallets to a name, or erase other people's work.

The center of the seed is Jolly's picture of interdependence: roots sustain
shoots, shoots sustain roots; creative expression needs infrastructure and
infrastructure needs a community worth sustaining. Accountable resources
support that shared life and the next generation of independent centers.
It is not a token promise, a payout formula, a biological theory or a reason
the founder must remain indispensable. DBusker should offer the metaphor when
relevant, then a practical next step.

The assistant distinguishes duties from the person currently performing them:

| Surface | Documented dependency / next handoff question |
| --- | --- |
| Minting/catalog | [Owner-reviewed mint flow](../README.md); submission is not approval or a confirmed mint. |
| Artist/repo funds | [Payroll review and settlement](./PAYROLL.md), contributor/asset eligibility and [contract roles](./CONTRACTS.md); estimates or allocations are not unattended transfers. |
| Operator services | [Worker/Discord/IPFS setup](../discord-bot/README.md), scheduler/fulfiller role, uptime, gas, checkpoints and backups. |
| Releases and accounts | Inventory repository, frontend/backend, domain/DNS, Discord, storage, RPC, billing and incident-response custody with the operators. A code snapshot does not identify their current account holders. |
| DBusker itself | Steward-controlled invitations, provider account, approval/routing review and durable usage allowance; this pilot still supports EOA login only. |

This is a map of dependencies documented at the pinned baseline, **not** a
current ownership audit. DBusker cannot establish that Jolly personally holds
every role today or that another operator has already taken over.

For a new center, teach a staged fork: retain code licenses/NOTICE and credit;
use distinct branding unless separately permitted; ask artists about their
recordings. Start local/read-only. Choose the modules actually needed, establish
the new operators' own infrastructure, secrets and budgets, and deliberately
replace original origins, addresses, roles, channels and deployment settings
before enabling paid actions. Shared contracts remain a dependency; cloned code
does not copy treasury balances, approvals, accounts, users or content rights.
Independent contract deployment/configuration and rehearsed recovery are
separate work, not consequences of pressing Fork.

For multisig, do **not** say "change one address" or prescribe
`transferOwnership` for every contract. Inspect each version's verified source,
chain, current roles, role admins, pause/recovery powers and immutable settings.
Agree independent signers, threshold, recovery and emergency procedures with
the new community. Rehearse grant -> execute representative operations ->
verify authority/events -> retire old roles only after approval. Role grants
and old EOA powers must be checked individually.

The current [worker authorization](../discord-bot/ipfs-worker.js) includes
`verifyMessage` / `verifyTypedData` EOA recovery and comparisons with the
configured owner. A contract-wallet owner cannot satisfy those paths merely
by having one of its signers sign personally. Contract-signature validation
(such as ERC-1271 where appropriate), connection/proposal/execution UX,
receipt reconciliation and DBusker authentication need separate implementation
and tests. Time-sensitive worker actions may still need tightly scoped
automation rather than a multisig vote per song. Hosting, releases, storage,
curation and billing need their own shared operating arrangements.
**No multisig integration, role grant, signature or migration was performed
by adding this teaching guide.**

Stewardship text is fingerprinted with the handoff but appended to model
instructions **only** for matching founder, independence, governance or seed
questions and short topic-follow-ups. It uses the same topic matcher as public
retrieval, not another paid classifier. Unrelated playlist questions do not
pay for this extra context. It remains steward orientation, not a fabricated
GitHub source or an addition to the public snapshot. Project facts still need
actual retrieved public evidence. Both ordinary and deeper passes fit their
exact serialized context to the same 28,000-byte limit; evaluation checks run
against the fitted evidence, not the larger pre-trimming candidate set.

The drawer offers seven optional question starters. Selecting one only drafts
a question; it never signs, submits an issue, sends a prompt, makes a purchase
or enrolls anyone in a rewards program. No live model call is made before
consent and wallet authentication.
The same optional section links to the existing playlist, collaborator and fund
bunny guides plus public issue/contributor forms. Links open in new tabs and
the contributor link discloses its public wallet/handle association.

The [snapshot command](../agent-service/handoff.mjs) now enumerates the complete
public Git tree. Its [coverage policy](../agent-service/knowledge.mjs) indexes
eligible first-party source, tests, docs, workflows, markup/styles, licenses and
configuration. At public commit `951374b93d3875342d3bf269a834b984bf998ae6`,
**324 text files** are included. Every tracked file has a manifest entry with
its public blob identity, size and either chunk count or exclusion reason.

The **21 explicit exclusions** cover creative/binary assets, credential-style
files (including environment examples), dependency lockfiles, generated
operational reports and individual contributor/accounting records. A future
snapshot also excludes the generated knowledge file itself to avoid recursive
ingestion. These boundaries apply even to a closed, allowlisted trial:
restricted chat access is not a reason to ingest secrets or other people's
records. The snapshot contains public source text; it does not grant reuse
rights to artist recordings or brands.

**Repo-wide searchable context is not the whole repo in every prompt.** The
service builds a local term-frequency/inverse-frequency index at startup.
Queries include code-symbol/camel-case tokens, reviewed topic vocabulary,
specific entry-point evidence, and the previous user question for short
follow-ups. It supplies at most eight excerpts, at most three per file, each
at most 1,800 UTF-8 bytes. Total instructions/evidence/history retain the
28,000-byte request ceiling. Older conversation pairs are removed first while
retaining the latest pair; lower-priority evidence is then removed if needed,
and only then the latest conversation pair if it cannot fit. No-match queries supply no
invented fallback source. Evidence references remain commit/file/line anchored.
The byte check uses the exact serialized instructions/input shape sent to
Responses, including the evidence wrapper and JSON escaping; fixed request
options and the output schema are outside that context ceiling.

Apart from the bounded public catalog and radio state described above, repo
discussions, current issue/PR contents, live balances/deployments, other
repositories and uncommitted work are not included. Music access is not a full
archive search. Stale or conflicting version/deployment claims in public docs
must be identified, not reconciled by guessing. Public Git history cannot
establish whether a current bounty or a specific payout is available.

From `agent-service`, after fetching public `origin/main`:

```sh
npm run snapshot -- <full-public-commit-sha>
npm run review
npm run evaluate:retrieval
```

The command verifies the public DecentBusking origin and only accepts a commit
reachable from fetched `origin/main`. It reads committed public blobs, not
local working copies. Check that the
origin really is the public DecentBusking repository before capture.
The snapshot records commit, time, source file, line and public URL.
Snapshot creation does not approve it. Do not add credentials, personal records,
private Discord or local worktree content. Public-source availability does not
grant rights to republish contributed recordings or reuse branding.

## Validation and reuse decision

Run the focused checks from the repository root:

```sh
node --test agent-service/test/*.test.mjs test/tutorial.test.js test/header-layout.test.js
git diff --check
```

Tests use ephemeral wallets and stubbed provider calls. Corpus tests compare
every indexed excerpt to its exact public Git blob, account for every tree
entry and exclusion, exercise long UTF-8 line bounds, and verify topic/evidence
retrieval including obscure code symbols and short conversational follow-ups.
They also check that the actual evaluation evidence fits the request ceiling.
Other checks cover authentication,
nonce reuse/expiry, wrong domains, consent, isolation, revocation and active
cancellation, durable quotas, handoff approval, Responses request shape,
evidence validation, disabled UI, tour deferral and wallet changes. They do
not validate a production provider, real model answer quality or deployment.

Reuse: adapt [the shared wallet state](../js/wallet.js) and defer to
[the existing tour](../js/tutorial.js); do not introduce another wallet manager.
The Canopy agency map led to the Apache-2.0
`jolly-sim-siddhi/server/routes/simSiddhiChat.js` reference at public commit
`9d2ab578e71a9c6cf8357e3f391f98420ce07b05`. Its global thread and CommonJS/beta
API runtime were incompatible with isolated community sessions; no donor code
was copied. This dedicated ESM service uses a supported HTTP Responses boundary,
single-purpose SIWE sessions and bounded stateless calls. Preserve Busking's
[NOTICE](../NOTICE) and individual content/artist permissions.

This expansion adapts the app's own public `951374b` baseline:
[contributor policy](./PAYROLL.md),
[pinning implementation](../js/pinner-rewards.mjs),
[fund bunny](../js/fund-tour.mjs) and
[playlist/split bunny](../js/tutorial.js). No second reward policy, wallet
manager or tutorial engine is introduced. Receiving-app checks include exact
public-tree coverage, required evidence for community questions, and existing
tutorial/header regressions. Real model conversations remain a steward-led
private test, not a result of these automated checks.

Stewardship reuse decision: consulted Canopy's role/treasury leads, existing
Busking worktrees, issue #291 and open PRs; adapted this app's public
`951374b` [NOTICE](../NOTICE), [payroll policy](./PAYROLL.md),
[contract inventory](./CONTRACTS.md) and
[worker EOA authorization](../discord-bot/ipfs-worker.js). Read-only comparison
with ArtFi's `contracts/ArtFiSettlementRouter.sol` at `843e770` and
DecentMarket's `contracts/DecentNFT_v0.3.sol` at `0b9349a` confirmed the need
for role-specific review, not a universal ownership-transfer recipe.
Those are separate contract implementations, not tested multisig integrations;
unrelated donor work was untouched and no donor code or private account data
was copied into the corpus. Reused the existing topic matcher and exact-context
fitter; new code only selects the reviewed teaching context. Receiving-app
checks cover all aliases, concrete dependency/auth evidence, two-pass context
limits, changed-guide approval invalidation and existing onboarding behavior.
No live model answer or decentralized deployment is certified by these tests.

Routing reuse decision: need bounded model selection and reviewed operational
feedback without visitor transcript storage. Rechecked Canopy's curated map,
the receiving feature branch/worktrees, current public issue #291 and open PR
list, and `jolly-sim-siddhi/server/routes/simSiddhiChat.js` at `e643800`
(committed source; unrelated local donor changes were left untouched). That
route uses a global beta Assistants thread and logs message/delta content; it
does not provide this pilot's isolated, privacy-preserving bounded router.
Build the small router here, reusing Busking's own `modelContext`, public
retriever, approval digest, durable SQLite allowance and wallet session checks.
No donor code was copied, no shared package is justified, and no public Canopy
snapshot was updated from private findings. Receiving-app tests exercise all
modes, review limits, per-pass quotas, policy invalidation, aggregate schema
and exact recommendation thresholds. Live model quality/optimality is still
unmeasured and must not be inferred from stubbed tests.

Languages and open-window reuse decision: need DBusker to help a French and a
Spanish speaker, and to admit all Base wallets for a short trial. Reused this
service's own invitation grant, identity checks, approval digest, SQLite
allowance, issue helper and retriever; extended each in place. Consulted DLang
(`vocabulary packs fr/es`): it teaches vocabulary and has no domain aliases or
model prompting, so nothing was adopted; no other i18n layer was found under
`/Users/j/DevTree` (top level, excluding node_modules and worktrees). No donor
code was copied. Incompatibilities: the corpus and UI are English, and
`address-only` access proves no identity. Receiving-app tests cover the window's
start, end, caps, pause, migrated-wallet denial and settings validation; language
detection, French/Spanish retrieval and fixed replies; credential redaction; and
nine French/Spanish retrieval acceptance cases inside the 28,000-byte ceiling.
Live answer quality in French and Spanish is unmeasured until checked by a steward.
