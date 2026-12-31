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
