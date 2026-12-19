import { unzipSync } from 'fflate';

export const DMTV = 'bafybeiazwc7dlseyqjvjhbxehcnx6uyenszhmfxduerkoqscp35bkgidxe';
export const DMTV_DIRECTION = 'Keep the astronaut in a spacesuit and the DMTv flag recognizable in deep space. ' +
  'Never obscure the flag. Continuous falling molecular snow morphs into constellations, luminous Agency symbols and kaleidoscopic geometry. ' +
  'Shift fluidly from violet to turquoise, gold and magenta.';
export const DMTV_ENDING = [
  { label: 'The Reply', seconds: 24,
    line: 'What happens when the people at A Decent Agency make their lives the art?',
    visual: 'Snow crystals fork into luminous Agency icons behind the astronaut, drifting together in a violet molecular constellation.' },
  { label: 'Come Home', seconds: 24,
    line: 'Look up. Every point of light is someone making something. Together, they make a constellation.',
    visual: 'Kaleidoscopic tunnels of turquoise, gold and magenta. Playful self-transforming machine elves bend glowing snowflakes into the project symbols.' },
  { label: 'Finale', seconds: 18,
    line: 'Make something. Teach someone. Come home to DMTv.',
    visual: 'The astronaut and gently rippling DMTv flag come home to a luminous constellation of Agency icons in softly falling snow.' },
];

const round = seconds => Math.round(seconds * 1000) / 1000;

export function savedEnding(draft) {
  if (draft.archived || draft.remix) return null;
  const named = DMTV_ENDING.map(part => draft.beats.find(b => b.label.trim().toLowerCase() === part.label.toLowerCase()));
  if (named.every(b => b?.line.trim() || b?.take)) return named;
  if (!/dmtv|subvertisement|all art is subversive/i.test(draft.title) &&
      !draft.scenes.some(s => s.uri === `ipfs://${DMTV}`)) return null;
  const ending = draft.beats.slice(1).filter(b => b.line.trim() || b.take);
  return ending.length === DMTV_ENDING.length ? ending : null;
}

// Partition the whole recording, including the silence before, between and after speakers.
export function transcriptSegments(words, seconds, maxBeats, dmtv) {
  const spoken = Array.isArray(words) && words.filter(w => w?.type === 'word' && typeof w.text === 'string' && w.text.trim());
  if (!spoken?.length || spoken.some((w, i) => !Number.isFinite(w.start) || !Number.isFinite(w.end) ||
      w.start < 0 || w.start > w.end || w.end > seconds + 0.5 || (i && w.start < spoken[i - 1].start))) {
    throw new Error('Scribe did not return usable word timestamps. The source ad has not changed.');
  }
  const segments = [];
  let previous;
  for (const w of spoken) {
    const speaker = w.speaker_id ? String(w.speaker_id).slice(0, 40) : 'unknown';
    const last = segments.at(-1);
    const line = w.text.replace(/[\u0000-\u001f<>]/g, ' ').trim();
    const boundary = previous ? round(Math.min(w.start, (previous.end + w.start) / 2)) : 0;
    const intro = dmtv && segments.length === 1 && /\bprogrammed\b/i.test(last.line);
    const split = last && (intro || speaker !== last.speaker || w.start - previous.end >= 1.6 ||
      last.line.length + line.length >= 400 || w.end - last.from > 58);
    if (!last || (split && boundary - last.from >= 1 && seconds - boundary >= 1)) {
      segments.push({ from: boundary, speaker, line });
    } else {
      last.line += ` ${line}`;
      if (last.speaker !== speaker) last.speaker = 'multiple';
    }
    previous = w;
  }
  for (let i = 0; i < segments.length; i++) {
    const segment = segments[i];
    segment.seconds = round((segments[i + 1]?.from ?? seconds) - segment.from);
    if (!segment.line || segment.line.length > 400 || segment.seconds > 60 || segments.length > maxBeats) {
      throw new Error(`The recording has too many words or speaker changes for ${maxBeats} original beats. Use a shorter source.`);
    }
  }
  return segments;
}

export function sourceForm(audio) {
  const form = new FormData();
  form.append('file', new Blob([audio], { type: 'audio/mpeg' }), 'source.mp3');
  return form;
}

// Only the two labelled MP3s are accepted. Neither archive paths nor provider filenames reach disk.
export async function separatedStems(response) {
  const chunks = [];
  let total = 0;
  for await (const part of response.body) {
    total += part.byteLength;
    if (total > 12 * 1024 * 1024) throw new Error('The ElevenLabs stem archive is too large');
    chunks.push(part);
  }
  let count = 0;
  const files = unzipSync(Buffer.concat(chunks), { filter: entry => {
    if (!/\.mp3$/i.test(entry.name)) return false;
    if (++count > 2 || !entry.originalSize || entry.originalSize > 5 * 1024 * 1024) {
      throw new Error('Expected two short MP3 stems from ElevenLabs');
    }
    return true;
  } });
  const stems = {};
  for (const [path, bytes] of Object.entries(files)) {
    const name = path.split('/').at(-1).toLowerCase().replace(/\.mp3$/, '').replace(/[\s_()\-]+/g, ' ').trim();
    if (/(^| )(instrumental|accompaniment|backing track|background|music|no vocals|other)$/.test(name)) stems.bed = bytes;
    else if (/(^| )(vocals?|voice)$/.test(name)) stems.vocals = bytes;
  }
  if (!stems.bed?.length || !stems.vocals?.length) throw new Error('No clearly labelled backing and vocal stems. Never loop the full dialogue.');
  return stems;
}
