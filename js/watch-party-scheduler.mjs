// Public watchParty scheduler: drop a YouTube or Internet Archive link on a free slot, pay $1 per 5 minutes, and the radio hands over.
import { ensureBaseNetwork, approvalNotice, waitForAllowance } from './base-chain.mjs';
import { BASE_USDC_ADDRESS } from './settlement-funds.mjs';
import { watchPartyVideo, watchPartyVideoKey } from './watch-party-plan.mjs';
import { formatVideoLength, parseVideoLength, youtubeDurationFromPlayer, droppedYoutubeLink, archiveVideoInfo, watchPartyThumbnail,
  watchPartyVideoLink } from './youtube-video.mjs';
import {
  WATCH_PARTY_ESCROW_ABI, WATCH_PARTY_BOOKING_MAX_SECONDS, WATCH_PARTY_HORIZON_MS, watchPartyPriceUnits, watchPartySlotStarts,
} from './watch-party-booking.mjs';

const USDC_ABI = ['function allowance(address,address) view returns(uint256)', 'function approve(address,uint256) returns(bool)',
  'function balanceOf(address) view returns(uint256)'];
const PENDING_KEY = 'decentbusking:watch-party-booking';
const dayLabel = new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
const timeLabel = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });

function node(tag, text, className) {
  const element = document.createElement(tag);
  if (text !== undefined) element.textContent = text;
  if (className) element.className = className;
  return element;
}
const dollars = units => `$${(Number(units) / 1e6).toFixed(0)}`;

