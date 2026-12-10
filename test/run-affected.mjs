#!/usr/bin/env node
// Runs only the Node test files that can reach the files changed since the base branch.
// Canonical copy: DecentBusking test/run-affected.mjs. Keep the copies in other Decent repos identical.
//
//   node test/run-affected.mjs            changed vs origin/main (committed, staged, unstaged, untracked)
//   node test/run-affected.mjs --list     print the selection and reasons; run nothing
//   node test/run-affected.mjs --base origin/dev
//   node test/run-affected.mjs --full     the whole suite
//   node test/run-affected.mjs path/a.mjs path/b.js   treat these files as the change
//   node test/run-affected.mjs --verbose  stream node's normal reporter instead of the short summary
//   node test/run-affected.mjs -- --test-name-pattern=ens   pass options through to node --test
//
// Output is short: totals, then one line per failing test. Failing files are rerun once on their own (a test
// that then passes is listed as flaky) and once on the merge base (in a temporary worktree that shares this
// checkout's node_modules), and each remaining failure is marked NEW or "also fails on <base>". The exit code
// is 1 only for NEW failures, so a red main does not block a branch.
//
// A test is selected when it imports a changed file (directly or through other imports), or names a
// changed file by path, as `fs.readFileSync('../js/x.mjs')`, `new URL('../js/x.mjs', import.meta.url)` or
// `path.join(root, 'js', 'x.mjs')` do. A file read as text does not pull in what that file imports, unless
// the reader also has a computed `import(...)`, in which case its path mentions count as imports.
// Manifest, lockfile and runner changes select the whole suite.
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TEST_FILE = /^test\/[^/]+\.test\.[cm]?js$/;
const CODE_FILE = /\.[cm]?js$/;
const RESOLVE_EXTENSIONS = ['', '.js', '.mjs', '.cjs', '.json', '/index.js', '/index.mjs'];
const FULL_SUITE_TRIGGERS = [/(^|\/)package(-lock)?\.json$/, /(^|\/)(yarn\.lock|pnpm-lock\.yaml|\.nvmrc|\.node-version)$/,
  /^test\/run-affected\.mjs$/];
