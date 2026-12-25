'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { diffRecordings, applyOverrides, formatMarkdown } = require('../tools/replay-diff');
const fs = require('node:fs');
const { parse } = require('../src/lab');

const root = path.resolve(__dirname, '..');
const sample = path.join(root, 'examples/pinch.json');

test('replay-diff detects zero divergence on identical configs and catches stricter mu shifts', () => {
  const rec = parse(fs.readFileSync(sample, 'utf8'));
  const same = diffRecordings(rec, rec);
  assert.equal(same.agreement_pct, 100);
  assert.equal(same.divergent_frames, 0);
  assert.equal(same.first_divergence, null);

  const loose = applyOverrides(rec, { mu: 0.70, safety_factor: 1.2 });
  const strict = applyOverrides(rec, { mu: 0.25, safety_factor: 1.8 });
  const diff = diffRecordings(loose, strict, { label_a: 'loose', label_b: 'strict' });
  assert.ok(diff.divergent_frames > 0, 'stricter mu should diverge from loose mu');
  assert.ok(diff.first_divergence !== null);
  assert.ok(diff.max_required_N_delta > 0, 'stricter mu should increase required_N');
  assert.ok(formatMarkdown(diff).includes('Tactile Replay A/B Diff Report'));
});

test('replay-diff CLI runs cleanly in --json mode via tactile diff', () => {
  const res = spawnSync(
    process.execPath,
    [path.join(root, 'tools/replay-diff.js'), '--input', sample, '--mu-a', '0.65', '--mu-b', '0.28', '--json'],
    { cwd: root, encoding: 'utf8' }
  );
  assert.equal(res.status, 0, res.stderr);
  const parsed = JSON.parse(res.stdout);
  assert.ok(parsed.frames_compared > 0);
  assert.ok(parsed.divergent_frames > 0);
});
