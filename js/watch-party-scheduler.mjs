// Public watchParty scheduler: drop a video link on a free slot and pay the current Base USDC rate.
import { ensureBaseNetwork, approvalNotice, waitForAllowance } from './base-chain.mjs';
import { BASE_USDC_ADDRESS } from './settlement-funds.mjs';
import { watchPartyVideo, watchPartyVideoKey, watchPartyEndUtc } from './watch-party-plan.mjs';
import { formatVideoLength, parseVideoLength, youtubeDurationFromPlayer, droppedYoutubeLink, archiveVideoInfo, watchPartyThumbnail,
  watchPartyVideoLink } from './youtube-video.mjs';
import {
  WATCH_PARTY_BOOKING_MAX_SECONDS, WATCH_PARTY_HORIZON_MS, WATCH_PARTY_SLOT_STEP_MS, WATCH_PARTY_UNIT_SECONDS,
  watchPartyPriceUnits, watchPartySlotStarts, watchPartyQuickStarts, watchPartyBookingRuleError, watchPartyNextStart,
  validWatchPartyRate, watchPartyEscrowAbi,
} from './watch-party-booking.mjs';

const USDC_ABI = ['function allowance(address,address) view returns(uint256)', 'function approve(address,uint256) returns(bool)',
  'function balanceOf(address) view returns(uint256)'];
const PENDING_KEY = 'decentbusking:watch-party-booking';
const dayLabel = new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
const timeLabel = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
const weekdayLabel = new Intl.DateTimeFormat(undefined, { weekday: 'short' });
const hourLabel = new Intl.DateTimeFormat(undefined, { hour: 'numeric' });
const DAY_MS = 86400_000;
const QUICK_JUMPS = [['~15m', 15], ['~30m', 30], ['~1h', 60], ['~2h', 120]];

function node(tag, text, className) {
  const element = document.createElement(tag);
  if (text !== undefined) element.textContent = text;
  if (className) element.className = className;
  return element;
}
export const watchPartyDollars = units => `$${(Number(units) / 1e6).toFixed(6).replace(/\.?0+$/, '')}`;
const dollars = watchPartyDollars;

