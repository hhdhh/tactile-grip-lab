'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { runStress, formatMarkdown } = require('../tools/stress');

const root = path.resolve(__dirname, '..');

test('stress profiler confirms all 4 tactile workloads meet 100 Hz (<10 ms p99) real-time budget', () => {
  const rep = runStress(120);
  assert.equal(rep.ok, true, JSON.stringify(rep, null, 2));
  assert.equal(rep.results.length, 4);
  for (const r of rep.results) {
    assert.ok(r.p99_ms < 10, `${r.workload} p99=${r.p99_ms}ms exceeded 10ms`);
    assert.ok(r.sustained_hz > 100, `${r.workload} hz=${r.sustained_hz}`);
  }
  assert.ok(formatMarkdown(rep).includes('PASS'));

  const cli = spawnSync(process.execPath, [path.join(root, 'tools/stress.js'), '--frames', '80', '--json'], { cwd: root, encoding: 'utf8' });
  assert.equal(cli.status, 0, cli.stderr);
  assert.equal(JSON.parse(cli.stdout).ok, true);
});
