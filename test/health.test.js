'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Lab = require('../src/lab');
const Health = require('../src/health');

const cfg = { model: 'pinch', mu: 0.6, load_N: 2.943, factor: 1.4, limit_N: 8, limit_Pa: 120000, rate_N_s: 2 };

test('analyzePad detects hot spikes, dead holes and baseline drift, and repairs CoP & force distortion conservatively', () => {
  const cleanFrame = Lab.frame(cfg, 0, 4.0);
  const cleanPad = cleanFrame.pads[0];
  const cleanRes = Health.analyzePad(cleanPad);
  assert.equal(cleanRes.status, 'HEALTHY');
  assert.equal(cleanRes.health_score, 100);
  assert.equal(cleanRes.fault_count, 0);

  // Inject 2 hot spikes + 2 dead holes near contact center + 4 kPa thermal drift
  const faultyPad = Health.injectFaults(cleanPad, {
    hotCells: [[3, 2, 138000], [18, 12, 135000]],
    deadCells: [[11, 7], [12, 8]],
    driftPa: 4000
  });
  const rep = Health.analyzePad(faultyPad);
  assert.equal(rep.status, 'REPAIRABLE_WITH_WARNINGS');
  assert.equal(rep.repair_allowed, true);
  assert.ok(rep.fault_count >= 4);
  assert.equal(rep.recalibration_needed, true);
  assert.ok(rep.baseline_drift_Pa >= 3800);
  assert.ok(Math.abs(rep.repaired_normal_N - 4.0) < Math.abs(rep.raw_normal_N - 4.0),
    `repaired normal (${rep.repaired_normal_N}) should be closer to 4.0 N than raw (${rep.raw_normal_N})`);
  assert.ok(rep.cop_error_mm > 0.1);
  assert.equal(rep.disclaimer, Health.DISCLAIMER);
});

test('analyzePad fails closed to DEGRADED_OBSERVE_ONLY when faulty_ratio exceeds 15%', () => {
  const pad = Lab.frame(cfg, 0, 4.0).pads[0];
  const hotCells = [];
  for (let r = 0; r < 10; r++) for (let c = 0; c < 7; c++) hotCells.push([r, c, 130000]); // 70/384 = 18.2%
  const broken = Health.injectFaults(pad, { hotCells });
  const rep = Health.analyzePad(broken);
  assert.equal(rep.status, 'DEGRADED_OBSERVE_ONLY');
  assert.equal(rep.repair_allowed, false);
  assert.equal(rep.repaired_p_Pa, null);
});

test('TaxelHealthMonitor catches temporal STUCK_CONSTANT non-zero taxels across dynamic frames', () => {
  const mon = new Health.TaxelHealthMonitor({ stuck_window: 5 });
  let last;
  for (let k = 0; k < 6; k++) {
    const f = Lab.frame(cfg, k * 25, 3.6 + 0.25 * k);
    f.pads[0] = Health.injectFaults(f.pads[0], { stuckCells: [[4, 4, 28000]] });
    last = mon.step(f);
  }
  assert.equal(last.overall_status, 'REPAIRABLE_WITH_WARNINGS');
  assert.ok(last.pads[0].faults.some(x => x.r === 4 && x.c === 4 && x.kind === 'STUCK_CONSTANT'));
});