export function initWatchPartyScheduler({ button, base, escrowAddress }) {
  if (!button || !base || !/^0x[0-9a-f]{40}$/i.test(escrowAddress || '')) return;
  button.hidden = false;
  const dialog = node('dialog', undefined, 'watch-party-scheduler');
  dialog.setAttribute('aria-labelledby', 'watch-party-scheduler-title');
  document.body.append(dialog);

  let state = null;
  const priceUnits = seconds => state?.pricingVersion === 2 && !validWatchPartyRate(state.unitPrice)
    ? null : watchPartyPriceUnits(seconds, state?.pricingVersion ?? 1, state?.unitPrice);
  let video = null;
  let page = 0;
  let chosen = null;
  // "Next" is re-timed at payment, so time spent in the dialog never pushes it past the song.
  let chosenNext = false;
  let songEndsAt = null;
  let busy = false;
  let lookupId = 0;
  let scrollGrid = true;

  const head = node('header', undefined, 'wps-head');
  const title = node('h3', '📺 watchParty');
  title.id = 'watch-party-scheduler-title';
  const infoButton = node('button', 'i', 'wps-info');
  infoButton.type = 'button';
  infoButton.setAttribute('aria-label', 'How watch parties work');
  const close = node('button', '×', 'wps-close');
  close.type = 'button';
  close.setAttribute('aria-label', 'Close watchParty scheduler');
  head.append(title, infoButton, close);

  const info = node('div', undefined, 'wps-popup');
  info.hidden = true;
  const pricingInfo = node('p', '💵 Legacy pricing: $1 per started 5 minutes, up to 2 hours.');
  info.append(pricingInfo);
  for (const [icon, text] of [
    ['🏛️', 'YouTube links, or public-domain films and clips from archive.org.'],
    ['🎵', 'The song on air finishes, then your video plays for everyone. Videos over 10 minutes get one commercial before and after.'],
    ['↩️', 'Aired time is charged at your booked pricing rules; the rest is refunded. Cancelled parties are refunded in full.'],
    ['🔟', 'After the party, half goes to the Top 10 fund and half to the Playback fund.'],
    ['🕛', 'Videos of 30 minutes or more need 12 hours notice. Book up to 14 days ahead.'],
  ]) info.append(node('p', `${icon} ${text}`));

  const steps = node('ol', undefined, 'wps-steps');
  const stepItems = ['🔗 Drop a link', '🗓️ Pick a slot', '💵 Pay & book'].map(text => steps.appendChild(node('li', text)));

  const drop = node('label', undefined, 'wps-drop');
  const link = node('input');
  link.type = 'url';
  link.placeholder = 'Paste or drop a YouTube or archive.org link';
  link.setAttribute('aria-label', 'YouTube or Internet Archive link');
  drop.append(node('span', '▶', 'wps-drop-icon'), link);

  const card = node('div', undefined, 'wps-card');
  card.hidden = true;
  card.draggable = true;
  card.title = 'Drag onto a free time in the week, or tap a time';
  const thumb = node('img');
  thumb.alt = '';
  const cardText = node('div');
  const cardTitle = node('strong');
  const cardMeta = node('span');
  const cardHistory = node('span', '', 'wps-history');
  cardHistory.hidden = true;
  const lengthInput = node('input');
  lengthInput.placeholder = 'h:mm:ss';
  lengthInput.setAttribute('aria-label', 'Video length');
  lengthInput.hidden = true;
  cardText.append(cardTitle, cardMeta, cardHistory, lengthInput);
  card.append(thumb, cardText);

  const soon = node('section', undefined, 'wps-soon');
  const soonTitle = node('h4', '', 'wps-section-title');
  const jumps = node('div', undefined, 'wps-jumps');
  const quick = node('div', undefined, 'wps-quick');
  soon.append(soonTitle, jumps, quick);
  const week = node('section', undefined, 'wps-week');
  const weekNav = node('div', undefined, 'wps-week-nav');
  const prevWeek = node('button', '‹', 'wps-week-step');
  prevWeek.type = 'button';
  prevWeek.setAttribute('aria-label', 'Earlier week');
  const weekTitle = node('h4', '', 'wps-section-title');
  const nextWeek = node('button', '›', 'wps-week-step');
  nextWeek.type = 'button';
  nextWeek.setAttribute('aria-label', 'Later week');
  weekNav.append(prevWeek, weekTitle, nextWeek);
  const grid = node('div', undefined, 'wps-grid');
  grid.setAttribute('role', 'grid');
  grid.setAttribute('aria-label', 'Week calendar of watch party start times');
  week.append(weekNav, grid);
  const pay = node('button', 'Pick a video and a time', 'wps-pay');
  pay.type = 'button';
  pay.disabled = true;
  const message = node('p', '', 'wps-message');
  message.setAttribute('role', 'status');
  message.setAttribute('aria-live', 'polite');
  dialog.append(head, info, steps, drop, card, soon, week, pay, message);

  const say = (text, error = false) => { message.textContent = text; message.classList.toggle('error', error); };
  const seconds = () => video?.lengthSeconds || null;

  const busyWindows = () => state?.busy || [];
  const pageCount = Math.floor(WATCH_PARTY_HORIZON_MS / DAY_MS / 7) + 1;
  const choose = startUtc => { chosen = startUtc; chosenNext = false; render(); };
  const nextStart = () => watchPartyNextStart({ videoSeconds: seconds(), songEndsAt, busy: busyWindows(), now: Date.now() });
  const songEnd = nowPlaying => {
    const length = Number(nowPlaying?.expectedMs);
    if (!(length > 0)) return null;
    const position = Number(nowPlaying.positionMs);
    return Number.isFinite(position) ? Date.now() - position + length : Number(nowPlaying.startedAt) + length;
  };
  document.addEventListener('dbusk-radio-state', event => {
    const previous = songEndsAt;
    songEndsAt = songEnd(event.detail?.nowPlaying);
    // A new song changes "After this song"; small position drift does not.
    if (dialog.open && !busy && Math.abs((songEndsAt ?? 0) - (previous ?? 0)) > 5_000) render();
  });

  // Near now: one pill per full play of this video, back to back, plus jump buttons.
  function renderSoon() {
    const length = seconds();
    const picks = length ? watchPartyQuickStarts({ videoSeconds: length, busy: busyWindows(), now: Date.now() }) : [];
    soonTitle.textContent = !length ? '⚡ Soonest · drop a link first'
      : picks.length ? `⚡ Soonest · each pill is one ${formatVideoLength(length)} play` : '⚡ Soonest · nothing free soon, use the week below';
    jumps.replaceChildren();
    quick.replaceChildren();
    const next = length ? nextStart() : null;
    const nextJump = node('button', next?.afterThisSong ? '⚡ After this song' : '⚡ Next', 'wps-jump');
    nextJump.type = 'button';
    nextJump.disabled = !next;
    if (next) nextJump.title = `${dayLabel.format(new Date(next.startUtc))} · ${timeLabel.format(new Date(next.startUtc))}`;
    nextJump.setAttribute('aria-pressed', String(chosenNext));
    nextJump.addEventListener('click', () => { chosen = next.startUtc; chosenNext = true; render(); });
    jumps.append(nextJump);
    let previous = null;
    for (const [label, minutes] of QUICK_JUMPS) {
      const target = picks.find(pick => Date.parse(pick.startUtc) >= Date.now() + minutes * 60_000);
      const jump = node('button', label, 'wps-jump');
      jump.type = 'button';
      jump.disabled = !target || target === previous;
      if (target) jump.title = `${dayLabel.format(new Date(target.startUtc))} · ${timeLabel.format(new Date(target.startUtc))}`;
      jump.setAttribute('aria-pressed', String(Boolean(target) && chosen === target.startUtc));
      jump.addEventListener('click', () => choose(target.startUtc));
      jumps.append(jump);
      previous = target || previous;
    }
    for (const pick of picks) {
      const from = new Date(pick.startUtc);
      const pill = node('button', timeLabel.format(from), 'wps-pill');
      pill.type = 'button';
      pill.title = `${dayLabel.format(from)} · ${timeLabel.format(from)} – ${timeLabel.format(new Date(pick.endUtc))}`;
      pill.setAttribute('aria-pressed', String(chosen === pick.startUtc));
      pill.addEventListener('click', () => choose(pick.startUtc));
      quick.append(pill);
    }
    jumps.hidden = !picks.length && !next;
  }

  function pageDates() {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const dates = [];
    for (let offset = page * 7; offset < page * 7 + 7 && offset * DAY_MS <= WATCH_PARTY_HORIZON_MS; offset++) {
      const date = new Date(today);
      date.setDate(date.getDate() + offset);
      dates.push(date);
    }
    return dates;
  }

  async function dropOnCell(event, date, startUtc) {
    event.preventDefault();
    const dropped = droppedYoutubeLink(event.dataTransfer);
    if (dropped) { link.value = dropped; await look(); }
    const fresh = watchPartySlotStarts(date, { videoSeconds: seconds(), busy: busyWindows(), now: Date.now() })
      .find(item => item.startUtc === startUtc);
    if (fresh?.free) choose(startUtc); else say(fresh?.reason || 'That time is not free.', true);
  }

  // Later: days side by side, 15-minute rows; shows and too-soon times are barred, a video-long ghost follows the pointer.
  function renderWeek() {
    const keep = grid.scrollTop;
    grid.replaceChildren();
    const dates = pageDates();
    const now = Date.now();
    weekTitle.textContent = `🗓️ ${dayLabel.format(dates[0])} – ${dayLabel.format(dates.at(-1))}`;
    prevWeek.disabled = page === 0;
    nextWeek.disabled = page >= pageCount - 1;
    grid.style.setProperty('--wps-cols', String(dates.length));
    grid.append(node('span', '', 'wps-corner'));
    dates.forEach((date, column) => {
      const head = node('span', undefined, 'wps-dayhead');
      head.style.gridColumn = String(column + 2);
      head.append(node('b', column + page * 7 === 0 ? 'Today' : weekdayLabel.format(date)), node('small', String(date.getDate())));
      grid.append(head);
    });
    const span = Math.max(1, Math.ceil((seconds() || WATCH_PARTY_UNIT_SECONDS) * 1000 / WATCH_PARTY_SLOT_STEP_MS));
    const length = (seconds() || WATCH_PARTY_UNIT_SECONDS) * 1000;
    const chosenAt = chosen ? Date.parse(chosen) : null;
    let firstRow = null;
    let pickedRow = null;
    const columns = dates.map((date, column) => {
      const slots = watchPartySlotStarts(date, { videoSeconds: seconds(), busy: busyWindows(), now });
      const cells = slots.map((slot, row) => {
        const at = Date.parse(slot.startUtc);
        const cell = node('button', undefined, 'wps-cell');
        cell.type = 'button';
        cell.style.gridColumn = String(column + 2);
        cell.style.gridRow = String(row + 2);
        if (new Date(at).getMinutes() === 0) cell.classList.add('hour');
        cell.classList.add(slot.free ? 'free' : slot.taken ? 'taken' : 'blocked');
        cell.disabled = !slot.free;
        const when = `${dayLabel.format(new Date(at))} · ${timeLabel.format(new Date(at))}`;
        cell.title = slot.free ? `${when} · free` : `${when} · ${slot.reason || 'Taken'}`;
        cell.setAttribute('aria-label', cell.title);
        if (chosenAt !== null && at < chosenAt + length && at + WATCH_PARTY_SLOT_STEP_MS > chosenAt) {
          cell.classList.add('picked');
          pickedRow ??= row;
        }
        if (slot.free && firstRow === null) firstRow = row;
        cell.addEventListener('click', () => choose(slot.startUtc));
        cell.addEventListener('mouseenter', () => ghost(column, row, true));
        cell.addEventListener('mouseleave', () => ghost(column, row, false));
        cell.addEventListener('dragenter', () => ghost(column, row, true));
        cell.addEventListener('dragover', event => { if (slot.free || !video) event.preventDefault(); });
        cell.addEventListener('dragleave', () => ghost(column, row, false));
        cell.addEventListener('drop', event => { ghost(column, row, false); void dropOnCell(event, date, slot.startUtc); });
        grid.append(cell);
        return cell;
      });
      return cells;
    });
    function ghost(column, row, on) {
      const cells = columns[column];
      if (on && cells[row].disabled && video) return;
      for (let index = row; index < Math.min(cells.length, row + span); index++) cells[index].classList.toggle('ghost', on);
    }
    const rows = Math.max(...columns.map(cells => cells.length));
    const reference = dates[columns.findIndex(cells => cells.length === rows)];
    for (let row = 0; row < rows; row += 4) {
      const at = new Date(reference.getTime());
      at.setMinutes(row * 15);
      const label = node('span', hourLabel.format(at), 'wps-hour-label');
      label.style.gridRow = `${row + 2} / span 4`;
      grid.append(label);
    }
    const target = pickedRow ?? firstRow;
    if (scrollGrid && target !== null) {
      const cell = columns.map(cells => cells[target]).find(Boolean);
      const header = grid.querySelector('.wps-dayhead');
      grid.scrollTop = Math.max(0, (cell?.offsetTop || 0) - (header?.offsetHeight || 0) - 22);
    } else {
      grid.scrollTop = keep;
    }
    scrollGrid = false;
  }

  prevWeek.addEventListener('click', () => { page = Math.max(0, page - 1); scrollGrid = true; render(); });
  nextWeek.addEventListener('click', () => { page = Math.min(pageCount - 1, page + 1); scrollGrid = true; render(); });

  // A pick made for another video (or before a show was booked) drops away instead of failing at payment.
  function pickStillFree() {
    if (!chosen || !seconds()) return true;
    if (watchPartyBookingRuleError({ startUtc: chosen, videoSeconds: seconds() })) return false;
    const start = Date.parse(chosen);
    const end = Date.parse(watchPartyEndUtc(chosen, seconds()));
    return !busyWindows().some(item => Date.parse(item.startUtc) < end && Date.parse(item.endUtc) > start);
  }

  function render() {
    if (chosenNext) {
      chosen = nextStart()?.startUtc || null;
      chosenNext = Boolean(chosen);
    } else if (!pickStillFree()) chosen = null;
    renderSoon();
    renderWeek();
    const units = seconds() ? priceUnits(seconds()) : null;
    stepItems[0].classList.toggle('done', Boolean(video && seconds()));
    stepItems[1].classList.toggle('done', Boolean(chosen));
    const ready = Boolean(video && units && chosen && state?.enabled && !busy);
    pay.disabled = !ready;
    pay.textContent = busy ? 'Booking…' : !state?.enabled ? 'Booking opens soon'
      : units && chosen && chosenNext ? `💵 Pay ${dollars(units)} USDC · ${nextStart()?.afterThisSong ? 'after this song' : `next · ${timeLabel.format(new Date(chosen))}`}`
        : units && chosen ? `💵 Pay ${dollars(units)} USDC · ${dayLabel.format(new Date(chosen))} · ${timeLabel.format(new Date(chosen))}`
        : units ? '🗓️ Pick a time' : 'Pick a video and a time';
  }

  function showVideo() {
    card.hidden = !video;
    if (!video) return;
    thumb.src = watchPartyThumbnail(video);
    cardTitle.textContent = video.title || (video.archiveId ? 'Internet Archive video' : 'YouTube video');
    const units = seconds() ? priceUnits(seconds()) : null;
    cardMeta.textContent = video.embeddable === false
      ? (video.archiveId ? '⛔ No playable video file in this item' : '⛔ This video cannot play on other sites')
      : seconds() ? `⏱ ${formatVideoLength(seconds())} · ${units ? dollars(units)
        : seconds() > WATCH_PARTY_BOOKING_MAX_SECONDS ? 'over 2 hours' : 'price unavailable'}` : '⏱ Enter the length';
    lengthInput.hidden = Boolean(seconds()) && !video.manualLength;
  }

  // How the community took this video at earlier parties, so a booker can see what lands.
  async function showHistory(request) {
    cardHistory.hidden = true;
    try {
      const response = await fetch(`${base}/api/watch-party/votes?video=${encodeURIComponent(watchPartyVideoKey(video))}`, { cache: 'no-store' });
      const body = response.ok ? await response.json() : null;
      if (request !== lookupId || !body?.allTime) return;
      const { up, down, plays } = body.allTime;
      cardHistory.textContent = plays || up || down
        ? `📈 ${plays} ${plays === 1 ? 'airing' : 'airings'} · 👍 ${up} · 👎 ${down}` : '✨ Never aired here yet';
      cardHistory.hidden = false;
    } catch { /* history is optional */ }
  }

  async function look() {
    const parsed = watchPartyVideo(link.value);
    if (!parsed) { if (link.value.trim()) say('Drop a YouTube or archive.org video link.', true); return; }
    const current = video && watchPartyVideo(video);
    if (current?.source === parsed.source && current.id === parsed.id) return;
    const request = ++lookupId;
    video = parsed.source === 'archive' ? { archiveId: parsed.id, title: '', lengthSeconds: null }
      : { youtubeId: parsed.id, title: '', lengthSeconds: null };
    showVideo();
    void showHistory(request);
    say('Looking up the video…');
    if (parsed.source === 'archive') {
      const info = await archiveVideoInfo(parsed.id);
      if (request !== lookupId) return;
      video = info ? { ...video, ...info } : { ...video, embeddable: false };
      if (video.embeddable === false) say(info ? 'This archive.org item has no video file we can play.' : 'That archive.org item is not available.', true);
      else if (video.lengthSeconds > WATCH_PARTY_BOOKING_MAX_SECONDS) say('Watch parties can be up to 2 hours long.', true);
      else say('');
      if (video.embeddable === false) video.lengthSeconds = null;
      showVideo();
      render();
      return;
    }
    const id = parsed.id;
    try {
      const response = await fetch(`${base}/api/watch-party/youtube?url=${encodeURIComponent(link.value.trim())}`);
      const body = await response.json().catch(() => ({}));
      if (request !== lookupId) return;
      if (response.ok) video = { ...video, ...body, youtubeId: id };
    } catch { /* the player below still reads the length */ }
    if (!video.lengthSeconds) {
      const length = await youtubeDurationFromPlayer(id);
      if (request !== lookupId) return;
      if (length) video.lengthSeconds = length;
      else video.manualLength = true;
    }
    if (video.embeddable === false) say('This video does not allow playing on other sites. Try another.', true);
    else if (!video.lengthSeconds) say('YouTube did not report a length. Enter it on the card.');
    else if (video.lengthSeconds > WATCH_PARTY_BOOKING_MAX_SECONDS) say('Watch parties can be up to 2 hours long.', true);
    else say('');
    if (video.embeddable === false) video.lengthSeconds = null;
    showVideo();
    render();
  }

  // `quiet` is the background refresh while the panel is open: no scroll jump, and a failed poll keeps the last calendar.
  async function refresh({ quiet = false } = {}) {
    try {
      const response = await fetch(`${base}/api/watch-party/bookings`, { cache: 'no-store' });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error || 'The scheduler is offline.');
      state = body;
      pricingInfo.textContent = body.pricingVersion === 2
        ? validWatchPartyRate(body.unitPrice)
          ? `💵 ${dollars(body.unitPrice)} USDC per 5 minutes; 10-second billing increments, 3-minute minimum. Up to 2 hours.`
          : '💵 Watch party pricing is unavailable.'
        : '💵 Legacy pricing: $1 per started 5 minutes, up to 2 hours.';
      showVideo();
      if (!quiet) scrollGrid = !chosen;
      if (!body.enabled) say('Watch party booking opens soon.');
    } catch (error) {
      if (quiet && state) return;
      state = null;
      say(error.message, true);
    }
    if (!busy) render();
  }

  // Keep the times moving while the panel is open: re-draw every 15 s, re-read the calendar every 30 s.
  let ticks = 0;
  let lastDragAt = 0;
  let ticker = null;
  const tick = () => {
    if (!dialog.open) { clearInterval(ticker); ticker = null; return; }
    if (busy || Date.now() - lastDragAt < 3_000) return;
    if (++ticks % 2 === 0) void refresh({ quiet: true });
    else render();
  };
  dialog.addEventListener('close', () => { clearInterval(ticker); ticker = null; });

  async function postJson(path, body) {
    const response = await fetch(`${base}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body) });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw Object.assign(new Error(result.error || 'The scheduler is unavailable.'), { status: response.status });
    return result;
  }

  // A paid booking is remembered until the worker confirms it, so a closed tab or network drop never loses it.
  async function confirmPending() {
    const pending = JSON.parse(localStorage.getItem(PENDING_KEY) || 'null');
    if (!pending?.txHash) return null;
    for (let attempt = 0; attempt < 6; attempt++) {
      try {
        const booking = await postJson('/api/watch-party/bookings', pending);
        localStorage.removeItem(PENDING_KEY);
        return booking;
      } catch (error) {
        if (error.status !== 409 && error.status !== 503 && error.status !== 502) { localStorage.removeItem(PENDING_KEY); throw error; }
        await new Promise(resolve => setTimeout(resolve, 10_000));
      }
    }
    throw new Error('Payment sent. Your booking is still confirming; reopen this panel in a minute.');
  }

  function announce(booking) {
    if (booking.status === 'booked') {
      say(`🎉 Booked! "${booking.videoTitle}" plays ${dayLabel.format(new Date(booking.startUtc))} at ${timeLabel.format(new Date(booking.startUtc))}.`);
    } else {
      say(`↩️ ${booking.error || 'That slot was taken.'} Your payment is being refunded.`, true);
    }
  }

  async function book() {
    if (busy || !video || !chosen) return;
    const version = state?.pricingVersion ?? 1;
    const unitPrice = state?.unitPrice;
    const expectedAmount = priceUnits(seconds());
    if (expectedAmount === null) { say('Watch party pricing is unavailable. Refresh and try again.', true); return; }
    if (chosenNext) chosen = nextStart()?.startUtc || chosen;
    busy = true;
    render();
    try {
      if (!window._wallet?.signer) await window._wallet?.connect?.();
      if (!window._wallet?.signer || !window.ethers) throw new Error('Connect a Base wallet first.');
      const { signer } = window._wallet;
      const { ethers } = window;
      await ensureBaseNetwork(signer.provider);
      const payer = await signer.getAddress();
      say('Holding your slot…');
      const quote = await postJson('/api/watch-party/quote', { payer, youtubeId: video.youtubeId,
        archiveId: video.archiveId, archiveFile: video.archiveFile, videoTitle: video.title || 'Watch party', videoSeconds: seconds(), startUtc: chosen });
      const amount = BigInt(quote.amountUnits);
      if (quote.escrowAddress?.toLowerCase() !== escrowAddress.toLowerCase() ||
          amount !== BigInt(expectedAmount) || quote.pricingVersion !== version || (version === 2 && quote.unitPrice !== unitPrice)) {
        throw new Error('Watch party pricing changed. Review the new price before paying.');
      }
      const escrow = new ethers.Contract(escrowAddress, watchPartyEscrowAbi(version), signer);
      if (BigInt(await escrow.priceFor(quote.videoSeconds)) !== amount) throw new Error('The payment contract price changed; refresh before paying.');
      const usdc = new ethers.Contract(BASE_USDC_ADDRESS, USDC_ABI, signer);
      if (await usdc.balanceOf(payer) < amount) throw new Error(`You need ${dollars(amount)} USDC on Base.`);
      if (await usdc.allowance(payer, escrowAddress) < amount) {
        say(`1/2 · ${approvalNotice(dollars(amount).slice(1), { workerContribution: false })}`);
        const approval = await usdc.approve(escrowAddress, amount);
        await approval.wait();
        await waitForAllowance(usdc, payer, escrowAddress, amount);
      }
      say(`2/2 · Pay ${dollars(amount)} USDC to book.`);
      const terms = [quote.bookingId, quote.videoHash, quote.startAt, quote.videoSeconds];
      const tx = version === 2
        ? await escrow.book(...terms, unitPrice, quote.deadline, quote.signature)
        : await escrow.book(...terms, quote.deadline, quote.signature);
      localStorage.setItem(PENDING_KEY, JSON.stringify({ txHash: tx.hash, youtubeId: quote.youtubeId,
        archiveId: quote.archiveId, archiveFile: quote.archiveFile, videoTitle: quote.videoTitle }));
      say('Confirming your payment…');
      announce(await confirmPending());
      chosen = null;
      chosenNext = false;
      await refresh();
    } catch (error) {
      await refresh({ quiet: true });
      say(error.shortMessage || error.reason || error.message, true);
    } finally {
      busy = false;
      render();
    }
  }

  link.addEventListener('change', look);
  link.addEventListener('paste', () => setTimeout(look, 0));
  lengthInput.addEventListener('change', () => {
    const length = parseVideoLength(lengthInput.value);
    if (video) video.lengthSeconds = length;
    say(length ? '' : 'Use h:mm:ss, for example 0:12:30.', !length);
    showVideo();
    render();
  });
  for (const target of [drop, dialog]) {
    target.addEventListener('dragover', event => { event.preventDefault(); lastDragAt = Date.now(); });
  }
  drop.addEventListener('drop', event => {
    event.preventDefault();
    const dropped = droppedYoutubeLink(event.dataTransfer);
    if (dropped) { link.value = dropped; void look(); }
  });
  card.addEventListener('dragstart', event => event.dataTransfer.setData('text/plain', watchPartyVideoLink(video)));
  pay.addEventListener('click', book);
  infoButton.addEventListener('click', () => { info.hidden = !info.hidden; });
  close.addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', event => { if (event.target === dialog) dialog.close(); });
  button.addEventListener('click', () => {
    dialog.showModal();
    scrollGrid = true;
    render();
    void refresh();
    clearInterval(ticker);
    ticks = 0;
    ticker = setInterval(tick, 15_000);
    if (localStorage.getItem(PENDING_KEY)) {
      say('Finishing your last booking…');
      confirmPending().then(booking => booking && announce(booking)).catch(error => say(error.message, true));
    }
  });
}
