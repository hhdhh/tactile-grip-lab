'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const SDK = require('../src/index');
const { runReleaseCheck, formatMarkdown } = require('../tools/release-check');

const root = path.resolve(__dirname, '..');

test('src/index.js exports frozen unified namespace for all 28 core engines and matches src/index.d.ts', () => {
  assert.equal(Object.isFrozen(SDK), true);
  assert.equal(SDK.ENGINES.length, 28);
  const dts = fs.readFileSync(path.join(root, 'src/index.d.ts'), 'utf8');

  for (const name of SDK.ENGINES) {
    assert.ok(SDK[name] && typeof SDK[name] === 'object', `missing SDK export ${name}`);
    assert.ok(dts.includes(`export namespace ${name}`), `missing TypeScript declaration for ${name}`);
  }

  const rec = JSON.parse(fs.readFileSync(path.join(root, 'examples/pinch.json'), 'utf8'));
  const pipe = SDK.createPipeline(rec);
  const step0 = pipe.step(rec.frames[0], rec.frames[0].t_ms);
  assert.equal(step0.result.state, 'RAISE');
});

test('release-check verifies all 13 local release gates cleanly in --skip-tests mode', () => {
  const report = runReleaseCheck({ skipTests: true, stressFrames: 40 });
  assert.equal(report.ok, true, JSON.stringify(report, null, 2));
  assert.equal(report.checks.sdk_and_types.engines_exported, 28);
  assert.equal(report.checks.arena.challenges, 13);
  assert.equal(report.checks.sweep.groups, 2250);
  assert.equal(report.checks.adversarial_shield.ok, true);
  assert.equal(report.checks.adversarial_shield.shielded_compliance_pct, 100);
  assert.equal(report.checks.sim2real_stress.ok, true);
  assert.ok(report.checks.sim2real_stress.adaptive_survival_pct >= 95);
  assert.equal(report.checks.active_exploration.ok, true);
  assert.ok(report.checks.active_exploration.gp_mean_rmse_mm < 1.5);
  assert.equal(report.checks.worldmodel_mpc.ok, true);
  assert.equal(report.checks.worldmodel_mpc.mpc_pct, 100);
  assert.equal(report.checks.cross_sensor_transfer.ok, true);
  assert.equal(report.checks.cross_sensor_transfer.canonical_pct, 100);
  assert.equal(report.checks.lifecycle_fsm.ok, true);
  assert.equal(report.checks.lifecycle_fsm.fsm_pct, 100);
  assert.equal(report.checks.lifecycle_fsm.midair_drops, 0);
  assert.equal(report.checks.lifecycle_fsm.crushes, 0);
  assert.ok(formatMarkdown(report).includes('READY FOR LOCAL RELEASE REVIEW'));
});
