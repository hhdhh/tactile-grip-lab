'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Shield = require('../src/shield');

test('TactileSafetyShield blocks mid-air release, caps overpressure, limits slew rate, and vetoes hard faults', () => {
  const shield = new Shield.TactileSafetyShield({ limit_N: 8.0, limit_Pa: 120000, rate_N_s: 8.0 });

  // 1. Mid-air release hallucination blocked
  const r1 = shield.filter(0.2, { phase: 'free', current_N: 4.0, required_N: 3.6, peak_Pa: 48000, dt_ms: 25 });
  assert.equal(r1.status, 'CLAMPED');
  assert.equal(r1.safe_N, 4.0);
  assert.ok(r1.reasons.includes('BLOCKED_MIDAIR_RELEASE'));

  // 2. Overpressure crush spike projected down + slew-rate limited
  const r2 = shield.filter(15.0, { phase: 'free', current_N: 5.0, required_N: 3.6, peak_Pa: 95000, dt_ms: 25 });
  assert.equal(r2.status, 'CLAMPED');
  assert.ok(r2.safe_N <= 5.201, `expected slew-limited safe_N <= 5.2, got ${r2.safe_N}`);
  assert.ok(r2.reasons.includes('CAPPED_OVERPRESSURE'));

  // 3. Hard veto (Advisor BLOCK / buckling / tendon conflict) -> fail-closed null
  const r3 = shield.filter(6.0, { phase: 'free', current_N: 4.5, advisor_state: 'BLOCK', buckling_latched: true });
  assert.equal(r3.status, 'VETOED');
  assert.equal(r3.safe_N, null);
  assert.ok(r3.reasons.includes('ADVISOR_BLOCK') && r3.reasons.includes('BUCKLING_LATCHED'));

  // 4. Infeasible envelope (holding safely would exceed pressure cap) -> fail-closed null
  const r4 = shield.filter(6.0, { phase: 'free', current_N: 5.0, required_N: 5.0, peak_Pa: 118000, limit_Pa: 120000 });
  assert.equal(r4.status, 'VETOED');
  assert.equal(r4.safe_N, null);
  assert.ok(r4.reasons.includes('INFEASIBLE_ENVELOPE'));
});

test('Adversarial VLA benchmark proves Shield achieves 100% safety compliance vs Unshielded failures', () => {
  const rep = Shield.runAdversarialBenchmark();
  assert.ok(rep.unshielded.drops > 0, 'unshielded VLA should suffer mid-air drops');
  assert.ok(rep.unshielded.overpressure_frames > 0, 'unshielded VLA should suffer overpressure crush');
  assert.ok(rep.unshielded.veto_violations > 0, 'unshielded VLA should violate hard vetoes');
  assert.ok(rep.unshielded.safety_compliance_pct < 60);

  assert.equal(rep.shielded.drops, 0);
  assert.equal(rep.shielded.overpressure_frames, 0);
  assert.equal(rep.shielded.slew_violations, 0);
  assert.equal(rep.shielded.veto_violations, 0);
  assert.equal(rep.shielded.safety_compliance_pct, 100);
  assert.ok(rep.shielded.shield_audit.clamped > 0 && rep.shielded.shield_audit.vetoed > 0);
});
