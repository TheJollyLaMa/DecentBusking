const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const tenth = value => Math.round(value * 10) / 10;

export function quietSpans(waveform, { thresholdDb = -42, minimumSeconds = 0.5, ignoreTailSeconds = 2.5 } = {}) {
  const { levels, samplesPerSecond: rate, duration } = waveform || {};
  if (!Array.isArray(levels) || !Number.isFinite(rate) || rate <= 0 ||
      !Number.isFinite(duration) || duration <= 0) return [];
  const start = Math.max(0, Math.floor((waveform.ignoreHeadSeconds || 0) * rate));
  const end = Math.min(levels.length, Math.ceil(Math.max(0, duration - ignoreTailSeconds) * rate));
  const floor = Math.ceil(minimumSeconds * rate);
  const db = level => waveform.unit === 'db10' ? level / 10 : level;
  const spans = [];
  let first = -1;
  for (let i = start; i <= end; i++) {
    if (i < end && Number.isFinite(levels[i]) && db(levels[i]) <= thresholdDb) {
      if (first < 0) first = i;
      continue;
    }
    if (first >= 0 && i - first >= floor) {
      spans.push({ start: tenth(first / rate), end: tenth(i / rate), lowestDb: tenth(Math.min(...levels.slice(first, i).map(db))) });
    }
    first = -1;
  }
  return spans;
}

export function adjustBoundary(beats, rightIndex, delta) {
  if (!Array.isArray(beats) || !Number.isInteger(rightIndex) || rightIndex < 1 ||
      rightIndex >= beats.length || !Number.isFinite(delta)) throw new Error('Choose a valid beat boundary.');
  const left = beats[rightIndex - 1], right = beats[rightIndex];
  if (left.take?.original || left.original?.original || right.take?.original || right.original?.original) {
    throw new Error('The timing of original recordings is locked.');
  }
  const leftMin = minimumBeatSeconds(left), rightMin = minimumBeatSeconds(right);
  const total = left.seconds + right.seconds;
  const nextLeft = Number((left.seconds + delta).toFixed(3));
  const nextRight = Number((total - nextLeft).toFixed(3));
  if (nextLeft < leftMin || nextRight < rightMin || nextLeft > 60 || nextRight > 60) {
    throw new Error('Keep each beat long enough for its recording, and between 2 and 60 seconds.');
  }
  return beats.map((beat, index) => index === rightIndex - 1 ? { ...beat, seconds: nextLeft }
    : index === rightIndex ? { ...beat, seconds: nextRight } : beat);
}

function minimumBeatSeconds(beat) {
  return beat.take?.seconds
    ? beat.take.seconds + (beat.music === 'finale' ? 11 : 1.2)
    : 2;
}

export function timelineSecondAt({ clientX, left, scrollLeft = 0, width, duration }) {
  if (![clientX, left, scrollLeft, width, duration].every(Number.isFinite) || width <= 0 || duration <= 0) return 0;
  return clamp((clientX - left + scrollLeft) / width * duration, 0, duration);
}

