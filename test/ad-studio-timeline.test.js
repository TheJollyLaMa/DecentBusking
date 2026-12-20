const test = require('node:test');
const assert = require('node:assert/strict');

test('quiet-span cues flag sustained low-level audio without treating ordinary waveform dips as errors', async () => {
  const { quietSpans } = await import('../js/ad-studio-timeline.mjs');
  const waveform = { unit: 'db10', samplesPerSecond: 20, duration: 4, levels: [
    ...Array(40).fill(-200), ...Array(20).fill(-600), ...Array(20).fill(-200),
  ] };
  assert.deepEqual(quietSpans(waveform, { ignoreTailSeconds: 0 }), [
    { start: 2, end: 3, lowestDb: -60 },
  ]);
  assert.deepEqual(quietSpans({ ...waveform, levels: Array(80).fill(-200) }, { ignoreTailSeconds: 0 }), []);
  assert.deepEqual(quietSpans({ ...waveform, levels: Array(80).fill(-600) }, { ignoreTailSeconds: 0, minimumSeconds: 5 }), []);
});

test('beat-boundary edits preserve the total and enforce take duration and original locks', async () => {
  const { adjustBoundary } = await import('../js/ad-studio-timeline.mjs');
  const beats = [
    { id: 'a', seconds: 10, music: 'bed' },
    { id: 'b', seconds: 17, music: 'finale', take: { seconds: 4 } },
  ];
  const edited = adjustBoundary(beats, 1, 1);
  assert.deepEqual(edited.map(beat => beat.seconds), [11, 16]);
  assert.equal(edited.reduce((sum, beat) => sum + beat.seconds, 0), 27);
  assert.throws(() => adjustBoundary(beats, 1, 3), /long enough for its recording/);
  assert.throws(() => adjustBoundary([{ ...beats[0], original: { original: true } }, beats[1]], 1, 0.5), /timing .* locked/);
  assert.throws(() => adjustBoundary(beats, 1, 100), /long enough/);
});

test('timeline seeking clamps to the rendered duration and rejects invalid geometry', async () => {
  const { timelineSecondAt } = await import('../js/ad-studio-timeline.mjs');
  assert.equal(timelineSecondAt({ clientX: 75, left: 25, scrollLeft: 50, width: 200, duration: 100 }), 50);
  assert.equal(timelineSecondAt({ clientX: -5, left: 0, width: 100, duration: 10 }), 0);
  assert.equal(timelineSecondAt({ clientX: 1, left: 0, width: 0, duration: 10 }), 0);
});
