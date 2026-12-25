'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const Lab = require('../src/lab');

const root = path.resolve(__dirname, '..');
const cli = path.join(root, 'tools/tactile.js');
const scaffold = path.join(root, 'tools/scaffold.js');

test('tactile unified CLI info --json lists all engines, hand profiles, compliance objects and commands', () => {
  const res = spawnSync(process.execPath, [cli, 'info', '--json'], { cwd: root, encoding: 'utf8' });
  assert.equal(res.status, 0, res.stderr);
  const info = JSON.parse(res.stdout);
  assert.equal(info.zero_dependencies, true);
  assert.equal(info.hand_profiles.length, 5);
  assert.equal(info.compliance_objects.length, 4);
  assert.ok(info.engines.includes('pipeline'));
  assert.ok(info.commands.includes('scaffold'));
  assert.ok(info.commands.includes('annotate'));
});

test('scaffold generates runnable sensor adapter, dexterous hand streamer and TactilePipeline plugin', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tactile-scaffold-'));
  try {
    // 1. Sensor scaffold -> run python adapter -> parse & open with Lab!
    const sDir = path.join(dir, 'sensor');
    const r1 = spawnSync(process.execPath, [scaffold, 'sensor', '--name', 'acme_skin', '--rows', '6', '--cols', '6', '--pitch', '2.5', '--unit', 'counts', '--out', sDir], { cwd: root, encoding: 'utf8' });
    assert.equal(r1.status, 0, r1.stderr);
    const py1 = spawnSync('python3', [path.join(sDir, 'acme_skin_adapter.py'), '--frames', '6'], { cwd: root, encoding: 'utf8' });
    assert.equal(py1.status, 0, py1.stderr);
    const open1 = Lab.open(Lab.parse(py1.stdout));
    assert.equal(open1.results.length, 6);

    // Refuses overwrite without --force
    const rDup = spawnSync(process.execPath, [scaffold, 'sensor', '--name', 'acme_skin', '--out', sDir], { cwd: root, encoding: 'utf8' });
    assert.notEqual(rDup.status, 0);

    // 2. Hand scaffold -> run python hand streamer -> pipe into stream.js!
    const hDir = path.join(dir, 'hand');
    const r2 = spawnSync(process.execPath, [scaffold, 'hand', '--name', 'nova_hand', '--fingers', 'T,I,M,R', '--dof', '12', '--out', hDir], { cwd: root, encoding: 'utf8' });
    assert.equal(r2.status, 0, r2.stderr);
    const py2 = spawnSync('python3', [path.join(hDir, 'nova_hand_stream.py'), '--frames', '6'], { cwd: root, encoding: 'utf8' });
    assert.equal(py2.status, 0, py2.stderr);
    const open2 = Lab.open(Lab.parse(py2.stdout));
    assert.equal(open2.results.length, 6);
    assert.equal(open2.results[0].pads.length, 4);

    // 3. Plugin scaffold -> execute generated node --test file directly!
    const pDir = path.join(dir, 'plugin');
    const r3 = spawnSync(process.execPath, [scaffold, 'plugin', '--name', 'thermal_guard', '--out', pDir], { cwd: root, encoding: 'utf8' });
    assert.equal(r3.status, 0, r3.stderr);
    const pTest = spawnSync(process.execPath, ['--test', path.join(pDir, 'thermal_guard_plugin.test.js')], { cwd: root, encoding: 'utf8' });
    assert.equal(pTest.status, 0, pTest.stderr + pTest.stdout);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