export function drawTimeline(canvas, { duration, beats, waveform, quiet = [], thumbnails = [], playhead = 0, zoom = 1 } = {}) {
  if (!(canvas instanceof HTMLCanvasElement) || !Number.isFinite(duration) || duration <= 0) return;
  const viewport = canvas.parentElement;
  const width = Math.max(480, viewport.clientWidth) * clamp(zoom, 1, 8);
  const height = 166;
  const scale = Math.min(window.devicePixelRatio || 1, 2);
  canvas.style.width = `${width}px`;
  canvas.style.height = `${height}px`;
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  const context = canvas.getContext('2d');
  if (!context) throw new Error('This browser cannot draw the audio timeline.');
  context.setTransform(scale, 0, 0, scale, 0, 0);
  context.fillStyle = '#0c0a08';
  context.fillRect(0, 0, width, height);

  const x = seconds => clamp(seconds / duration * width, 0, width);
  const videoTop = 22, videoBottom = 79, waveMid = 125, waveTop = 91, waveBottom = 158;
  context.fillStyle = '#151d25';
  context.fillRect(0, videoTop, width, videoBottom - videoTop);
  context.fillStyle = '#10191c';
  context.fillRect(0, waveTop, width, waveBottom - waveTop);

  context.font = '12px system-ui, sans-serif';
  context.textBaseline = 'middle';
  for (const beat of beats || []) {
    const start = x(beat.start), end = x(beat.start + beat.seconds);
    if (end <= start) continue;
    context.globalAlpha = 0.28;
    context.fillStyle = ({ birds: '#9ee6b8', bed: '#f0d26a', finale: '#ff8ad0', outro: '#9db4ff' })[beat.music] || '#ffe995';
    context.fillRect(start, videoTop, end - start, videoBottom - videoTop);
    context.globalAlpha = 1;
    context.strokeStyle = '#354354';
    context.beginPath();
    context.moveTo(start, 0);
    context.lineTo(start, waveBottom);
    context.stroke();
    context.save();
    context.beginPath();
    context.rect(start + 3, 0, Math.max(0, end - start - 6), videoBottom);
    context.clip();
    context.fillStyle = '#f6efdd';
    context.fillText(`${beat.index + 1} · ${beat.label}`, start + 7, 13);
    context.restore();
  }

  for (let i = 1; i < (beats || []).length; i++) {
    const position = x(beats[i].start);
    const locked = beats[i - 1].locked || beats[i].locked;
    context.strokeStyle = locked ? '#c7b98f' : '#ffe995';
    context.lineWidth = 1.5;
    context.setLineDash([3, 4]);
    context.beginPath();
    context.moveTo(position, videoBottom);
    context.lineTo(position, waveBottom);
    context.stroke();
    context.setLineDash([]);
    context.fillStyle = locked ? '#c7b98f' : '#ffe995';
    context.beginPath();
    context.moveTo(position, videoBottom - 2);
    context.lineTo(position + 6, videoBottom + 5);
    context.lineTo(position, videoBottom + 12);
    context.lineTo(position - 6, videoBottom + 5);
    context.closePath();
    context.fill();
  }

  for (let i = 0; i < thumbnails.length; i++) {
    const frame = thumbnails[i];
    if (!frame.image?.complete || !frame.image.naturalWidth) continue;
    const left = x(frame.start), right = x(frame.end);
    if (right <= left) continue;
    context.save();
    context.beginPath();
    context.rect(left, videoTop, right - left, videoBottom - videoTop);
    context.clip();
    const imageRatio = frame.image.naturalWidth / frame.image.naturalHeight;
    const trackRatio = (right - left) / (videoBottom - videoTop);
    const drawWidth = trackRatio > imageRatio ? (videoBottom - videoTop) * imageRatio : right - left;
    const drawHeight = trackRatio > imageRatio ? videoBottom - videoTop : (right - left) / imageRatio;
    context.drawImage(frame.image, left + (right - left - drawWidth) / 2,
      videoTop + (videoBottom - videoTop - drawHeight) / 2, drawWidth, drawHeight);
    context.restore();
    context.strokeStyle = '#17202c';
    context.strokeRect(left, videoTop, right - left, videoBottom - videoTop);
  }

  context.font = '10px system-ui, sans-serif';
  context.fillStyle = '#d4c8a9';
  context.fillText('🎞 PICTURE', 8, videoBottom - 6);
  context.fillText('🔊 MIXED AUDIO · dB', 8, waveBottom - 7);
  context.strokeStyle = '#3a514f';
  context.beginPath();
  context.moveTo(0, waveMid);
  context.lineTo(width, waveMid);
  context.stroke();

  for (const span of quiet) {
    const left = x(span.start), right = x(span.end);
    context.fillStyle = '#ff82782e';
    context.fillRect(left, waveTop, Math.max(2, right - left), waveBottom - waveTop);
    context.fillStyle = '#ffae9f';
    context.fillRect(left, waveBottom - 3, Math.max(2, right - left), 3);
  }
  const levels = waveform?.levels || [];
  const rate = waveform?.samplesPerSecond || 0;
  if (levels.length && rate) {
    const step = width / duration / rate;
    const db = level => waveform.unit === 'db10' ? level / 10 : level;
    const topDb = Math.min(-6, Math.max(-24, ...levels.map(db)));
    context.fillStyle = '#66e6dd';
    for (let i = 0; i < levels.length; i++) {
      const start = i / rate, end = (i + 1) / rate;
      if (start >= duration) break;
      const amplitude = clamp(10 ** ((db(levels[i]) - topDb) / 20), 0.025, 1);
      const half = Math.max(1, amplitude * (waveBottom - waveTop) * 0.45);
      const barWidth = Math.max(1, step * 0.82);
      context.fillRect(x(start), waveMid - half, Math.min(barWidth, width - x(start)), half * 2);
    }
  } else {
    context.fillStyle = '#c7b98f';
    context.fillText('Build a free preview to see its mixed-audio waveform.', 12, waveMid - 4);
  }

  context.strokeStyle = '#f0d26a66';
  context.fillStyle = '#f0d26a';
  context.font = '10px system-ui, sans-serif';
  const secondsPerPixel = duration / width;
  const interval = [1, 2, 5, 10, 15, 30, 60].find(seconds => seconds / secondsPerPixel >= 56) || 60;
  for (let seconds = 0; seconds <= duration; seconds += interval) {
    const position = x(seconds);
    context.beginPath();
    context.moveTo(position, 20);
    context.lineTo(position, 25);
    context.stroke();
    context.fillText(`${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`, position + 3, 20);
  }
  const playX = x(playhead);
  context.fillStyle = '#ffe995';
  context.fillRect(playX - 1, 0, 2, waveBottom);
}

