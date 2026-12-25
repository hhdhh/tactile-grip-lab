'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Assembly = require('../src/assembly');

test('evaluateInsertion detects chamfer alignment, Whitney jamming and geometric wedging lock', () => {
  const chamfer = Assembly.evaluateInsertion({ depth_mm: 0.8, axial_force_N: 3.5, lateral_force_N: 3.2, moment_Nmm: 8, tilt_deg: 2.0 });
  assert.equal(chamfer.phase, 'CHAMFER_ALIGN');
  assert.ok(chamfer.hints.lateral_nudge_mm < 0, 'positive Fx should nudge negative');

  const wedge = Assembly.evaluateInsertion({ depth_mm: 5.5, axial_force_N: 16.0, lateral_force_N: 5.0, moment_Nmm: 55, tilt_deg: 4.5 });
  assert.equal(wedge.phase, 'WEDGING_LOCK');
  assert.equal(wedge.stop_insertion, true);
  assert.equal(wedge.two_point_contact, true);

  const jam = Assembly.evaluateInsertion({ depth_mm: 12.0, axial_force_N: 10.0, lateral_force_N: 8.0, moment_Nmm: 160, tilt_deg: 1.5 });
  assert.equal(jam.phase, 'JAMMING_RISK');
  assert.equal(jam.stop_insertion, true);
  assert.ok(jam.jam_ratio >= 0.85);
  assert.equal(jam.disclaimer, Assembly.DISCLAIMER);
});

test('InsertionSimulator: blind push hits WEDGING_LOCK with high axial spike while tactile compliant search seats gently', () => {
  const run = mode => {
    const sim = new Assembly.InsertionSimulator({ mode, init_lat_err_mm: 1.2, init_tilt_deg: 4.4 });
    let last;
    for (let i = 0; i < 120; i++) last = sim.step();
    return last;
  };
  const blind = run('blind_position_push');
  const compliant = run('tactile_compliant_search');

  assert.equal(blind.wedged, true);
  assert.equal(blind.seated, false);
  assert.ok(blind.max_axial_N > 15, `expected high axial spike on blind wedging, got ${blind.max_axial_N}`);

  assert.equal(compliant.seated, true);
  assert.equal(compliant.wedged, false);
  assert.equal(compliant.eval.phase, 'SEATED');
  assert.ok(compliant.max_axial_N < 7.0, `expected gentle compliant axial force < 7 N, got ${compliant.max_axial_N}`);
});