export function initWatchPartyScheduler({ button, base, escrowAddress }) {
  if (!button || !base || !/^0x[0-9a-f]{40}$/i.test(escrowAddress || '')) return;
  button.hidden = false;
  const dialog = node('dialog', undefined, 'watch-party-scheduler');
  dialog.setAttribute('aria-labelledby', 'watch-party-scheduler-title');
  document.body.append(dialog);

  let state = null;
  let video = null;
  let day = new Date();
  let chosen = null;
  let busy = false;
  let lookupId = 0;
  let scrollSlots = true;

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
  for (const [icon, text] of [
    ['💵', '$1 for every 5 minutes of video, up to 2 hours.'],
    ['🏛️', 'YouTube links, or public-domain films and clips from archive.org.'],
    ['🎵', 'The song on air finishes, one commercial plays, then your video plays for everyone.'],
    ['↩️', 'If the party is cut short, you get back the part that did not play. Cancelled parties are refunded in full.'],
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
  card.title = 'Drag onto a free time, or tap a time below';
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

  const days = node('div', undefined, 'wps-days');
  days.setAttribute('role', 'tablist');
  const slots = node('div', undefined, 'wps-slots');
  const pay = node('button', 'Pick a video and a time', 'wps-pay');
  pay.type = 'button';
  pay.disabled = true;
  const message = node('p', '', 'wps-message');
  message.setAttribute('role', 'status');
  message.setAttribute('aria-live', 'polite');
  dialog.append(head, info, steps, drop, card, days, slots, pay, message);

  const say = (text, error = false) => { message.textContent = text; message.classList.toggle('error', error); };
  const seconds = () => video?.lengthSeconds || null;

  function renderDays() {
    days.replaceChildren();
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    for (let offset = 0; offset * 86400_000 <= WATCH_PARTY_HORIZON_MS; offset++) {
      const date = new Date(today);
      date.setDate(date.getDate() + offset);
      const chip = node('button', offset ? dayLabel.format(date) : 'Today', 'wps-day');
      chip.type = 'button';
      chip.setAttribute('role', 'tab');
      const selected = date.toDateString() === day.toDateString();
      chip.setAttribute('aria-selected', String(selected));
      chip.addEventListener('click', () => { day = date; chosen = null; scrollSlots = true; render(); });
      days.append(chip);
    }
  }

  function renderSlots() {
    slots.replaceChildren();
    const list = watchPartySlotStarts(day, { videoSeconds: seconds(), busy: state?.busy || [], now: Date.now() });
    let hour = null;
    let row;
    for (const slot of list) {
      const at = new Date(slot.startUtc);
      if (at.getHours() !== hour) {
        hour = at.getHours();
        row = slots.appendChild(node('div', undefined, 'wps-hour'));
      }
      const chip = node('button', timeLabel.format(at), 'wps-slot');
      chip.type = 'button';
      chip.disabled = !slot.free;
      chip.title = slot.free ? 'Free' : slot.reason || 'Taken';
      if (slot.taken) chip.classList.add('taken');
      chip.setAttribute('aria-pressed', String(chosen === slot.startUtc));
      chip.addEventListener('click', () => { chosen = slot.startUtc; render(); });
      chip.addEventListener('dragover', event => { if (slot.free || !video) { event.preventDefault(); chip.classList.add('over'); } });
      chip.addEventListener('dragleave', () => chip.classList.remove('over'));
      chip.addEventListener('drop', async event => {
        event.preventDefault();
        chip.classList.remove('over');
        const dropped = droppedYoutubeLink(event.dataTransfer);
        if (dropped) { link.value = dropped; await look(); }
        const fresh = watchPartySlotStarts(day, { videoSeconds: seconds(), busy: state?.busy || [], now: Date.now() })
          .find(item => item.startUtc === slot.startUtc);
        if (fresh?.free) { chosen = slot.startUtc; render(); } else say(fresh?.reason || 'That time is not free.', true);
      });
      row.append(chip);
    }
    const target = slots.querySelector('.wps-slot[aria-pressed="true"]') || slots.querySelector('.wps-slot:not([disabled])');
    if (target && scrollSlots) slots.scrollTop = target.parentElement.offsetTop - slots.offsetTop - 4;
    scrollSlots = false;
  }

  function render() {
    renderDays();
    renderSlots();
    const units = seconds() ? watchPartyPriceUnits(seconds()) : null;
    stepItems[0].classList.toggle('done', Boolean(video && seconds()));
    stepItems[1].classList.toggle('done', Boolean(chosen));
    const ready = Boolean(video && units && chosen && state?.enabled && !busy);
    pay.disabled = !ready;
    pay.textContent = busy ? 'Booking…' : !state?.enabled ? 'Booking opens soon'
      : units && chosen ? `💵 Pay ${dollars(units)} USDC · ${timeLabel.format(new Date(chosen))}` : 'Pick a video and a time';
  }

  function showVideo() {
    card.hidden = !video;
    if (!video) return;
    thumb.src = watchPartyThumbnail(video);
    cardTitle.textContent = video.title || (video.archiveId ? 'Internet Archive video' : 'YouTube video');
    const units = seconds() ? watchPartyPriceUnits(seconds()) : null;
    cardMeta.textContent = video.embeddable === false
      ? (video.archiveId ? '⛔ No playable video file in this item' : '⛔ This video cannot play on other sites')
      : seconds() ? `⏱ ${formatVideoLength(seconds())} · ${units ? dollars(units) : 'over 2 hours'}` : '⏱ Enter the length';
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

  async function refresh() {
    try {
      const response = await fetch(`${base}/api/watch-party/bookings`, { cache: 'no-store' });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error || 'The scheduler is offline.');
      state = body;
      scrollSlots = !chosen;
      if (!body.enabled) say('Watch party booking opens soon.');
    } catch (error) {
      state = null;
      say(error.message, true);
    }
    render();
  }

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
      const usdc = new ethers.Contract(BASE_USDC_ADDRESS, USDC_ABI, signer);
      if (await usdc.balanceOf(payer) < amount) throw new Error(`You need ${dollars(amount)} USDC on Base.`);
      if (await usdc.allowance(payer, escrowAddress) < amount) {
        say(`1/2 · ${approvalNotice(`${dollars(amount).slice(1)}.00`, { workerContribution: false })}`);
        const approval = await usdc.approve(escrowAddress, amount);
        await approval.wait();
        await waitForAllowance(usdc, payer, escrowAddress, amount);
      }
      say(`2/2 · Pay ${dollars(amount)} USDC to book.`);
      const escrow = new ethers.Contract(escrowAddress, WATCH_PARTY_ESCROW_ABI, signer);
      const tx = await escrow.book(quote.bookingId, quote.videoHash, quote.startAt, quote.videoSeconds, quote.deadline, quote.signature);
      localStorage.setItem(PENDING_KEY, JSON.stringify({ txHash: tx.hash, youtubeId: quote.youtubeId,
        archiveId: quote.archiveId, archiveFile: quote.archiveFile, videoTitle: quote.videoTitle }));
      say('Confirming your payment…');
      announce(await confirmPending());
      chosen = null;
      await refresh();
    } catch (error) {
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
    target.addEventListener('dragover', event => event.preventDefault());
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
    scrollSlots = true;
    render();
    void refresh();
    if (localStorage.getItem(PENDING_KEY)) {
      say('Finishing your last booking…');
      confirmPending().then(booking => booking && announce(booking)).catch(error => say(error.message, true));
    }
  });
}
