'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Bimanual = require('../src/bimanual');

test('evaluateCoCarry distinguishes balanced carry, load imbalance and opposing horizontal shear fight', () => {
  const ok = Bimanual.evaluateCoCarry(
    { normal_N: 4.5, load_carry_N: 2.0, tangent_x_N: 0.2, mu_low: 0.55, peak_Pa: 40000 },
    { normal_N: 4.5, load_carry_N: 2.0, tangent_x_N: 0.2, mu_low: 0.55, peak_Pa: 40000 },
    { total_load_N: 4.0 }
  );
  assert.equal(ok.status, 'CO_CARRY_BALANCED');
  assert.equal(ok.internal_tension_N, 0);

  const fight = Bimanual.evaluateCoCarry(
    { normal_N: 5.0, load_carry_N: 2.0, tangent_x_N: -2.2, mu_low: 0.55, peak_Pa: 45000 },
    { normal_N: 5.0, load_carry_N: 2.0, tangent_x_N: 2.2, mu_low: 0.55, peak_Pa: 45000 },
    { total_load_N: 4.0 }
  );
  assert.equal(fight.status, 'INTERNAL_TENSION_CONFLICT');
  assert.equal(fight.internal_tension_N, 2.2);

  const asym = Bimanual.evaluateCoCarry(
    { normal_N: 5.0, load_carry_N: 3.4, tangent_x_N: 0, mu_low: 0.55, peak_Pa: 45000 },
    { normal_N: 5.0, load_carry_N: 0.6, tangent_x_N: 0, mu_low: 0.55, peak_Pa: 45000 },
    { total_load_N: 4.0 }
  );
  assert.equal(asym.status, 'LOAD_IMBALANCE');
  assert.equal(asym.disclaimer, Bimanual.DISCLAIMER);
});

test('HandoverSimulator clears donor release only after dwell in nominal mode and aborts fail-closed on receiver slip or tension fight', () => {
  const run = mode => {
    const sim = new Bimanual.HandoverSimulator({ mode });
    let last;
    for (let i = 0; i < 110; i++) last = sim.step();
    return last;
  };
  const ok = run('nominal_handover');
  assert.equal(ok.phase, 'RECEIVER_SECURED');
  assert.equal(ok.donor_may_release, true);
  assert.equal(ok.aborted, false);

  const slip = run('receiver_slip_abort');
  assert.equal(slip.phase, 'HANDOVER_ABORT_HOLD');
  assert.equal(slip.donor_may_release, false);
  assert.equal(slip.abort_reason, 'RECEIVER_SLIP');

  const fight = run('tension_fight');
  assert.equal(fight.phase, 'HANDOVER_ABORT_HOLD');
  assert.equal(fight.donor_may_release, false);
  assert.equal(fight.abort_reason, 'INTERNAL_TENSION_CONFLICT');
});
