import test from 'node:test';
import assert from 'node:assert/strict';
import { HIDDEN_STARS, hiddenStarFrame, hiddenStarFromSearch, hiddenStarPose, hiddenStarPoster, projectToStarPage } from '../js/hidden-star.mjs';

const star = HIDDEN_STARS[0];

test('aligned pose covers the whole screen with the page and shows the cluster through the artwork sky', () => {
  const tanV = Math.tan(Math.PI / 6);
  for (const [viewWidth, viewHeight] of [[1440, 900], [1920, 1080], [1280, 1024], [390, 844]]) {
    for (const [safeTop, safeBottom] of [[0, 0], [0, 72], [64, 140], [96, 72]]) {
      const label = `${viewWidth}x${viewHeight} header ${safeTop}px player ${safeBottom}px`;
      const frame = { ...star, ...hiddenStarFrame(star, { viewWidth, viewHeight, safeTop, safeBottom }) };
      const aspect = viewWidth / viewHeight;
      const pose = hiddenStarPose(frame, { aspect, fovDeg: 60 });
      const center = projectToStarPage(frame, pose, frame.position);
      assert.ok(Math.abs(center[0]) < 1e-9 && Math.abs(center[1]) < 1e-9, `page centre is the star at ${label}`);
      const halfHeight = frame.height / 2 / (pose.distance * tanV);
      const halfWidth = frame.width / 2 / (pose.distance * tanV * aspect);
      assert.ok(Math.abs(halfHeight - 1) < 1e-9 && Math.abs(halfWidth - 1) < 1e-9, `page covers the whole screen at ${label}`);
      const { art } = frame;
      const artBottom = art.top + star.artHeight * art.scale;
      assert.ok(art.left >= -1e-9 && art.top >= frame.safeTop - 1e-9 && artBottom <= viewHeight - frame.safeBottom + 1e-9,
        `artwork stays between the header and the radio player at ${label}`);
      assert.ok(Math.abs(star.artWidth * art.scale - viewWidth) < 1e-9 || Math.abs(artBottom - art.top - (viewHeight - frame.safeTop - frame.safeBottom)) < 1e-9,
        `artwork is as large as fits between header and player at ${label}`);
      const [x, y] = projectToStarPage(frame, pose, frame.look);
      assert.ok(Math.abs(x - frame.skyPoint[0]) < 0.03 && Math.abs(y - frame.skyPoint[1]) < 0.03,
        `cluster appears at the sky point (${x.toFixed(3)}, ${y.toFixed(3)}) at ${label}`);
      const artX = ((((x + 1) / 2) * viewWidth - art.left) / (star.artWidth * art.scale)) * 2 - 1;
      const artY = 1 - ((((1 - y) / 2) * viewHeight - art.top) / (star.artHeight * art.scale)) * 2;
      assert.ok(Math.abs(artX - star.artSkyPoint[0]) < 0.05 && Math.abs(artY - star.artSkyPoint[1]) < 0.05,
        `cluster sits in the artwork sky at ${label}`);
    }
  }
});

test('only a known hidden star id opens the deep link', () => {
  assert.equal(hiddenStarFromSearch('?ispy=2026-11-28'), star);
  assert.equal(hiddenStarFromSearch('?ispy=nope'), null);
  assert.equal(hiddenStarFromSearch('?ref=0xabc'), null);
});

test('a link can land on a sale or Squash Hall; older links keep opening the concert poster', () => {
  assert.equal(hiddenStarPoster('?ispy=2026-11-28&poster=supporters'), 'supporters');
  assert.equal(hiddenStarPoster('?ispy=2026-11-28&poster=issues'), 'issues');
  assert.equal(hiddenStarPoster('?ispy=2026-11-28&poster=new-year&basket=86,87'), 'new-year');
  assert.equal(hiddenStarPoster('?ispy=2026-11-28'), 'psyche');
  assert.equal(hiddenStarPoster('?ispy=2026-11-28&poster=nope'), 'psyche');
  assert.equal(hiddenStarPoster('?poster=supporters'), null);
});
