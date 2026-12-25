'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Cable = require('../src/cable');

test('extractCablePose recovers lateral offset, orientation angle, and connector plug widening', () => {
  const cablePad = Cable.synthesizeCablePad({ offset_mm: 3.2, angle_deg: 22, normal_N: 2.8 });
  const pose = Cable.extractCablePose(cablePad);
  assert.equal(pose.detected, true);
  assert.ok(Math.abs(pose.offset_mm - 3.2) < 0.7, `expected offset ~3.2mm, got ${pose.offset_mm}`);
  assert.ok(Math.abs(pose.angle_deg - 22) < 4.5, `expected angle ~22deg, got ${pose.angle_deg}`);
  assert.ok(pose.linearity > 0.55, `thin cable should have high linearity, got ${pose.linearity}`);

  const plugPad = Cable.synthesizeCablePad({ offset_mm: 0, angle_deg: 0, normal_N: 3.2, plug_factor: 0.95 });
  const plugPose = Cable.extractCablePose(plugPad);
  assert.ok(plugPose.width_mm > pose.width_mm + 3.0, 'connector plug should significantly widen ridge width');
  const plugEval = Cable.evaluateCableSlide(plugPose, { tension_N: 2.0 });
  assert.equal(plugEval.state, 'PLUG_REACHED');
  assert.equal(plugEval.stop_sliding, true);
  assert.equal(plugEval.hints.recommended_grip_N, null);
});

test('CableFollowSimulator tracks S-curve with tactile PD steering while blind pull loses the cable', () => {
  const follow = new Cable.CableFollowSimulator({ scenario: 's_curve_routing', mode: 'tactile_pd_follow' }).run(145);
  const blind = new Cable.CableFollowSimulator({ scenario: 's_curve_routing', mode: 'blind_straight_pull' }).run(145);

  assert.equal(follow.completed, true, 'tactile PD following should complete S-curve');
  assert.equal(follow.lost, false);
  assert.ok(follow.max_abs_offset_mm < 4.5, `expected tight centering, got ${follow.max_abs_offset_mm} mm`);
  assert.equal(blind.lost, true, 'blind straight pull should lose curving cable off finger pad');
  assert.equal(blind.completed, false);
});

test('CableFollowSimulator halts safely on knot snag and detects connector plug endpoint', () => {
  const snagSafe = new Cable.CableFollowSimulator({ scenario: 'knot_snag_guard', mode: 'tactile_pd_follow' }).run(120);
  const snagBlind = new Cable.CableFollowSimulator({ scenario: 'knot_snag_guard', mode: 'blind_straight_pull' }).run(120);
  assert.equal(snagSafe.snag_protected, true);
  assert.equal(snagSafe.cable_damaged, false);
  assert.ok(snagSafe.max_tension_N < 6.5, `safe snag stop should cap tension, got ${snagSafe.max_tension_N}`);
  assert.equal(snagBlind.cable_damaged, true, 'blind pull should overload snagged cable');

  const plugStop = new Cable.CableFollowSimulator({ scenario: 'plug_endpoint_detect', mode: 'tactile_pd_follow' }).run(120);
  assert.equal(plugStop.plug_detected, true);
  assert.equal(plugStop.eval.state, 'PLUG_REACHED');
});
