'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Estimator = require('../src/estimator');

test('OnlinePropertyEstimator enforces conservative mu_safe <= nominal_mu even on high-friction surfaces', () => {
  const est = new Estimator.OnlinePropertyEstimator({ nominal_mu: 0.50 });
  let snap;
  for (let i = 0; i < 30; i++) {
    snap = est.update({ normal_N: 5.0, shear_N: 2.8, total_vertical_N: 5.6, torque_Nmm: 10, supported: false, incipient_peel: false, slip_mm_s: 0 });
  }
  assert.ok(snap.mu_mean > 0.56, `expected posterior mean > 0.56 after 0.56 stick evidence, got ${snap.mu_mean}`);
  assert.ok(snap.mu_safe <= 0.50, `fail-closed invariant: mu_safe (${snap.mu_safe}) must never exceed nominal_mu (0.50)`);
  assert.ok(Math.abs(snap.mass_hat_kg - 5.6 / 9.81) < 0.02);
});

test('OnlinePropertyEstimator detects low-friction incipient peeling and narrows credible interval', () => {
  const est = new Estimator.OnlinePropertyEstimator({ nominal_mu: 0.50 });
  const initWidth = est.snapshot().ci90_width;
  let snap;
  for (let i = 0; i < 12; i++) {
    snap = est.update({ normal_N: 5.0, shear_N: 1.0, total_vertical_N: 2.0, torque_Nmm: 40, supported: false, incipient_peel: true, slip_mm_s: 0 });
  }
  assert.equal(snap.status, 'LOW_FRICTION_ALERT');
  assert.equal(snap.low_friction_alert, true);
  assert.ok(snap.mu_p05 < 0.30, `expected mu_p05 < 0.30, got ${snap.mu_p05}`);
  assert.ok(snap.ci90_width < initWidth, 'credible interval should shrink with observations');
  assert.ok(Math.abs(snap.com_offset_mm - 20) < 2.0, `expected com_offset_mm ~ 20, got ${snap.com_offset_mm}`);
  assert.equal(snap.eccentric_com, true);
});

test('UnknownObjectSimulator: bayesian_adaptive saves soapy_glass while static_nominal drops it', () => {
  const adapt = new Estimator.UnknownObjectSimulator({ archetype: 'soapy_glass', mode: 'bayesian_adaptive' }).run(80);
  const blind = new Estimator.UnknownObjectSimulator({ archetype: 'soapy_glass', mode: 'static_nominal' }).run(80);
  assert.equal(blind.dropped, true, 'static nominal mu=0.50 should drop soapy glass (mu*=0.24)');
  assert.equal(adapt.dropped, false, 'bayesian_adaptive should prevent drop on soapy glass');
  assert.ok(adapt.max_slip_mm < 3.0, `expected adaptive slip < 3mm, got ${adapt.max_slip_mm}`);
  assert.ok(adapt.final_mu_safe < 0.32, `expected conservative mu_safe < 0.32, got ${adapt.final_mu_safe}`);
  assert.ok(Math.abs(adapt.final_mass_kg - 0.26) < 0.05);
});

test('UnknownObjectSimulator identifies eccentric_bottle CoM offset and oily_metal low friction', () => {
  const bottle = new Estimator.UnknownObjectSimulator({ archetype: 'eccentric_bottle', mode: 'bayesian_adaptive' }).run(80);
  const oil = new Estimator.UnknownObjectSimulator({ archetype: 'oily_metal', mode: 'bayesian_adaptive' }).run(80);
  assert.equal(bottle.dropped, false);
  assert.ok(Math.abs(bottle.final_com_mm - 28) < 3.5, `expected bottle CoM ~ 28mm, got ${bottle.final_com_mm}`);
  assert.equal(oil.dropped, false);
  assert.ok(oil.final_mu_hat < 0.28, `expected oily metal mu_hat < 0.28, got ${oil.final_mu_hat}`);
});
