import test from 'node:test';
import assert from 'node:assert/strict';
import { projectRecommendationUrl } from '../js/dbusker.mjs';

test('project recommendations accept only the reviewed landing page for each project id', () => {
  assert.equal(projectRecommendationUrl({
    id: 'dmtv', url: 'https://decentagency.space/DMTv/',
  }), 'https://decentagency.space/DMTv/');
  for (const project of [
    { id: 'dmtv', url: 'https://attacker.example/' },
    { id: 'unknown', url: 'https://decentagency.space/DMTv/' },
    { id: 'dmtv', url: 'https://decentagency.space/DMTv/?redirect=https://attacker.example/' },
    { id: 'dmtv', url: 'https://user:pass@decentagency.space/DMTv/' },
  ]) assert.throws(() => projectRecommendationUrl(project), /unexpected project URL/);
});

test('a reviewed page on the old Agency Pages host opens on decentagency.space', () => {
  assert.equal(projectRecommendationUrl({
    id: 'dvert', url: 'https://a-decent-agency.github.io/DVert/',
  }), 'https://decentagency.space/DVert/');
  for (const project of [
    { id: 'dvert', url: 'https://a-decent-agency.github.io/DMTv/' },
    { id: 'decent-canopy', url: 'https://a-decent-agency.github.io/DecentCanopy/' },
    { id: 'dvert', url: 'https://a-decent-agency.github.io/DVert/?next=https://attacker.example/' },
  ]) assert.throws(() => projectRecommendationUrl(project), /unexpected project URL/);
});