const SKIP_DIRS = /(^|\/)(node_modules|\.git|vendor\/node_modules)(\/|$)/;
const STRING_LITERAL = /'((?:[^'\\\n]|\\.){1,300})'|"((?:[^"\\\n]|\\.){1,300})"|`([^`$\\\n]{1,300})`/g;
const IMPORT_CONTEXT = /(\bfrom|\bimport|\bimport\s*\(|\brequire\s*\()\s*$/;
const COMPUTED_IMPORT = /\bimport\s*\(\s*[^'"`\s)]/;

const split = process.argv.indexOf('--');
const args = split >= 0 ? process.argv.slice(2, split) : process.argv.slice(2);
const nodeTestArgs = split >= 0 ? process.argv.slice(split + 1) : [];
const flag = name => args.includes(name);
const option = name => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const explicit = args.filter((a, i) => !a.startsWith('--') && args[i - 1] !== '--base');
const git = (...a) => execFileSync('git', a, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
const lines = text => text.split('\n').map(s => s.trim()).filter(Boolean);

const root = git('rev-parse', '--show-toplevel');
process.chdir(root);
const files = [...new Set([...lines(git('ls-files')), ...lines(git('ls-files', '--others', '--exclude-standard'))])]
  .filter(f => !SKIP_DIRS.test(f) && fs.existsSync(f));
const tests = files.filter(f => TEST_FILE.test(f)).sort();

const base = option('--base') || 'origin/main';
let mergeBase = null;
try { mergeBase = git('merge-base', base, 'HEAD'); } catch {}

function changedFiles() {
  if (explicit.length) return explicit.map(f => path.relative(root, path.resolve(f)).split(path.sep).join('/'));
  if (!mergeBase) throw new Error(`Cannot find the merge base with ${base}; fetch it or pass --base <ref>`);
  return [...new Set([...lines(git('diff', '--name-only', mergeBase)), ...lines(git('ls-files', '--others', '--exclude-standard'))])]
    .filter(f => !SKIP_DIRS.test(f));
}

// Inside another `node --test`, NODE_TEST_CONTEXT would make the child report over IPC instead of TAP.
const testEnv = { ...process.env };
delete testEnv.NODE_TEST_CONTEXT;

// Leaf failures from node's TAP output: { key, file, line, name, error }.
function runTap(cwd, selected) {
  const started = Date.now();
  const out = spawnSync(process.execPath, ['--test', '--test-reporter=tap', ...nodeTestArgs, ...selected],
    { cwd, env: testEnv, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  const tap = `${out.stdout || ''}`;
  const count = key => Number((tap.match(new RegExp(`^# ${key} (\\d+)$`, 'm')) || [])[1] || 0);
  const failures = [];
  const rows = tap.split('\n');
  rows.forEach((row, i) => {
    const m = row.match(/^\s*not ok \d+ - (.*)$/);
    if (!m) return;
    const block = [];
    for (let j = i + 1; j < rows.length && !/^\s*(not )?ok \d+ - /.test(rows[j]) && !/^\s*# Subtest/.test(rows[j]); j++) block.push(rows[j]);
    const text = block.join('\n');
    if (/failureType: '(subtestsFailed)'/.test(text)) return;
    const loc = (text.match(/location: '([^']+)'/) || [])[1] || '';
    const at = loc.match(/(?:^|\/)(test\/[^:]+):(\d+)/) || loc.match(/([^/:]+):(\d+)/) || [];
    const file = at[1] || (m[1].match(/(test\/[^/]+\.test\.[cm]?js)$/) || [])[1] || '?';
    const errorLine = (text.match(/^\s*error:\s*(?:\|-?\s*\n\s*)?(.+)$/m) || [])[1] || '';
    failures.push({ key: `${file}::${m[1]}`, file, line: at[2] || '', name: m[1], error: errorLine.replace(/^['"]|['"]$/g, '').slice(0, 160) });
  });
  return { tests: count('tests'), pass: count('pass'), fail: count('fail'), failures, seconds: (Date.now() - started) / 1000 };
}

function onBase(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'run-affected-'));
  try {
    execFileSync('git', ['worktree', 'add', '--detach', dir, mergeBase], { stdio: 'ignore' });
    for (const nm of [...new Set(lines(git('ls-files')).map(f => path.posix.dirname(f)).concat('.'))]
      .map(d => path.posix.join(d, 'node_modules')).filter(d => fs.existsSync(d) && !d.includes('node_modules/node_modules'))) {
      if (!fs.existsSync(path.join(dir, nm)) && fs.existsSync(path.join(dir, path.posix.dirname(nm)))) fs.symlinkSync(path.resolve(nm), path.join(dir, nm));
    }
    const present = files.filter(f => fs.existsSync(path.join(dir, f)));
    return present.length ? new Set(runTap(dir, present).failures.map(f => f.key)) : new Set();
  } finally {
    try { execFileSync('git', ['worktree', 'remove', '--force', dir], { stdio: 'ignore' }); } catch {}
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function run(selected, why) {
  console.log(why);
  if (flag('--list') || !selected.length) return 0;
  if (flag('--verbose')) return spawnSync(process.execPath, ['--test', ...nodeTestArgs, ...selected], { stdio: 'inherit', env: testEnv }).status ?? 1;
  const result = runTap(root, selected);
  console.log(`${result.fail ? '✖' : '✔'} ${result.pass} passed · ${result.fail} failed · ${result.tests} tests in ${selected.length} files · ${result.seconds.toFixed(1)}s`);
  if (!result.failures.length) return result.fail ? 1 : 0;
  const failingFiles = [...new Set(result.failures.map(f => f.file))].filter(f => fs.existsSync(f));
  // A full parallel run can starve slow (browser) tests, so failing files are rerun alone here, as on the base.
  const again = failingFiles.length ? new Set(runTap(root, failingFiles).failures.map(f => f.key)) : new Set();
  const stillFails = f => !failingFiles.includes(f.file) || again.has(f.key);
  const flaky = result.failures.filter(f => !stillFails(f));
  const failures = result.failures.filter(stillFails);
  const atBase = () => mergeBase === git('rev-parse', 'HEAD') && !git('status', '--porcelain');
  const compare = failures.length && mergeBase && !flag('--no-compare') && !atBase();
  const baseline = compare ? onBase([...new Set(failures.map(f => f.file))].filter(f => fs.existsSync(f))) : null;
  const fresh = failures.filter(f => !baseline?.has(f.key));
  const old = failures.filter(f => baseline?.has(f.key));
  const label = baseline ? 'NEW' : '✖';
  for (const f of fresh.slice(0, 15)) {
    console.log(`  ${label}  ${f.file}${f.line ? `:${f.line}` : ''}  ${f.name}${f.error ? `\n      ${f.error}` : ''}`);
  }
  const perFile = list => Object.entries(list.reduce((m, f) => ({ ...m, [f.file]: (m[f.file] || 0) + 1 }), {}))
    .map(([file, n]) => `${file} (${n})`).join(', ');
  if (fresh.length > 15) console.log(`  …and ${fresh.length - 15} more: ${perFile(fresh.slice(15))}`);
  if (old.length) console.log(`  ${old.length} also fail on ${base}: ${perFile(old)}`);
  if (flaky.length) console.log(`  ${flaky.length} passed when rerun alone (flaky): ${perFile(flaky)}`);
  if (baseline) console.log(fresh.length ? `${fresh.length} NEW failure(s).` : `No new failures.`);
  else if (failures.length && mergeBase === null) console.log(`Could not compare with ${base}.`);
  return fresh.length ? 1 : 0;
}

if (flag('--full')) process.exit(run(tests, `Full suite requested: ${tests.length} test files.`));
const changed = changedFiles();
const trigger = changed.find(f => FULL_SUITE_TRIGGERS.some(re => re.test(f)));
if (trigger) process.exit(run(tests, `${trigger} changed, so running the full suite: ${tests.length} test files.`));

// Changed and deleted paths must stay resolvable so that references to them still count.
const known = new Set([...files, ...changed]);
const byBasename = new Map();
for (const f of known) {
  const name = path.posix.basename(f);
  if (name.includes('.')) byBasename.set(name, [...(byBasename.get(name) || []), f]);
}

function targets(from, literal) {
  const spec = literal.split(/[?#]/)[0].trim();
  if (!spec || spec.length > 200 || /^(https?:|data:|node:|ipfs:)/.test(spec) || /\s/.test(spec)) return [];
  const candidates = [];
  if (spec.startsWith('./') || spec.startsWith('../')) candidates.push(path.posix.join(path.posix.dirname(from), spec));
  else if (spec.includes('/')) candidates.push(spec.replace(/^\/+/, ''));
  for (const c of candidates) {
    for (const ext of RESOLVE_EXTENSIONS) if (known.has(c + ext)) return [c + ext];
  }
  // A bare file name, e.g. a path.join() segment, counts only when one file in the repo has that name.
  const same = spec.includes('/') ? [] : byBasename.get(spec) || [];
  return same.length === 1 ? same : [];
}

// importers.get(x): files whose module loading runs x. readers.get(x): files that name x by path.
const importers = new Map(), readers = new Map();
const link = (map, to, from) => { if (to !== from) { if (!map.has(to)) map.set(to, new Set()); map.get(to).add(from); } };
for (const f of known) {
  if (!CODE_FILE.test(f) || !fs.existsSync(f)) continue;
  const text = fs.readFileSync(f, 'utf8');
  const computed = COMPUTED_IMPORT.test(text);
  for (const m of text.matchAll(STRING_LITERAL)) {
    const imported = computed || IMPORT_CONTEXT.test(text.slice(Math.max(0, m.index - 12), m.index));
    for (const t of targets(f, m[1] ?? m[2] ?? m[3])) link(imported ? importers : readers, t, f);
  }
}

// Everything whose loading runs a changed file, plus test files and helpers that name a changed file by path
// (and whatever imports those helpers). Reading a file's text does not run what that file imports.
function walk(starts) {
  const via = new Map(starts.map(f => [f, null]));
  const queue = [...starts];
  const reach = (f, from) => { if (!via.has(f)) { via.set(f, from); queue.push(f); } };
  while (queue.length) {
    const f = queue.shift();
    for (const d of importers.get(f) || []) reach(d, f);
    if (changed.includes(f)) for (const r of readers.get(f) || []) if (r.startsWith('test/')) reach(r, f);
  }
  return via;
}
const via = walk(changed);
const chain = f => { const out = []; for (let x = f; x; x = via.get(x)) out.unshift(x); return out.join(' → '); };
const selected = tests.filter(t => via.has(t) && fs.existsSync(t));
const reachesTest = f => [...walk([f]).keys()].some(x => TEST_FILE.test(x) && fs.existsSync(x));
const uncovered = changed.filter(f => CODE_FILE.test(f) && !TEST_FILE.test(f) && fs.existsSync(f) && !reachesTest(f));

const report = [`${changed.length} changed file(s); ${selected.length} of ${tests.length} test files selected.`];
for (const t of selected) report.push(`  ${chain(t)}`);
if (uncovered.length) report.push(`No test reaches: ${uncovered.join(', ')}`);
if (!selected.length) report.push('Nothing to run.');
process.exit(run(selected, report.join('\n')));
