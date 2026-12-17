import test from 'node:test';
import assert from 'node:assert/strict';
import { projectRecommendationUrl } from '../js/dbusker.mjs';

test('project recommendations accept only the reviewed landing page for each project id', () => {
  assert.equal(projectRecommendationUrl({
    id: 'dmtv', url: 'https://a-decent-agency.github.io/DMTv/',
  }), 'https://a-decent-agency.github.io/DMTv/');
  for (const project of [
    { id: 'dmtv', url: 'https://attacker.example/' },
    { id: 'unknown', url: 'https://a-decent-agency.github.io/DMTv/' },
    { id: 'dmtv', url: 'https://a-decent-agency.github.io/DMTv/?redirect=https://attacker.example/' },
    { id: 'dmtv', url: 'https://user:pass@a-decent-agency.github.io/DMTv/' },
  ]) assert.throws(() => projectRecommendationUrl(project), /unexpected project URL/);
});
