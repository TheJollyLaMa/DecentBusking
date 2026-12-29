# Earn by pinning: keep the music, share the rewards

[📡 Open My node](https://thejollylama.github.io/DecentBusking/?pinning=mine) · [📌 Pinner's guide (all programs)](https://github.com/TheJollyLaMa/DecentCanopy/blob/main/wiki/Pinners-Guide.md) · [Wiki home](Home.md) · [Technical design](../docs/PINNER-NETWORK.md)

DecentBusking publishes a list of music to keep on IPFS, a network where a
content ID identifies an exact file or folder. **Each new pinner gives the songs
another independent home.** If one copy goes offline, others can still serve it.

Approved nodes that pass enough independent checks can earn weekly Base USDC.
New here? Run IPFS Desktop on the computer that will stay online. In **My node**,
choose **Pin music to my node**, then **Join with this node**. Joining signs a
free message; it does not pin the songs or approve the node. Keep IPFS running
while the owner verifies it. Already approved on this computer? Don't join again.

```mermaid
flowchart LR
  A["💻 Run IPFS Desktop"] --> B["📌 Pin the shared music"]
  B --> C["✍️ Join and sign"]
  C --> D["✅ Admin approves"]
  D --> E["🔍 Surprise checks, about hourly"]
  E --> F["💸 Weekly USDC share"]
```

## At a glance

| | |
| --- | --- |
| **What you keep** | Songs, albums and the public playlist record. **My node → Pin the music** shows the current number of content IDs (CIDs), not a download size. Leave room for new releases. |
| **What you need** | An awake computer running reachable IPFS Desktop or Kubo, disk space for the catalogue and growth, internet, and a Base wallet linked to Discord in **Profile**. The browser and wallet can close after setup; the node must keep running. |
| **What you earn** | A share of the weekly `dbusk-pinners` fund. It receives 8% of every song payment and an equal fifth of each DMTv radio fee after the creator's share. Each week, 100% of the fund's unreserved closing balance is split between qualified pinners, weighted by passed checks. |
| **Who can join** | Musicians and listeners. One Discord member = one wallet = one node. An admin approves every node. |
| **What it costs** | No fees and no gas. Joining is a free signature. You supply electricity, disk space and bandwidth. |

A Pinata account or a single click on **Pin** doesn't earn rewards on its own.
Rewards come from your own node answering our independent checks.

### Extra campaign bonuses

Watch **right ankh → DCal** for a published **Pin Reward Campaign**; its
**🛰 Open the IPFS pinning map** button opens the IPFS panel. There is
nothing extra to sign up for: while a campaign is open, every approved node is in it
automatically from the later of the campaign start and its approval, and a
qualifying bonus claim files itself for admin review. With no campaign running,
you can still qualify for the weekly fund.
Your **Profile → ✨ For you** banner card shows your qualifying days, daily checks
and any pending, approved or paid bonus. Campaigns have their own dates, required
days and limited winner slots.

A **qualifying day** is one full midnight-to-midnight New York day with at
least 20 independent checks and at least 90% passing **that day**. Only days
wholly inside the offer and your approved participation count. Partial days
do not count; the days need not be consecutive. Each campaign shows a **join-by** time: be
approved and pinning by then, or the campaign may end before you can count
enough days. Joining later can still qualify you for weekly USDC.

**Worked example.** An offer that runs from the 6th at noon to the 21st at
noon, New York time, and needs ten qualifying days: be approved and pinning by
the **end of the 10th**, because the 11th–20th are its last ten full days.
Its card also shows how many finishers can win, the reward per winner and the
claim deadline. Finishing a day is not a payout. Qualifying claims file
automatically for review, once per Discord-linked identity.

These optional promotional ETH payments (and NFT gifts only when explicitly
offered) are **in addition to**, not a replacement for, ordinary weekly USDC
pinning rewards. Being in a campaign is not a payment; verified qualification and
admin review/signing are still required.

## Choose your path

| Path | Best for | Rewards |
| --- | --- | --- |
| **1. Your everyday computer** | Most people. IPFS Desktop on Mac, Windows or Linux. | Yes |
| **2. An always-on box** | An old laptop, mini PC, Raspberry Pi 4/5 with an SSD, or a home server. The best uptime. | Yes |
| **3. Help without rewards** | Pin a copy to your own Pinata account from the IPFS button. It's a welcome backup, but we can't independently check that it's yours. | No |

🌳 The same node can also hold the Canopy: creator records, Supporter DNFTs and project sites. Canopy creators can join its program too; see the [Pinner's guide](https://github.com/TheJollyLaMa/DecentCanopy/blob/main/wiki/Pinners-Guide.md).

## Path 1: step by step

### 1. Install IPFS Desktop

Download it from [docs.ipfs.tech](https://docs.ipfs.tech/install/ipfs-desktop/)
and open it. In its settings, turn on **Launch at login**. If your computer's
firewall asks whether IPFS may accept incoming connections, choose **Allow**.

Turn off automatic sleep while plugged in, or your node can't answer checks:

- **Mac:** System Settings → Energy (or Battery → Options) → *Prevent automatic sleeping when the display is off*.
- **Windows:** Settings → System → Power → Sleep: *Never* when plugged in.

### 2. Let DecentBusking talk to your node

**Automatic local setup:** if you have [Node.js 22+](https://nodejs.org/) and
a [copy of DecentBusking](#the-sync-helper), open a terminal in that folder and run:

```sh
node discord-bot/community-pinner-client.js --setup
```

This makes a private backup of your existing configuration, adds only the
DecentBusking browser origin (without replacing your other origins), and enables
Kubo's built-in UPnP/NAT-PMP port mapping. It does not remove any pins, change
storage limits, expose your control API, or change router settings. The backup
contains your node identity: keep it private and do not upload it.
If you use a custom repository, set `IPFS_PATH` to that repository first.
Restart IPFS from its Desktop menu after applying the settings. Then run:

```sh
node discord-bot/community-pinner-client.js --diagnose
```

`Public` is ready for independent verification, not automatic enrollment or
approval. `Private` or `Unknown` needs the network checks below. A website cannot
bypass your computer's permission prompts, a router with mapping disabled, or
an ISP's carrier-grade NAT. No universal automatic port-opening is promised.

**Manual alternative:**

Your browser needs permission to read your node's ID and to pin your private
ownership marker. In IPFS Desktop open **Settings → IPFS Config**, find the
`"API"` section and make it look like this. Keep any other entries you
already have.

```json
"API": {
  "HTTPHeaders": {
    "Access-Control-Allow-Origin": ["https://thejollylama.github.io", "http://127.0.0.1:5001", "https://webui.ipfs.io"],
    "Access-Control-Allow-Methods": ["PUT", "POST", "GET"]
  }
},
```

Save, then restart IPFS from the IPFS Desktop menu. If your browser asks
whether the site may reach devices on your local network, allow it.

> Never add `"*"`, and never open port 5001 to the internet. Port 5001 controls
> your node; only this computer should reach it.

### 3. Check that the internet can reach you

Our checker must be able to retrieve data directly from your own node. Some
home routers set up the swarm connection automatically. Give a freshly started node about
10 minutes, then run:

- **Mac/Linux (Terminal):** `curl -s -X POST http://127.0.0.1:5001/api/v0/swarm/addrs/autonat`
- **Windows (PowerShell):** `curl.exe -s -X POST http://127.0.0.1:5001/api/v0/swarm/addrs/autonat`

`"reachability":"Public"` is a useful estimate, **not** proof that the platform
verifier can fetch your marker or music. If it says `Private` or `Unknown`:

- In your router's admin page, turn on **UPnP**, or forward port **4001**
  (TCP and UDP) to this computer.
- Mobile hotspots and some internet providers (carrier-grade NAT) can't accept
  incoming connections at all. Use [Path 2](#path-2-an-always-on-box) on a
  rented server instead.

### 4. Pin the shared music

The header’s **IPFS** button opens **◎ Network**: its stars show registered
nodes, their recent checks and the weekly pot. An online upload service does
**not** mean your node is verified or earning. Switch to **📡 My node** for
your checklist, pin controls, approval, checks and awards. The checker samples
music served by your own node. **Pinata backup** is an optional extra copy;
it does not earn.

The glowing **$** IPFS orb in the header opens the cost & earnings calculator:
computer (one-time), internet bill and share, power, other costs, the weekly
pot and the number of pinners sharing it, all editable. It draws a 1- or
2-year cumulative curve, green above zero and red below. It simply repeats this
week's pot and pinner count. The fund and the number of pinners change weekly, so
it is informational only, not a profit promise; each pinner decides when it is
worth staying online.

Pick one:

- **In the browser:** open [📡 My node](https://thejollylama.github.io/DecentBusking/?pinning=mine) → **🎵 Pin the music**.
  Choose **My node**, not **Pinata backup**, and press **Pin music to my node**.
  Keep the tab open until it reports the result. The first run depends on your
  connection and the current catalogue. Run it again after new releases or if
  items failed; it can reuse content already on disk.
- **Hands-free (recommended):** run the [sync helper](#the-sync-helper). It
  does the same job every 15 minutes with no browser tab.

Pinning never deletes anything. You can stop and resume at any time.

### 5. Join and get approved

1. Connect your Base wallet (MetaMask or similar) in the header. The **📡 My node**
   checklist shows whether Discord is linked; **Connect Discord** opens Profile at the
   link step. Sign for a code and run the displayed `/creator-link code:…` command
   in the DecentBusking Discord. If the checklist already shows your Discord name, skip this.
2. Open the **IPFS** button → **📡 My node** → **Join with this node** and sign. It's free, with
   no gas. Your node pins a small, random *ownership marker* locally, not on
   shared Pinata. The verifier must fetch that marker directly from your node.
3. Tell an admin in the DecentBusking Discord that you've joined. When they
   press **Verify node & approve**, our checker connects directly to your node
   and must find your marker. If approval fails, use **Check my setup** first.

### Ownership verification failed: Check my setup

If you see **Node ownership could not be verified** or **Peer could not serve
the selected IPFS blocks**, open **IPFS → My node → Check my setup**.
This signs a message, not a payment. It does not reset or approve the node.

The setup report separates your local peer ID, locally pinned enrollment
marker, IPFS's reachability estimate, the verifier's marker fetch and a music
sample. **Pinned locally is not the same as externally verified.** Even
**Public** reachability does not prove the verifier can transfer blocks.

- **Different peer:** use the registered IPFS Desktop node, or deliberately
  enroll its replacement.
- **Marker missing:** use **Replace missing node marker** and then request
  owner approval again. Your music and existing awards are not deleted.
- **Marker pinned, verifier fails:** keep the marker. Do not keep resetting it
  or sending payments. Allow IPFS through your firewall and router swarm
  TCP/UDP ports; never expose the API on port **5001**.
- **Public + pinned, but still failing:** keep the marker. A successful
  connection is not a successful block read. Give DBusker the error shown for
  the **marker** or **music** in the setup report, not a config backup or key.
  Setup tests do not count as weekly checks; scheduled checks start after owner approval.
- **Marker passes, music fails:** pin/update the music, then check again.

When the verifier retrieves the music, **My node** lights the music note and
hides the pin prompt. **Manage pins and backups** still lets you update your
copy after a release. The lit note confirms a recent sample, not the entire
archive or a payroll award. After approval, the stats show when the next
independent reward check is due (New York time).

DBusker can explain these steps and help file a bug report, but cannot approve
nodes, sign for you or certify live reachability from his knowledge snapshot.
Only the owner wallet can approve. Reward checks start after approval; merely
pinning the original archive does not create retroactive campaign credit.

#### After a power outage or router restart

Your approval, marker and pins survive an outage; you do not need to recreate
them. What usually breaks is the router's public port mapping: after a restart
the router may give IPFS a new external port, or none until IPFS asks again. If
the last check says **Registered IPFS peer is not reachable**:

1. Quit and reopen IPFS Desktop (or start it on the original computer) so your
   router maps a fresh public swarm port. Enable launch at login so it restarts
   with your computer.
2. Wait a minute or two until IPFS reports **Public** reachability (the command
   in [step 3](#3-check-that-the-internet-can-reach-you)).
3. Click **Check my setup**. It saves your new address for weekly reward checks.
4. Keep your marker: do not replace it, re-enroll or pay. Never forward or
   expose port **5001**.

Leave IPFS Desktop running; the website and wallet can be closed. The next
scheduled check tries the saved address and, if it cannot connect, looks for
a new public address for the same peer. Reconnecting the wallet cannot start
Desktop, change the router, or earn a check. The website recognizes your
approved wallet with a **green header dot**. The map shows a different thing:
whether the verifier could recently retrieve data. An amber music note means
**awaiting a successful check**, not “pin the archive again.”

If **Check my setup** says *Private*, *marker pinned*, and *music not tested*,
your local setup survived but inbound access hasn't been established. If that
persists after a restart, check the router's mapping (UPnP) for the **swarm**
TCP/UDP port to this computer.

**Relay-assisted setup check.** If the verifier cannot dial your node
directly, **Check my setup** also tries the relay routes your IPFS Desktop
advertises. A relay only introduces the verifier to your node: the marker and
music must then arrive over a direct, hole-punched connection from your own
peer, never from the relay. The report says when this happened. Weekly reward
checks still dial your node directly for now, so a relay-assisted pass means
the outage steps above are still needed. *Relay reached the peer, but hole
punching did not open a direct connection* means a strict router or firewall
blocked the direct path.

### 6. Stay on and earn

- About once an hour, at unpredictable times, a fresh checker connects only to
  your node. It asks for your marker and random pieces of a random item from
  the shared list. Only your own node can pass. Public gateways and Pinata
  copies don't count.
- The week closes **Monday 00:00 New York time**. You are **qualified** for
  that week's split when you have at least **20 checks**, at least **90%
  passed**, and one passed check in the final 24 hours. Until you have 20
  checks the panel shows a count (for example *1 of 20 checks this week*), not
  a percentage: one early pass is progress, not a 100% score.
- **Your share** = your passed checks ÷ all **qualified pinners’** passed checks × the week's
  unreserved pinner fund. Watch your running estimate in the IPFS panel.
  Estimates can change until the week closes.
- After the close, an admin pays the frozen weekly receipt in Base USDC with an
  owner-signed payroll transaction. The panel shows **awaiting payroll** and
  then **paid on Base**.

Twenty checks take about a day of uptime, so join by about Saturday to have a
chance at that week's close.

## The sync helper

The helper keeps your node in step with the shared list. Every 15 minutes it
pins anything new and never removes anything. It needs:

- [Node.js](https://nodejs.org/) 22 or newer.
- A copy of this repository. Use `git clone`, or **Code → Download ZIP** on GitHub.

No `npm install`, keys, wallet or secrets are needed.

```sh
git clone --depth 1 https://github.com/TheJollyLaMa/DecentBusking.git
cd DecentBusking
node discord-bot/community-pinner-client.js --watch
```

Brand-new songs may not be announced on the IPFS network yet. For those, the
helper downloads a *verified copy* (a CAR file) from Pinata's public gateway.
IPFS checks every block against its content ID, so a gateway can't slip in
different bytes. Set `PINNER_CAR_GATEWAY` to use another trustless gateway.
Each pinner who holds a song also makes it easier for the next pinner to fetch.

To update a clone, run `git pull`; for a ZIP download, get a fresh copy. Restart the helper afterwards.

### Start the helper automatically

Replace `/Users/YOU/DecentBusking` with your copy's folder, and the node path
with the output of `which node` (Mac/Linux) or `where node` (Windows).

#### Mac (launchd)

Save as `~/Library/LaunchAgents/com.decentbusking.community-pinner.plist`:

```xml
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>com.decentbusking.community-pinner</string>
  <key>ProgramArguments</key><array>
    <string>/opt/homebrew/bin/node</string>
    <string>/Users/YOU/DecentBusking/discord-bot/community-pinner-client.js</string>
    <string>--watch</string>
  </array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>30</integer>
  <key>StandardOutPath</key><string>/Users/YOU/Library/Logs/community-pinner.log</string>
  <key>StandardErrorPath</key><string>/Users/YOU/Library/Logs/community-pinner.err.log</string>
</dict></plist>
```

```sh
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.decentbusking.community-pinner.plist
tail -f ~/Library/Logs/community-pinner.log
```

#### Linux (systemd user service)

Save as `~/.config/systemd/user/community-pinner.service`:

```ini
[Unit]
Description=DecentBusking community pinner
After=network-online.target

[Service]
ExecStart=/usr/bin/node /home/YOU/DecentBusking/discord-bot/community-pinner-client.js --watch
Restart=always
RestartSec=30

[Install]
WantedBy=default.target
```

```sh
systemctl --user enable --now community-pinner
loginctl enable-linger "$USER"   # keep running after you log out
journalctl --user -u community-pinner -f
```

#### Windows (Task Scheduler)

Create a task triggered **At log on**. Under **Start a program**, browse to
`node.exe`. In **Add arguments**, enter
`"C:\Users\YOU\DecentBusking\discord-bot\community-pinner-client.js" --watch`,
using your actual folder. IPFS Desktop must also start at login.

## Path 2: an always-on box

1. Install [Kubo](https://docs.ipfs.tech/install/command-line/) (the IPFS
   command-line node), run `ipfs init`, and start `ipfs daemon` as a service.
   On a Raspberry Pi, keep the IPFS data on an SSD, not the SD card.
2. On that box, follow [the local setup step](#2-let-decentbusking-talk-to-your-node)
   for that Kubo repository, then restart the daemon. Keep the control API on
   loopback and preserve your other trusted origins.

3. Check reachability with `ipfs swarm addrs autonat`, as in step 3.
4. Run the [sync helper](#the-sync-helper) on the box.
5. Joining happens in your browser, which must reach the box's port 5001
   privately. Open an SSH tunnel from your laptop, then join while it's open:

   ```sh
   ssh -N -L 5001:127.0.0.1:5001 you@your-box
   ```

## Disk space

- The list grows with each new release. Allow several GB of headroom and
  monitor actual free space and your IPFS storage limit; CID counts are not byte counts.
- IPFS Desktop's automatic cleanup removes only *unpinned* cache. Your pinned
  music is never cleaned up.
- If your node also holds other content, raise its storage limit in IPFS Config
  (`Datastore.StorageMax`, default 10 GB).

## Privacy and safety

- You only hold content that is already public: songs, albums and the public
  playlist record. That record includes song credits, uploaders' Discord names
  and IDs, tip wallets, and play and vote tallies. It contains no private keys,
  passwords or message text.
- Like any peer-to-peer app, your node's internet (IP) address is visible to
  other IPFS peers. DecentBusking doesn't publish it. Public receipts show only
  your wallet, node ID, check counts and amounts. If that's a concern, use a
  rented server (Path 2).
- Never share your Pinata key or wallet recovery phrase, and never expose port 5001.
- Enrollment pins a random ownership marker on your node, not to shared Pinata.
  The verifier must retrieve it from that peer; never publish your node's private key or config backup.

## Troubleshooting

| You see | Try |
| --- | --- |
| *Detecting your IPFS Desktop peer…* fails, or *Failed to fetch* | Redo [step 2](#2-let-decentbusking-talk-to-your-node), restart IPFS and allow local-network access in the browser. |
| Approval says your node can't be reached | Check reachability in [step 3](#3-check-that-the-internet-can-reach-you), then use **My node → Check my setup** to see whether the external verifier can actually fetch the marker. |
| *Registered IPFS peer is not reachable* after a power cut or router restart | Follow [After a power outage or router restart](#after-a-power-outage-or-router-restart). Keep your marker. |
| *verified gateway copy failed: gateway returned 403* | The gateway did not supply that item. Retry the pin run or sync helper. If it persists, give DBusker the CID and error; a missing item can fail a sampled check. |
| *3 of 20 checks this week* | Normal for a new node or a new week. Checks run about hourly, so 20 takes about a day. Keep the computer awake and IPFS running; at 20 checks up to 2 may fail. |
| You reinstalled IPFS or suspect the marker is lost | Run **My node → Check my setup** first. Only use **Replace missing node marker** if the marker is missing or you're deliberately replacing the node. This returns it to pending approval; earlier awards are kept. |
| You want to use another wallet for the same node | Contact the owner **before** re-enrolling. A second wallet cannot claim an already registered peer or Discord identity while its old registration is active. Connecting a new wallet does not rewrite a frozen pinner receipt. |

## Questions

Ask DBusker or an admin in the [DecentBusking Discord](https://discord.gg/SCtcBggHPa). The
[technical design](../docs/PINNER-NETWORK.md) explains how the checks,
receipts and payouts work in detail.
