'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Grip = require('../src/grip');
const Lab = require('../src/lab');
const Hand = require('../src/hand');
const Manipulation = require('../src/manipulation');

test('planPivot computes valid controlled gravity-pivot corridor and rejects infeasible geometry fail-closed', () => {
  // Feasible: com_arm=42mm, sin(60)=0.866 -> effective arm 36.4mm >> safety*r_t = 11.25mm
  const p = Manipulation.planPivot({
    mass_kg: 0.25, com_arm_mm: 42, torsion_radius_mm: 9, mu_s: 0.5, theta_deg: 60, target_deg: 15
  });
  assert.equal(p.status, 'PIVOT_FEASIBLE');
  assert.ok(p.recommended_corridor_N[0] < p.recommended_N && p.recommended_N < p.recommended_corridor_N[1]);
  assert.equal(p.disclaimer, Manipulation.DISCLAIMER);

  // Infeasible: CoM lever arm too short (6 mm < torsion_radius 9 mm) -> must fail closed!
  const bad = Manipulation.planPivot({
    mass_kg: 0.25, com_arm_mm: 6, torsion_radius_mm: 9, mu_s: 0.5, theta_deg: 60, target_deg: 15
  });
  assert.equal(bad.status, 'INFEASIBLE_CORRIDOR');
  assert.equal(bad.recommended_corridor_N, null);
  assert.equal(bad.recommended_N, null);

  // Gravity opposes target (trying to raise angle from 20 -> 70 passively)
  const opp = Manipulation.planPivot({ theta_deg: 20, target_deg: 70 });
  assert.equal(opp.status, 'GRAVITY_OPPOSES_TARGET');
  assert.equal(opp.recommended_N, null);
});

test('PivotSimulator arrests cleanly at target in corridor_auto, locks in locked_high, and slips in loose_slide', () => {
  const runMode = mode => {
    const sim = new Manipulation.PivotSimulator({ mode, theta_init_deg: 68, target_deg: 20 });
    let last;
    for (let i = 0; i < 80; i++) last = sim.step();
    return last;
  };
  const auto = runMode('corridor_auto');
  const locked = runMode('locked_high');
  const loose = runMode('loose_slide');

  assert.equal(auto.state, 'ARRESTED_AT_TARGET');
  assert.ok(Math.abs(auto.theta_deg - 20) <= 1.0);
  assert.equal(auto.slide_mm, 0);

  assert.equal(locked.state, 'LOCKED_STATIC');
  assert.equal(locked.theta_deg, 68);

  assert.equal(loose.state, 'LINEAR_SLIP_DROP');
  assert.ok(loose.slide_mm > 5);
});

test('planFingerGait forbids lifting sole opposing thumb and identifies safe non-thumb lift candidate on 5-finger Shadow hand', () => {
  const cfg = Hand.buildConfig('shadow_5f', { load_N: 2.2, mu: 0.60 });
  const frame = Lab.frame(cfg, 0, 5.2);
  const res = new Grip.Advisor(cfg).step(frame, 0);
  const gait = Manipulation.planFingerGait('shadow_5f', frame, res, { mu: 0.60, load_N: 2.2 });

  assert.equal(gait.active_fingers, 5);
  const thumb = gait.candidates.find(c => c.finger_id === 'T');
  assert.equal(thumb.liftable, false);
  assert.equal(thumb.blocked_reason, 'LOSES_OPPOSITION');
  assert.ok(gait.best_lift_candidate !== null && gait.best_lift_candidate !== 'T',
    `expected safe non-thumb lift candidate, got ${JSON.stringify(gait)}`);
});
