// The renderer and the camera path preview must agree even when a new reading extends a beat.
export function plannedSeconds(beat) {
  if (beat.take?.original) return beat.take.seconds;
  const room = beat.take?.seconds ? beat.take.seconds + (beat.music === 'finale' ? 11 : 1.2) : 0;
  return Math.max(beat.seconds, room);
}

export function backdropStretch(total, from, length) {
  return Math.max(0.5, (total - from) / length);
}

export function motionOrigin(beats, whole) {
  if (whole) return 0;
  const last = beats.findLastIndex(beat => beat.original?.original);
  return Number(beats.slice(0, last + 1).reduce((sum, beat) => sum + plannedSeconds(beat), 0).toFixed(3));
}

/** Runway rounds each generation up to a whole credit: an 8 s move at 15.7 credits per second costs 126. */
export const moveCredits = (seconds, rate) => Math.ceil(Math.round(seconds * rate * 100) / 100);

/** Bumped when remix keyframes are painted with new art wording, so older Runway stills are repainted once. */
export const ART_MORPH = 1;

/** Project art Runway may shape inside a remix: named single-file IPFS pieces, never the retired Artizen banyan. */
export const morphArt = draft => (draft.projectArt?.manifest?.assets || []).filter(a => a.name && /^ipfs:\/\/[^/]+$/.test(a.uri) &&
  !/artizen|banyan/i.test([a.label, ...(a.tags || [])].join(' ')));

export function remixPath(draft, seconds = 8) {
  const { whole, opening, frame } = draft.remix;
  const seeds = whole ? [{ uri: `studio:${opening}`, label: 'First frame' }] : [];
  const missing = [], repaint = [], changed = new Set();
  const hasArt = morphArt(draft).length > 0;
  const last = draft.beats.findLastIndex(b => b.original?.original);
  if (!whole || last < 0) seeds.push({ uri: `studio:${frame}`, label: 'Original ending' });
  for (const [i, beat] of draft.beats.entries()) {
    if (!whole && i <= last) continue;
    const still = draft.scenes.find(s => s.beat === beat.id && s.role !== 'poster' && s.kind === 'image');
    if (still) {
      seeds.push({ uri: still.file ? `studio:${still.file}` : still.uri, label: beat.label });
      if (hasArt && still.provider === 'runway' && still.morph !== ART_MORPH) {
        repaint.push(beat.id);
        changed.add(seeds.length - 1);
      }
    } else if (i > last) {
      missing.push(beat.id);
      seeds.push(null);
    }
    if (i === last) seeds.push({ uri: `studio:${frame}`, label: 'Original ending' });
  }
  // A missing or repainted still breaks a pair: it cannot reuse an old move between its neighbours.
  // With art in the library, a move filmed before it could be studied is filmed again too.
  const moves = seeds.length - 1;
  const toFilm = seeds.slice(1).filter((to, i) => !to || !seeds[i] || changed.has(i) || changed.has(i + 1) ||
    !draft.motion?.segments.some(segment => segment && (!hasArt || segment.art) &&
      segment.seconds === seconds && segment.from === seeds[i].uri && segment.to === to.uri)).length;
  return { seeds: seeds.filter(Boolean), missing, repaint, moves, toFilm };
}
