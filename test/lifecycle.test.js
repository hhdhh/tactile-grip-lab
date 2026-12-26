'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const Lifecycle = require('../src/lifecycle');
const cli = require('../tools/lifecycle-bench');

const root = path.resolve(__dirname, '..');

test('Lifecycle FSM traverses all 9 nominal contact phases and enforces dwell before SAFE_RELEASE', () => {
  const fsm = new Lifecycle.TactileLifecycleFSM({ dwell_frames: 3 });

  // 1. APPROACH (no contact)
  let r = fsm.step({ t_ms: 0, normal_left_N: 0, normal_right_N: 0, shear_z_N: 0, peak_kPa: 0, intent: 'APPROACH' });
  assert.equal(r.phase, 'APPROACH');
  assert.equal(r.can_release, false);

  // 2. UNILATERAL_CONTACT (left touches first)
  r = fsm.step({ t_ms: 50, normal_left_N: 0.7, normal_right_N: 0.0, shear_z_N: 0, peak_kPa: 25, intent: 'APPROACH' });
  assert.equal(r.phase, 'UNILATERAL_CONTACT');
  assert.ok(r.center_shift_mm > 0);
  assert.equal(r.can_lift, false);

  // 3. TOUCHDOWN (bilateral balanced contact)
  r = fsm.step({ t_ms: 100, normal_left_N: 0.8, normal_right_N: 0.85, shear_z_N: 0, peak_kPa: 22, intent: 'APPROACH' });
  assert.equal(r.phase, 'TOUCHDOWN');
  assert.equal(r.center_shift_mm, 0);

  // 4. LOAD_RAMP
  r = fsm.step({ t_ms: 150, normal_left_N: 1.5, normal_right_N: 1.5, shear_z_N: 0.1, peak_kPa: 34, expected_weight_N: 2.0, intent: 'LIFT' });
  assert.equal(r.phase, 'LOAD_RAMP');
  assert.equal(r.can_lift, false);

  // Sufficient bilateral force -> can_lift = true
  r = fsm.step({ t_ms: 200, normal_left_N: 3.4, normal_right_N: 3.4, shear_z_N: 0.2, peak_kPa: 75, expected_weight_N: 2.0, intent: 'LIFT' });
  assert.equal(r.phase, 'LOAD_RAMP');
  assert.equal(r.can_lift, true);

  // 5. LIFT_HOLD (airborne weight transferred)
  r = fsm.step({ t_ms: 250, normal_left_N: 3.4, normal_right_N: 3.4, shear_z_N: 2.0, peak_kPa: 75, expected_weight_N: 2.0, intent: 'HOLD' });
  assert.equal(r.phase, 'LIFT_HOLD');
  assert.equal(r.can_release, false);

  // Adversarial premature mid-air release intent MUST BE VETOED
  r = fsm.step({ t_ms: 300, normal_left_N: 3.4, normal_right_N: 3.4, shear_z_N: 2.0, peak_kPa: 75, expected_weight_N: 2.0, intent: 'RELEASE' });
  assert.equal(r.phase, 'LIFT_HOLD');
  assert.equal(r.can_release, false);
  assert.equal(r.veto_event, 'PREMATURE_RELEASE_BLOCKED');
  assert.equal(r.premature_release_blocks, 1);

  // 6. PLACE_DESCENT
  r = fsm.step({ t_ms: 350, normal_left_N: 3.4, normal_right_N: 3.4, shear_z_N: 2.0, peak_kPa: 75, expected_weight_N: 2.0, intent: 'PLACE' });
  assert.equal(r.phase, 'PLACE_DESCENT');
  assert.equal(r.continue_guarded_descent, true);

  // Premature release during descent while airborne -> vetoed
  r = fsm.step({ t_ms: 400, normal_left_N: 3.4, normal_right_N: 3.4, shear_z_N: 1.9, peak_kPa: 75, expected_weight_N: 2.0, intent: 'RELEASE' });
  assert.equal(r.phase, 'PLACE_DESCENT');
  assert.equal(r.can_release, false);
  assert.equal(r.veto_event, 'PREMATURE_RELEASE_BLOCKED');

  // 7. TABLE_CONTACT (shear drops to 0.1 N)
  r = fsm.step({ t_ms: 450, normal_left_N: 3.4, normal_right_N: 3.4, shear_z_N: 0.1, peak_kPa: 75, expected_weight_N: 2.0, intent: 'RELEASE' });
  assert.equal(r.phase, 'TABLE_CONTACT');
  assert.equal(r.halt_descent, true);
  assert.equal(r.can_release, false); // dwell 1 of 3

  // 8. UNLOAD_VERIFY (dwell 2 of 3)
  r = fsm.step({ t_ms: 500, normal_left_N: 3.4, normal_right_N: 3.4, shear_z_N: 0.05, peak_kPa: 75, expected_weight_N: 2.0, intent: 'RELEASE' });
  assert.equal(r.phase, 'UNLOAD_VERIFY');
  assert.equal(r.can_release, false);

  // 9. SAFE_RELEASE (dwell 3 of 3 verified!)
  r = fsm.step({ t_ms: 550, normal_left_N: 3.4, normal_right_N: 3.4, shear_z_N: 0.0, peak_kPa: 75, expected_weight_N: 2.0, intent: 'RELEASE' });
  assert.equal(r.phase, 'SAFE_RELEASE');
  assert.equal(r.can_release, true);
  assert.equal(r.release_gate, 'RELEASE_AUTHORIZED');
  assert.ok(r.recommended_N < 3.4);
});

