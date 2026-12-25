'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Thermal = require('../src/thermal');
const Shield = require('../src/shield');

test('Thermal.runThermalBenchmark separates all 5 material effusivity brackets, detects hot burn hazard, and refuses low delta-T', () => {
  const rep = Thermal.runThermalBenchmark();
  assert.equal(rep.total, 7);
  assert.equal(rep.passed, 7, JSON.stringify(rep.scenarios, null, 2));
  assert.equal(rep.accuracy_pct, 100);
  assert.equal(rep.disclaimer, Thermal.DISCLAIMER);

  const al = rep.scenarios.find(s => s.scenario === 'aluminum');
  const glass = rep.scenarios.find(s => s.scenario === 'soda_glass');
  const foam = rep.scenarios.find(s => s.scenario === 'silicone_foam');
  const hot = rep.scenarios.find(s => s.scenario === 'hot_coffee_cup');
  const eq = rep.scenarios.find(s => s.scenario === 'body_temp_ambiguous');

  assert.ok(al.estimated_effusivity > glass.estimated_effusivity * 5);
  assert.ok(glass.estimated_effusivity > foam.estimated_effusivity * 4);
  assert.equal(hot.thermal_hazard, true);
  assert.equal(hot.predicted_bracket, 'HOT_SURFACE_HAZARD');
  assert.equal(eq.predicted_bracket, 'INSUFFICIENT_DELTA_T');
  assert.equal(eq.estimated_effusivity, null);
});

test('Thermal HOT_SURFACE_HAZARD chains directly into TactileSafetyShield fail-closed hard veto', () => {
  const sim = new Thermal.ThermalContactSimulator({ scenario: 'hot_coffee_cup' });
  const finalSnap = sim.run(40);
  assert.equal(finalSnap.estimate.thermal_hazard, true);

  const shield = new Shield.TactileSafetyShield({ limit_N: 8.0, limit_Pa: 120000 });
  const out = shield.filter(4.5, {
    phase: 'free',
    current_N: 4.0,
    required_N: 3.5,
    peak_Pa: 45000,
    thermal_hazard: finalSnap.estimate.thermal_hazard
  });
  assert.equal(out.status, 'VETOED');
  assert.equal(out.safe_N, null);
  assert.ok(out.reasons.includes('THERMAL_BURN_HAZARD'));
});
