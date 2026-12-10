import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const runner = new URL('./run-affected.mjs', import.meta.url).pathname;

function fixture(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'run-affected-fixture-'));
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), text);
  }
  fs.mkdirSync(path.join(dir, 'test'), { recursive: true });
  fs.copyFileSync(runner, path.join(dir, 'test/run-affected.mjs'));
  execFileSync('git', ['init', '-q'], { cwd: dir });
  execFileSync('git', ['add', '-A'], { cwd: dir });
  return dir;
}

const selected = (dir, ...changed) => {
  const out = execFileSync(process.execPath, ['test/run-affected.mjs', '--list', ...changed], { cwd: dir, encoding: 'utf8' });
  return { out, tests: out.split('\n').map(l => (l.match(/(test\/[^ ]+\.test\.[cm]?js)$/) || [])[1]).filter(Boolean).sort() };
};

test('selects importers, direct readers and helper users, but not readers of an importer', () => {
  const dir = fixture({
    'lib/core.mjs': 'export const core = 1;\n',
    'lib/mid.mjs': "import { core } from './core.mjs';\nimport './leaf.mjs';\nexport const mid = core;\n",
    'lib/leaf.mjs': 'export {};\n',
    'lib/other.mjs': 'export const other = 1;\n',
    'lib/index.js': 'module.exports = {};\n',
    'lib/vendor.mjs': "import '../node_modules/pkg/index.js';\n",
    'test/imports.test.mjs': "import { mid } from '../lib/mid.mjs';\n",
    'test/reads.test.js': "const fs = require('fs'); fs.readFileSync(require('path').join(__dirname, '..', 'lib', 'core.mjs'));\n",
    'test/reads-importer.test.js': "require('fs').readFileSync('lib/mid.mjs', 'utf8');\n",
    'test/helpers/load.js': "module.exports = () => require('fs').readFileSync(require.resolve('../../lib/core.mjs'), 'utf8');\n",
    'test/uses-helper.test.js': "const load = require('./helpers/load.js');\n",
    'test/computed.test.mjs': "const url = new URL('../lib/mid.mjs', import.meta.url);\nawait import(url.href);\n",
    'test/unrelated.test.mjs': "import { other } from '../lib/other.mjs';\n",
  });
  try {
    assert.deepEqual(selected(dir, 'lib/core.mjs').tests,
      ['test/computed.test.mjs', 'test/imports.test.mjs', 'test/reads.test.js', 'test/uses-helper.test.js']);
    assert.deepEqual(selected(dir, 'lib/mid.mjs').tests,
      ['test/computed.test.mjs', 'test/imports.test.mjs', 'test/reads-importer.test.js']);
    // A path that does not resolve is not matched to another file by its last name.
    assert.deepEqual(selected(dir, 'lib/index.js').tests, []);
    const { out } = selected(dir, 'lib/other.mjs', 'docs/notes.md');
    assert.match(out, /1 of 6 test files selected/);
    // leaf.mjs is still covered when its only importer also changed and claims the shown chains.
    assert.doesNotMatch(selected(dir, 'lib/mid.mjs', 'lib/leaf.mjs').out, /No test reaches/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('manifest changes select the whole suite and uncovered code is named', () => {
  const dir = fixture({
    'package.json': '{}\n',
    'lib/lonely.mjs': 'export const x = 1;\n',
    'test/a.test.mjs': 'export {};\n',
    'test/b.test.mjs': 'export {};\n',
  });
  try {
    assert.match(selected(dir, 'package.json').out, /package\.json changed, so running the full suite: 2 test files/);
    assert.match(selected(dir, 'lib/lonely.mjs').out, /No test reaches: lib\/lonely\.mjs\nNothing to run\./);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('failing files are rerun alone; only tests that fail again count', () => {
  const dir = fixture({
    'lib/x.mjs': 'export const x = 1;\n',
    'lib/y.mjs': 'export const y = 1;\n',
    'test/flaky.test.mjs': "import fs from 'node:fs';\nimport test from 'node:test';\nimport '../lib/x.mjs';\n"
      + "test('flaky', () => { if (!fs.existsSync('ran')) { fs.writeFileSync('ran', ''); throw new Error('first run'); } });\n",
    'test/broken.test.mjs': "import test from 'node:test';\nimport '../lib/y.mjs';\ntest('broken', () => { throw new Error('always'); });\n",
  });
  const runIt = file => spawnSync(process.execPath, ['test/run-affected.mjs', file], { cwd: dir, encoding: 'utf8' });
  try {
    const flaky = runIt('lib/x.mjs');
    assert.equal(flaky.status, 0, flaky.stdout + flaky.stderr);
    assert.match(flaky.stdout, /1 passed when rerun alone \(flaky\): test\/flaky\.test\.mjs \(1\)/);
    const broken = runIt('lib/y.mjs');
    assert.equal(broken.status, 1, broken.stdout + broken.stderr);
    assert.match(broken.stdout, /✖ {2}test\/broken\.test\.mjs:3 {2}broken\n {6}always/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
