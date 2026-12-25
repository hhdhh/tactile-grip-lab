'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const WorldModel = require('../src/worldmodel');
const { formatMarkdown, formatLatex, buildHtmlReport } = require('../tools/worldmodel-bench');

test('TactileWorldModel detects predictive slip before reactive breach and fails closed on non-monotonic / stale / infeasible horizons', () => {
  const wm = new WorldModel.TactileWorldModel({
    dt_ms: 25, horizon_steps: 8, latency_ms: 75, safety_factor: 1.25,
    max_force_N: 12, peak_limit_kPa: 180, max_rate_N_s: 12
  });

  // Feed rising shear while current reserve is still positive (N=4.2, mu=0.42 -> mu*N=1.764)
  let last = null;
  for (let i = 0; i < 6; i++) {
    last = wm.observe({
      t_ms: i * 25,
      normal_N: 4.2,
      shear_N: 1.35 + i * 0.075, // rising ~3.0 N/s; at i=5 shear=1.725 < 1.764 (still holding!)
      mu_safe: 0.42,
      peak_kPa: 58.8,
      supported: false
    });
  }
  assert.equal(last.status, 'PREDICTIVE_SLIP_IMMINENT');
  assert.ok(last.current_reserve_N > 0, 'must predict slip while current reserve is still positive');
  assert.ok(last.tts_ms !== null && last.tts_ms > 0 && last.tts_ms <= 200);
  assert.ok(last.recommended_N > 4.2, 'must preemptively ramp normal force');
  assert.ok(last.min_mpc_reserve_N > last.min_hold_reserve_N);

  // Non-monotonic timestamp -> FAULT with recommended_N: null
  const badTime = wm.observe({ t_ms: 100, normal_N: 4.2, shear_N: 1.5, mu_safe: 0.42, peak_kPa: 58 });
  assert.equal(badTime.status, 'FAULT');
  assert.equal(badTime.recommended_N, null);
  assert.equal(badTime.infeasibility_reason, 'NON_MONOTONIC_TIME');

  // Stale gap -> FAULT with recommended_N: null
  const stale = wm.observe({ t_ms: 1000, normal_N: 4.2, shear_N: 1.5, mu_safe: 0.42, peak_kPa: 58 });
  assert.equal(stale.status, 'FAULT');
  assert.equal(stale.recommended_N, null);
  assert.equal(stale.infeasibility_reason, 'STALE_GAP');

  // Concentrated sharp rim -> HORIZON_INFEASIBLE fail-closed
  wm.reset();
  let inf = null;
  for (let i = 0; i < 6; i++) {
    inf = wm.observe({
      t_ms: i * 25,
      normal_N: 4.5,
      shear_N: 2.6 + i * 0.12, // requires >7.5 N, but peak_limit=180 & alpha=30 -> N_ceil=6.0 N
      mu_safe: 0.42,
      peak_kPa: 4.5 * 30
    });
  }
  assert.equal(inf.status, 'HORIZON_INFEASIBLE');
  assert.equal(inf.recommended_N, null);
  assert.equal(inf.infeasibility_reason, 'SLIP_VS_OVERPRESSURE_CONFLICT');
});

test('WorldModel 75ms-latency benchmark beats open-loop and reactive control with preemptive lead and zero-script SVG report', () => {
  const rep = WorldModel.runWorldModelBenchmark();
  assert.equal(rep.total_scenarios, 4);
  assert.equal(rep.summary.predictive_mpc.passed, 4, JSON.stringify(rep.scenarios.map(s => ({ id: s.id, res: s.results })), null, 2));
  assert.equal(rep.summary.predictive_mpc.pass_rate_pct, 100);
  assert.ok(rep.summary.predictive_mpc.passed > rep.summary.reactive_advisor.passed, 'MPC must strictly outperform reactive under 75ms delay');
  assert.ok(rep.summary.open_loop.passed === 0);
  assert.ok(rep.summary.predictive_mpc.mean_lead_over_reactive_ms > 0);
  assert.equal(rep.disclaimer, WorldModel.DISCLAIMER);

  const md = formatMarkdown(rep);
  assert.ok(md.includes('Predictive MPC (200 ms)'));
  const tex = formatLatex(rep);
  assert.ok(tex.includes('\\begin{table}') && tex.includes('Predictive MPC'));
  const html = buildHtmlReport(rep);
  assert.ok(html.includes("default-src 'none'") && !html.includes('<script') && html.includes('<svg'));
});