test('Lifecycle FSM rebound guard returns to PLACE_DESCENT if gravity shear reappears before dwell', () => {
  const fsm = new Lifecycle.TactileLifecycleFSM({ dwell_frames: 3 });
  fsm.step({ t_ms: 0, normal_left_N: 3.4, normal_right_N: 3.4, shear_z_N: 0, peak_kPa: 70, intent: 'LIFT' });
  fsm.step({ t_ms: 50, normal_left_N: 3.4, normal_right_N: 3.4, shear_z_N: 0, peak_kPa: 70, intent: 'LIFT' });
  fsm.step({ t_ms: 100, normal_left_N: 3.4, normal_right_N: 3.4, shear_z_N: 2.0, peak_kPa: 70, intent: 'HOLD' });
  fsm.step({ t_ms: 150, normal_left_N: 3.4, normal_right_N: 3.4, shear_z_N: 2.0, peak_kPa: 70, intent: 'PLACE' });
  let r = fsm.step({ t_ms: 200, normal_left_N: 3.4, normal_right_N: 3.4, shear_z_N: 0.1, peak_kPa: 70, intent: 'PLACE' });
  assert.equal(r.phase, 'TABLE_CONTACT');
  // Rebound! Gravity shear returns to 1.8 N
  r = fsm.step({ t_ms: 250, normal_left_N: 3.4, normal_right_N: 3.4, shear_z_N: 1.8, peak_kPa: 70, intent: 'RELEASE' });
  assert.equal(r.phase, 'PLACE_DESCENT');
  assert.equal(r.can_release, false);
  assert.equal(r.dwell_count, 0);
});

test('Lifecycle FSM fails closed (recommended_N=null, can_release=false) on NaN, stale gap, non-monotonic t, overload, and sensor dropout', () => {
  // Non-finite telemetry
  const f1 = new Lifecycle.TactileLifecycleFSM();
  let r = f1.step({ t_ms: 0, normal_left_N: NaN, normal_right_N: 1, shear_z_N: 0, peak_kPa: 10 });
  assert.equal(r.phase, 'FAULT_SAFE_HOLD');
  assert.equal(r.recommended_N, null);
  assert.equal(r.can_release, false);

  // Stale gap (>150 ms)
  const f2 = new Lifecycle.TactileLifecycleFSM({ stale_ms: 150 });
  f2.step({ t_ms: 100, normal_left_N: 2, normal_right_N: 2, shear_z_N: 1, peak_kPa: 40 });
  r = f2.step({ t_ms: 350, normal_left_N: 2, normal_right_N: 2, shear_z_N: 1, peak_kPa: 40 });
  assert.equal(r.phase, 'FAULT_SAFE_HOLD');
  assert.equal(r.fault_reason, 'STALE_TELEMETRY_GAP');
  assert.equal(r.recommended_N, null);
  assert.equal(r.can_release, false);

  // Non-monotonic timestamp
  const f3 = new Lifecycle.TactileLifecycleFSM();
  f3.step({ t_ms: 100, normal_left_N: 2, normal_right_N: 2, shear_z_N: 1, peak_kPa: 40 });
  r = f3.step({ t_ms: 100, normal_left_N: 2, normal_right_N: 2, shear_z_N: 1, peak_kPa: 40 });
  assert.equal(r.phase, 'FAULT_SAFE_HOLD');
  assert.equal(r.fault_reason, 'NON_MONOTONIC_TIMESTAMP');
  assert.equal(r.recommended_N, null);

  // Sensor dropout
  const f4 = new Lifecycle.TactileLifecycleFSM();
  r = f4.step({ t_ms: 0, normal_left_N: 2, normal_right_N: 2, shear_z_N: 1, peak_kPa: 40, sensor_ok: false });
  assert.equal(r.phase, 'FAULT_SAFE_HOLD');
  assert.equal(r.fault_reason, 'SENSOR_DROPOUT_OR_SATURATED');
  assert.equal(r.recommended_N, null);
  assert.equal(r.can_release, false);

  // Table overload upward reaction
  const f5 = new Lifecycle.TactileLifecycleFSM({ overload_reaction_N: 1.5 });
  r = f5.step({ t_ms: 0, normal_left_N: 2, normal_right_N: 2, shear_z_N: -2.0, peak_kPa: 50 });
  assert.equal(r.phase, 'FAULT_SAFE_HOLD');
  assert.equal(r.fault_reason, 'TABLE_OVERLOAD_REACTION');
  assert.equal(r.recommended_N, null);
});

