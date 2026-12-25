'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Physics = require('../src/physics');

test('open-loop fixed grip drops the cup when surface friction drops wet', () => {
  const res = Physics.runEpisode({
    mode: 'open_loop',
    initial_N: 3.8,
    mu_s_init: 0.55,
    mu_s_after: 0.30,
    mu_drop_at_ms: 800,
    mu_drop_span_ms: 600,
    pour_rate_kg_s: 0.05,
    slosh_accel_m_s2: 1.0,
    duration_ms: 3000
  });
  assert.equal(res.dropped, true);
  assert.equal(res.final_state, 'DROPPED');
  assert.ok(res.first_gross_slip_ms !== null && res.first_gross_slip_ms > 800);
  assert.ok(res.first_incipient_alarm_ms !== null, 'incipient peel detector must fire before gross slip');
  assert.ok(res.lead_time_ms > 50, `expected positive incipient lead time > 50 ms, got ${res.lead_time_ms}`);
  assert.equal(res.disclaimer, Physics.DISCLAIMER);
});

test('advisor_plus_incipient proactively catches unexpected wet friction drop without dropping', () => {
  const shared = {
    initial_N: 3.8,
    mu_s_init: 0.55,
    mu_s_after: 0.30,
    mu_drop_at_ms: 800,
    mu_drop_span_ms: 600,
    advisor_mu: 0.48,
    pour_rate_kg_s: 0.03,
    slosh_accel_m_s2: 0.9,
    duration_ms: 3000
  };
  const open = Physics.runEpisode({ ...shared, mode: 'open_loop' });
  const advOnly = Physics.runEpisode({ ...shared, mode: 'advisor_only' });
  const closed = Physics.runEpisode({ ...shared, mode: 'advisor_plus_incipient' });

  assert.equal(open.dropped, true);
  assert.equal(advOnly.dropped, true, 'static advisor_mu=0.48 alone cannot anticipate sudden drop to mu=0.30');
  assert.equal(closed.dropped, false);
  assert.ok(closed.max_slip_mm < 2.5, `closed-loop slip should stay tiny, got ${closed.max_slip_mm} mm`);
  assert.ok(closed.max_peak_kPa < 120, `closed-loop must stay under limit_Pa, got ${closed.max_peak_kPa} kPa`);
  assert.ok(closed.first_incipient_alarm_ms !== null);
});

test('advisor_only catches pouring + sloshing under nominal friction while open_loop slips', () => {
  const shared = {
    initial_N: 3.4,
    mu_s_init: 0.48,
    mu_s_after: 0.48,
    advisor_mu: 0.48,
    pour_rate_kg_s: 0.06,
    pour_duration_s: 2.5,
    slosh_accel_m_s2: 1.0,
    duration_ms: 3000
  };
  const open = Physics.runEpisode({ ...shared, mode: 'open_loop' });
  const adv = Physics.runEpisode({ ...shared, mode: 'advisor_only' });

  assert.equal(open.dropped, true);
  assert.equal(adv.dropped, false);
  assert.ok(adv.max_slip_mm < 0.5, `advisor_only should prevent slip when mu matches model, got ${adv.max_slip_mm}`);
});

test('physics sandbox obeys overpressure veto and preserves exact normal force integration', () => {
  const sb = new Physics.Sandbox({
    mode: 'advisor_plus_incipient',
    limit_N: 8.0,
    limit_Pa: 95000,
    initial_N: 4.0
  });
  for (let i = 0; i < 40; i++) {
    const out = sb.step();
    const p0 = out.result.pads[0];
    assert.ok(Math.abs(p0.normal_N - out.physics.normal_N) < 1e-2, 'integrated pad normal force matches physics state');
    assert.ok(out.physics.cmd_N <= 8.0 + 1e-9);
    assert.ok(out.physics.normal_N <= 8.0 + 1e-9);
  }
  assert.throws(() => sb.setMode('invalid'), /INVALID_MODE/);
});
