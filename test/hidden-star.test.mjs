import test from 'node:test';
import assert from 'node:assert/strict';
import { HIDDEN_STARS, hiddenStarFromSearch, hiddenStarPose, projectToStarPage } from '../js/hidden-star.mjs';

const star = HIDDEN_STARS[0];

test('aligned pose fits the star page between header and footer and shows the cluster through its sky', () => {
  const tanV = Math.tan(Math.PI / 6);
  for (const insets of [{ insetTop: 0, insetBottom: 0 }, { insetTop: 0.17, insetBottom: 0.16 }, { insetTop: 0.13, insetBottom: 0.24 }]) {
    for (const aspect of [16 / 9, 1.6, 4 / 3, 9 / 19.5]) {
      const pose = hiddenStarPose(star, { aspect, fovDeg: 60, ...insets });
      const center = projectToStarPage(star, pose, star.position);
      assert.ok(Math.abs(center[0]) < 1e-9 && Math.abs(center[1]) < 1e-9, 'page centre is the star');
      // Page edges in screen NDC (-1 bottom … 1 top).
      const toNdc = planeY => planeY / (pose.distance * tanV);
      const top = toNdc(star.height / 2 - pose.offsetUp);
      const bottom = toNdc(-star.height / 2 - pose.offsetUp);
      const halfWidth = star.width / 2 / (pose.distance * tanV * aspect);
      const label = `aspect ${aspect.toFixed(2)} insets ${insets.insetTop}/${insets.insetBottom}`;
      assert.ok(top <= 1 - 2 * insets.insetTop + 1e-9 && bottom >= -1 + 2 * insets.insetBottom - 1e-9 && halfWidth <= 1 + 1e-9,
        `page stays inside the safe band at ${label}`);
      assert.ok(Math.abs(halfWidth - 1) < 1e-9 || Math.abs((top - bottom) / 2 - (1 - insets.insetTop - insets.insetBottom)) < 1e-9,
        `page fills the safe band at ${label}`);
      const [x, y] = projectToStarPage(star, pose, star.look);
      assert.ok(Math.abs(x - star.skyPoint[0]) < 0.03 && Math.abs(y - star.skyPoint[1]) < 0.03,
        `cluster appears at the sky point (${x.toFixed(3)}, ${y.toFixed(3)}) at ${label}`);
    }
  }
});

test('only a known hidden star id opens the deep link', () => {
  assert.equal(hiddenStarFromSearch('?ispy=2026-11-28'), star);
  assert.equal(hiddenStarFromSearch('?ispy=nope'), null);
  assert.equal(hiddenStarFromSearch('?ref=0xabc'), null);
});