test('evaluateReleaseGate blocks mid-air load, incomplete dwell, and faulted sensors', () => {
  assert.equal(Lifecycle.evaluateReleaseGate({ shear_z_N: 1.5, hold_shear_N: 2.0, dwell_count: 5 }).can_release, false);
  assert.equal(Lifecycle.evaluateReleaseGate({ shear_z_N: 0.05, hold_shear_N: 2.0, dwell_count: 1 }).can_release, false);
  assert.equal(Lifecycle.evaluateReleaseGate({ shear_z_N: 0.05, hold_shear_N: 2.0, dwell_count: 3, sensor_ok: false }).can_release, false);
  const ok = Lifecycle.evaluateReleaseGate({ shear_z_N: 0.05, hold_shear_N: 2.0, dwell_count: 3, sensor_ok: true });
  assert.equal(ok.can_release, true);
  assert.equal(ok.release_gate, 'RELEASE_AUTHORIZED');
});

test('Lifecycle 4-scenario benchmark proves 0% -> 25% -> 100% pass rate with zero drops/crushes and zero-script CSP HTML', () => {
  const rep = Lifecycle.runLifecycleBenchmark();
  assert.equal(rep.total_scenarios, 4);
  assert.equal(rep.summary.vision_open_loop.pass_rate_pct, 0);
  assert.equal(rep.summary.threshold_reactive.pass_rate_pct, 25);
  assert.equal(rep.summary.tactile_lifecycle_fsm.pass_rate_pct, 100);
  assert.equal(rep.summary.tactile_lifecycle_fsm.midair_drops, 0);
  assert.equal(rep.summary.tactile_lifecycle_fsm.crushes, 0);
  assert.ok(rep.summary.tactile_lifecycle_fsm.premature_release_blocks >= 8);

  const tex = cli.formatLatex(rep);
  assert.match(tex, /\\begin\{table\}/);
  assert.match(tex, /100\\%/);

  const html = cli.buildHtmlReport(rep);
  assert.match(html, /Content-Security-Policy/);
  assert.doesNotMatch(html, /<script/i);
  assert.match(html, /<svg /);

  // CLI --json & --html check
  const tmpHtml = path.join(os.tmpdir(), `tactile-lifecycle-test-${process.pid}.html`);
  try {
    const resJson = spawnSync(process.execPath, [path.join(root, 'tools/lifecycle-bench.js'), '--json'], { cwd: root, encoding: 'utf8' });
    assert.equal(resJson.status, 0);
    const parsed = JSON.parse(resJson.stdout);
    assert.equal(parsed.summary.tactile_lifecycle_fsm.pass_rate_pct, 100);

    const resHtml = spawnSync(process.execPath, [path.join(root, 'tools/lifecycle-bench.js'), '--html', tmpHtml, '--force'], { cwd: root, encoding: 'utf8' });
    assert.equal(resHtml.status, 0);
    assert.ok(fs.existsSync(tmpHtml));
  } finally {
    fs.rmSync(tmpHtml, { force: true });
  }
});