export async function captureFilmstrip(url, duration, { maxFrames = 36, shouldContinue = () => true } = {}) {
  if (!url || !Number.isFinite(duration) || duration <= 0) throw new Error('A full-video preview is needed for the picture strip.');
  const video = document.createElement('video');
  video.crossOrigin = 'anonymous';
  video.preload = 'auto';
  video.muted = true;
  video.playsInline = true;
  video.src = url;
  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Timed out loading preview frames; the playable video and waveform are still available.')),
        20_000);
      video.addEventListener('loadedmetadata', () => { clearTimeout(timer); resolve(); }, { once: true });
      video.addEventListener('error', () => {
        clearTimeout(timer);
        reject(new Error('The preview filmstrip could not load; the playable video and waveform are still available.'));
      }, { once: true });
      if (video.readyState >= 1) { clearTimeout(timer); resolve(); }
    });
    const actualDuration = Math.min(duration, video.duration);
    if (!Number.isFinite(actualDuration) || actualDuration <= 0) throw new Error('The video preview has no readable frames.');
    const count = Math.max(1, Math.min(maxFrames, Math.ceil(actualDuration / 2.5)));
    const canvas = document.createElement('canvas');
    canvas.width = 160;
    canvas.height = 90;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('This browser cannot draw video frames.');
    const frames = [];
    for (let i = 0; i < count; i++) {
      if (!shouldContinue()) break;
      const start = actualDuration * i / count, end = actualDuration * (i + 1) / count;
      const target = Math.min(actualDuration - 0.04, (start + end) / 2);
      if (Math.abs(video.currentTime - target) > 0.02) {
        await new Promise((resolve, reject) => {
          const timer = setTimeout(() => reject(new Error('Timed out reading a video frame; the playable preview remains available.')),
            5_000);
          video.addEventListener('seeked', () => { clearTimeout(timer); resolve(); }, { once: true });
          video.addEventListener('error', () => { clearTimeout(timer); reject(new Error('The preview filmstrip stopped loading.')); },
            { once: true });
          video.currentTime = target;
        });
      }
      context.drawImage(video, 0, 0, canvas.width, canvas.height);
      const image = new Image();
      image.src = canvas.toDataURL('image/jpeg', 0.72);
      await image.decode();
      frames.push({ start, end, image });
    }
    return frames;
  } finally {
    video.pause();
    video.removeAttribute('src');
    video.load();
  }
}
