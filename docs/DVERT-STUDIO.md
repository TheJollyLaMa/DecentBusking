# DVert AI Ad Studio playbook

Make a project's debut or announcement ad for DBusk radio and DMTv, then send it to the
owner mint queue. This playbook is based on the first DecentCanopy ad. Use it for any
project in the Decent pipeline, without needing a developer.

Open it from a wallet that holds a **DVert Supporter** (#73) or **DecentBusking Supporter**
(#75) DNFT on Base, or from the owner wallet; withinthevacuum's wallet is also allowed. Press the 🎬 **Studio** button in
the DVert header. Every step has an ⓘ for details and a how-to line in its card.

Supporter holders see only their own ads and voices, and narrate with a voice made from their own locked reading.
Their paid AI steps (DBusker scripts, ElevenLabs voice, Runway scenes and moves) share a **$10 weekly budget per
wallet**, shown in the cost line; once used, paid steps pause until the oldest spend is a week old, and saving and
editing still work. A step that is already running finishes, so a week can end slightly over. The owner wallet has no
cap and sees every ad (holder ads are marked 👤 with their wallet).

## The eight steps

A step stays dimmed with 🔒 until the step before it is done. The banner above a locked
step says what is missing and has a button that jumps to it. The step bar marks
finished steps ✓ and glows on the next one.

| # | Step | You do | Done when | Opens |
|---|------|--------|-----------|-------|
| 1 | 🎬 **Direct** | Title, director's prompt (story, feeling, order, call to action), optional target length (15–120 s), playback buttons (websites and tokens; add each collaborator's site with ＋ Website; the Studio finds and previews the site's own icon, and asks for one when the site has none — resubmitting before the owner mints updates them, after minting they are fixed) | Title and prompt are filled | People, Storyboard |
| 2 | 🤝 **People, art & music** | ① Credit everyone who made something. ② Load the project's art and style. ③ Choose the song (optional: with none, the ad renders voice and scenes over silence). | Someone is credited | Voice; with lines, Preview |
| 3 | 🎙️ **Voice** | Choose a cloned voice, or record one reading and lock it | A voice is chosen or locked | — |
| 4 | 🗺️ **Storyboard** | ✨ Draft beats from the prompt, edit the lines, voice them | Every line has a take | Scenes, Preview |
| 5 | 🎨 **Scenes & motion** | Put a picture or recording on each beat. Tick 🖥 on screen recordings. Optionally film a moving backdrop. | A scene or backdrop exists | — |
| 6 | 🎞️ **Preview & render** | ① Hear one beat in the locked voice → ② voice the rest and render. Watch it, write notes, render again. | There is a current cut | Mint queue |
| 7 | 🪙 **Mint queue** | Set the editions and sale, then submit the cut you like | The cut is waiting in the owner mint queue | Promote, once minted |
| 8 | 📣 **Promote** | Run the ad on DVert radio; send it to your contacts with Decent OutReach | — | — |

Nothing is minted from the Studio. Submitting sends the cut, with every contributor's
files and credits, to the owner mint queue for approval. Ads are minted on Base only.
DBusker can explain any step, but DBusker does not spend credits, submit or mint.

On the radio, the ad's purchase, website and Supporter buttons appear only
during local playback, not while the listener is waiting to tune in or paused.

## Editions and sale (step 7)

Each ad chooses its own figures under **🪙 Editions & sale**:

- **Total editions**: how many copies of the token exist.
- **For sale together**: how many go into one shared pool. It follows half of the total until you edit it.
- **Price each (USDC)**: the price of one edition from the pool, on Base.
- **Shares**: each credited person with a Base wallet in People gets a share; they start even and must add up to 100%.
- **🎁 Donate 10% to A Decent Agency** (optional): 10% of all the editions go to decentagency.eth at the mint. The
  number for sale stays as entered and the collaborators keep the rest. It is a gift of tokens only; sale income
  and royalties are still shared between the collaborators.

The line under the fields says exactly what will happen. The editions not for sale go to the collaborators by
their shares. Sale income and the 10% resale royalty collect in one shared wallet for this ad; each collaborator
withdraws their own share whenever they like, without affecting anyone else. Buyers get a collectible edition with
permission to display and promote the ad, not copyright or a share of income.

After the mint, the pool is on sale in DecentMarket (the token button on the playing ad opens it). Each
collaborator sees a 🪙 card in **Profile → ✨ For you** with their share ready to withdraw, what they have
withdrawn so far and how many editions are left. **⬇ Withdraw** sends only their own share, with one confirmation.

Submitting takes **one wallet signature**. The worker pins the cut, its narration, the generated takes and scenes,
and a cover image (a frame from just after the opening fade) from its own copies; your Studio sign-in covers that.
The cover becomes the token's artwork, so the owner's mint needs no artwork chosen by hand.

Turn **Sell editions together** off to mint a single edition to yourself, as before. The figures are signed with
the submission. In the Admin panel mint queue the owner sees them and confirms twice: once to mint the editions,
once to open the sale. A retry never mints twice. The worker pins the token details under the queue sign-in, so
there is no upload signature. A request without a cover gets a still from its cut. The ad's row has an artwork
picker; use it only to replace the cover (a chosen file adds one upload signature).

## Promote (step 8)

**📣 Promote** opens once the owner has minted the submitted cut. It shows the token number and a link to its sale page.

1. **▶ Run on DVert radio**: choose the number of weeks and confirm. It costs 5 USDC a week on Base and puts the
   ad into the ordinary DVert rotation. Nothing is charged until you confirm in your wallet.
2. **☿ Decent OutReach**: click the banner to open the OutReach widget inside the Studio. In **Campaigns → New
   multi-project campaign** the minted ad fills in by itself: the email opens with the ad's cover, who made it,
   **▷ Watch the ad** and **△ Collect the commemorative token**, then each project's section and voicemail, and closes
   with an invitation to DecentCanopy. **New project → From DecentCanopy** fills a project in from its Canopy profile.
   For a single-project message, press **📋 Copy the ad opener** and paste it at the top. Contacts, email accounts and
   sending stay in OutReach on your side; the Studio never sees them. OutReach needs its own access Supporter token.

## Project art (step 2), in order

1. **Load**: type the project's ENS (for example `decentcanopy.decentagency.eth`), or
   choose the project's `assets/` folder. Both are only previews until you pin them.
2. **Check**: untick anything you don't want. Choose who made unnamed images. A library holds up to 64
   images; a bigger brand folder (up to 500) still opens whole, starts unticked, and the counter
   shows how many of the 64 you have ticked.
3. **③ 📌 Pin selected library**: pins the ticked images and a manifest. Only pinned
   images can be motion seeds, credited and minted. Pin before steps 4 and 5.
4. **④ 🎨 Use this style**: copies the style guidance into *Look & feel*. Every painted
   scene and backdrop move follows it.
5. **⑤ 🖼 Place selected on empty beats**: optional. It puts stills on beats that have no
   picture yet. Skip it for images you only want in the moving backdrop. A still on a beat
   covers the backdrop, unless that image is on the camera path: then it comes alive.

The library's manifest URI can be published in the ENS text record
`eth.decentagency.assets` from Canopy. The Studio then finds the whole art set by name
the next time.

## Voice (steps 3–4) without reading every line

1. On any storyboard beat, press 🎤 **Record a reading**, read the line, then stop and listen.
2. Press **Lock my reading for this ad**. It makes an ElevenLabs voice from that recording.
3. In step 6, **① Hear one beat in my locked voice** voices one beat and frames a preview.
4. If you like it, **② Voice the rest & render the ad** voices every other line in the same
   voice and renders the full cut. To change accent, record and lock a new reading.

## Moving backdrop (step 5)

The backdrop is one continuous film that travels from image to image. It plays on the
opening, finale and outro when no picture is on them, and behind every 🖥 screen recording.
Screen recordings keep their text sharp and blend into it at the edges and in dark areas.

The journey is spread over the whole ad, so the first image is what the ad opens on and the
last image is what it ends on. To make your opening and finale pictures move, put the
opening picture first and the finale picture last on the camera path. A still on a beat
whose image is on the path is replaced by the moving backdrop.

1. Pin the images first (step 2).
2. Click them in **📍 the order the camera should travel**. ↑ moves one earlier, ✕ removes it.
   Use 2–9 images.
3. Set seconds per move (3–15) and an optional camera direction.
4. The cost line shows what is new, at 9 credits per second per move. Changing the order only
   films new pairs; paid moves are kept.
5. Press **🎬 Film the moves** and approve the credits. Each move is saved as soon as it is
   filmed. If it stops part-way, pressing it again carries on.
6. Watch each move. **🔁 Film again** re-films just one move. The stitched backdrop appears below.
7. Render (step 6) to see it in the ad.

The first time the Kling look is used, film two images and render before filming the rest.

## Iterating without losing work

- **📝 Notes for this version** (step 6) is saved with the next render as its note.
- **🗂 Earlier cuts** keeps the last 3 final cuts beside the current one.
  **↩ Use this cut** swaps one back. A cut chosen this way can be submitted even if
  later edits are not in it. Check the credits when asked.
- Takes, paid moves and scenes are reused until the thing they depend on changes.
  If a render is out of date, the cut says so.
- **⧉ Copy as next ad** starts next week's ad from this one: people, voice, song, art,
  beats and backdrop come along. Renders and spend start fresh. Change the title and prompt.
- **Archive** hides a draft and keeps its files. **🗑 Delete** (archived ads only) removes it
  and any files no other ad uses.

## What it costs

Costs are shown before anything paid runs. Nothing paid runs without your click and confirm.

| Action | Provider | Cost |
|--------|----------|------|
| Draft beats, rewrite lines, weekly brief | DBusker (OpenAI) | < $0.01 each |
| Voice a line | ElevenLabs | characters of that line |
| Paint a still | Runway | ~8 credits |
| Animate a still | Runway | 5 credits per second |
| Moving backdrop | Runway (Kling 3.0, 720p) | 9 credits per second per move |
| Preview and render | Worker | free |

100 Runway credits ≈ $1. Runway work stops before the balance would drop under a
150-credit reserve. The 🧾 line at the bottom of the Studio shows what this ad has spent.
When Runway stops at the reserve, nothing is charged and finished work is kept. The status line
shows **➕ Top up Runway credits**, which opens the Runway developer portal (your organization →
Billing). API credits are separate from Runway app credits. Then press the same button again.

## Feature checklist

- [ ] Drafts: New ad (blank), Copy as next ad, switch (saves first), Archive and restore, Delete
- [ ] Locked steps with "opens after" banners, step bar with ✓ and next, a how-to line per step
- [ ] Status line stays visible at the bottom while scrolling
- [ ] Direct: weekly brief with DBusker, title, prompt, target length, playback buttons
      (website favicons and token links shown while the ad plays)
- [ ] People: contributors with wallet/ENS, roles, files and terms; DBusker/ElevenLabs/Runway marks
- [ ] Project art: ENS or folder, numbered Pin → Use style → Place, palette, Supporter art search
- [ ] Song: platform song picker that credits the artist, loop/bed/climax cues
- [ ] Voice: cloned voices, delivery presets, mic recorder, lock reading, reading guide
- [ ] Storyboard: timeline, beats, per-line take/record/upload, voice all
- [ ] Scenes: images/recordings by CID, upload, earlier DVerts, paint, animate, 🖥 screen recording
- [ ] Moving backdrop: ordered seeds, cost preview, film, re-film one move, stitched video
- [ ] Preview & render: quick cut, preview, notes, final render, earlier cuts and restore
- [ ] Credits: editable title-card credits, style, AI tools actually used
- [ ] Mint queue: per-ad editions, pool, price and shares; submit the current or a restored cut; upload a finished MP4

## Hangups from the first ad and how the Studio handles them now

| What went wrong | Now |
|-----------------|-----|
| Opening the Studio made duplicate drafts | Opening never creates a draft; New ad and Copy are explicit |
| Art checkboxes too small to click | 24 px checkboxes and a clickable filename row |
| A duplicate image blocked pinning | Exact duplicates are left out and the status line says how many |
| The style button failed silently | Errors show in the panel and the status line; retry works |
| 60 s vs 120 s length confusion | Target length field; the timeline shows "aim" and the maximum |
| Three art buttons, unclear order | Numbered ③ Pin → ④ Use style → ⑤ Place, with tooltips |
| Signing and the MetaMask "out of storage" warning | Opening asks for one sign-in signature per two-hour session (no transaction, no gas); it proves the owner wallet before private drafts and paid tools open. The storage warning was a stale MetaMask flag left from when the disk had been full; restarting the browser cleared it |
| A screenshot of a token used as reference art | Token links are playback buttons, never pictures in the video |
| "My recording" was an upload, not a recorder | 🎤 Record a reading in the browser, then lock it |
| Reading every line by hand | Lock one reading, hear one beat, then voice the rest |
| Render ran out of memory | Render is tuned for the 2 GB worker; measured before each release |
| Skipping guitar notes in the bird loop | The loop is cut before the guitar and crossfaded |
| The screen recording looked like a square overlay | 🖥 recordings blend into the backdrop at the edges and in dark areas |
| Credits covered the title; credits looked boxy | Credits start at the finale, in a style that suits the ad |
| The credits ticker showed only its tail | Each credit is its own title card, timed to fit, lit by the scene behind it |
| An AI credit over an artist's picture looked like the AI made it | A person's card shows over their own work; ElevenLabs and Runway cards keep off people's pictures |
| Narration fell behind the screen recording | A recording slows down while its line is read, so the next line starts on its own step |
| Opening and finale stills stayed frozen | A still whose image is on the camera path plays the moving backdrop |
| Song competed with the voice | The song stays quiet under the voice and swells after the last line |
| No way to revise without losing the last cut | Notes per version, 3 earlier cuts, restore |
| Status messages far from the buttons | The status line stays at the bottom of the view |
| Canopy-only buttons | Quick cut, 🖥 and the backdrop work for any project |

## Asking DBusker for help

DBusker can explain each step, suggest a prompt or beat order, and point to the right
button. Ask it in Discord. For example:

- "DBusker, help me plan a debut ad for *ProjectName*. Here is what it does…"
- "Which images should the moving backdrop travel through, and in what order?"
- "Rewrite these lines to fit 8 seconds each."
- "What's left before I can render?"

Inside the Studio, DBusker drafts the weekly brief, the storyboard and line rewrites.
DBusker does not spend credits, change wallets, submit or mint. Those stay with the owner.

### Next ad, step by step

1. Open the last ad, press **⧉ Copy as next ad**, change the title and prompt.
2. In step 2, load the new project's ENS or `assets/` folder, pin it and use its style.
   Credit its people and choose its song.
3. Lock a reading, or keep the copied voice.
4. ✨ Draft the storyboard, then edit the lines.
5. Place recordings and stills, tick 🖥 on screen recordings, and film the backdrop if wanted.
6. ① Hear one beat → ② render. Watch, write notes, render again until it feels right.
7. Submit the cut. The owner approves the mint on Base.
