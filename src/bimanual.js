// Bimanual (dual-arm / dual-hand) tactile co-carrying & fail-closed object handover coordinator.
// Zero-dependency pure JS. Read-only coordination & simulation — never commands actuators.
'use strict';
const Bimanual = (() => {
  const DISCLAIMER = 'read_only_bimanual_tactile_coordinator_not_hardware_certified';
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  function handMetrics(h, limitPa) {
    const N = Math.max(0, Number(h?.normal_N ?? 0));
    const mu = Math.max(0.01, Number(h?.mu_low ?? 0.5));
    const carry = Math.max(0, Number(h?.load_carry_N ?? 0));
    const tx = Number(h?.tangent_x_N ?? 0);
    const tangent = Math.hypot(tx, carry);
    const capacity = 2 * mu * N;
    const reserve = capacity - tangent;
    const peakPa = Math.max(0, Number(h?.peak_Pa ?? 0));
    const overpressure = peakPa >= limitPa;
    return {
      normal_N: Number(N.toFixed(3)),
      load_carry_N: Number(carry.toFixed(3)),
      tangent_x_N: Number(tx.toFixed(3)),
      capacity_N: Number(capacity.toFixed(3)),
      reserve_N: Number(reserve.toFixed(3)),
      peak_kPa: Number((peakPa / 1000).toFixed(1)),
      overpressure,
      slip: Boolean(h?.slip),
      buckling: Boolean(h?.buckling),
      healthy: N >= 0.3 && reserve > 0 && !overpressure && !h?.slip && !h?.buckling
    };
  }

  /**
   * Evaluate dual-hand co-carrying load balance, horizontal internal tension conflict,
   * and per-hand conservative friction reserve.
   */
  function evaluateCoCarry(leftRaw, rightRaw, opts = {}) {
    const totalLoad = Math.max(0.1, Number(opts.total_load_N ?? 4.0));
    const limitPa = Number(opts.limit_Pa ?? 120000);
    const maxImbalance = Number(opts.max_imbalance ?? 0.35);
    const maxTension = Number(opts.max_tension_N ?? 1.5);

    const left = handMetrics(leftRaw, limitPa);
    const right = handMetrics(rightRaw, limitPa);
    const carriedSum = left.load_carry_N + right.load_carry_N;
    const leftShare = carriedSum > 1e-6 ? left.load_carry_N / carriedSum : 0;
    const rightShare = carriedSum > 1e-6 ? right.load_carry_N / carriedSum : 0;
    const imbalance = Math.abs(leftShare - rightShare);

    // Opposite horizontal shears indicate the two arms are fighting (pulling/crushing) the object.
    const fighting = left.tangent_x_N * right.tangent_x_N < 0;
    const internalTension = fighting ? Math.min(Math.abs(left.tangent_x_N), Math.abs(right.tangent_x_N)) : 0;

    let status = 'CO_CARRY_BALANCED';
    const reasons = [];
    if (!left.healthy || !right.healthy || carriedSum < totalLoad * 0.85) {
      status = 'HAND_AT_RISK';
      if (!left.healthy) reasons.push('LEFT_HAND_UNSAFE');
      if (!right.healthy) reasons.push('RIGHT_HAND_UNSAFE');
      if (carriedSum < totalLoad * 0.85) reasons.push('INSUFFICIENT_TOTAL_SUPPORT');
    } else if (internalTension > maxTension) {
      status = 'INTERNAL_TENSION_CONFLICT';
      reasons.push('OPPOSING_HORIZONTAL_SHEAR');
    } else if (imbalance > maxImbalance) {
      status = 'LOAD_IMBALANCE';
      reasons.push('ASYMMETRIC_LOAD_SHARE');
    }

    return {
      status,
      reasons,
      total_load_N: Number(totalLoad.toFixed(3)),
      left_share: Number(leftShare.toFixed(3)),
      right_share: Number(rightShare.toFixed(3)),
      imbalance_ratio: Number(imbalance.toFixed(3)),
      internal_tension_N: Number(internalTension.toFixed(3)),
      left,
      right,
      disclaimer: DISCLAIMER
    };
  }

  /**
   * Fail-closed tactile handover coordinator (Donor -> Receiver).
   * Donor is NEVER cleared to release until Receiver sustains full independent load
   * support with conservative safety factor for `dwell_frames` consecutive ticks.
   */
  class HandoverCoordinator {
    constructor(opts = {}) {
      this.totalLoadN = Number(opts.total_load_N ?? 3.0);
      this.factor = Number(opts.factor ?? 1.4);
      this.limitPa = Number(opts.limit_Pa ?? 120000);
      this.maxTensionN = Number(opts.max_tension_N ?? 1.5);
      this.dwellFrames = Number(opts.dwell_frames ?? 3);
      this.reset();
    }

    reset() {
      this.phase = 'DONOR_HOLDING';
      this.securedStreak = 0;
      this.aborted = false;
      this.abortReason = null;
    }

    step(donorRaw, receiverRaw, t_ms = 0) {
      const donor = handMetrics(donorRaw, this.limitPa);
      const receiver = handMetrics(receiverRaw, this.limitPa);
      const fighting = donor.tangent_x_N * receiver.tangent_x_N < 0;
      const tension = fighting ? Math.min(Math.abs(donor.tangent_x_N), Math.abs(receiver.tangent_x_N)) : 0;

      const receiverHasContact = receiver.normal_N >= 0.3;
      const receiverHasCapacity = receiver.capacity_N >= this.factor * this.totalLoadN;
      const receiverCarriesFull = receiver.load_carry_N >= 0.85 * this.totalLoadN;
      const receiverFault = receiver.slip || receiver.buckling || receiver.overpressure || receiver.reserve_N <= 0;

      if (this.aborted) {
        this.phase = 'HANDOVER_ABORT_HOLD';
      } else if (receiverHasContact && (receiverFault || tension > this.maxTensionN)) {
        this.aborted = true;
        this.abortReason = receiver.slip ? 'RECEIVER_SLIP'
          : receiver.buckling ? 'RECEIVER_BUCKLING'
            : receiver.overpressure ? 'RECEIVER_OVERPRESSURE'
              : tension > this.maxTensionN ? 'INTERNAL_TENSION_CONFLICT'
                : 'RECEIVER_LOW_RESERVE';
        this.securedStreak = 0;
        this.phase = 'HANDOVER_ABORT_HOLD';
      } else if (!receiverHasContact) {
        this.securedStreak = 0;
        this.phase = 'DONOR_HOLDING';
      } else if (!receiverHasCapacity) {
        this.securedStreak = 0;
        this.phase = 'RECEIVER_CONTACT';
      } else if (!receiverCarriesFull) {
        this.securedStreak = 0;
        this.phase = 'LOAD_TRANSFER';
      } else {
        this.securedStreak++;
        this.phase = this.securedStreak >= this.dwellFrames ? 'RECEIVER_SECURED' : 'LOAD_TRANSFER';
      }

      const donor_may_release = !this.aborted && this.phase === 'RECEIVER_SECURED';
      return {
        t_ms,
        phase: this.phase,
        donor_may_release,
        aborted: this.aborted,
        abort_reason: this.abortReason,
        secured_streak: this.securedStreak,
        required_dwell: this.dwellFrames,
        internal_tension_N: Number(tension.toFixed(3)),
        donor_share: Number(clamp(donor.load_carry_N / this.totalLoadN, 0, 1.5).toFixed(3)),
        receiver_share: Number(clamp(receiver.load_carry_N / this.totalLoadN, 0, 1.5).toFixed(3)),
        donor,
        receiver,
        disclaimer: DISCLAIMER
      };
    }
  }

  /**
   * Deterministic 40 Hz dual-hand handover simulator for testing & offline UI animation.
   */
  class HandoverSimulator {
    constructor(opts = {}) {
      this.cfg = {
        total_load_N: opts.total_load_N ?? 3.0,
        mu_donor: opts.mu_donor ?? 0.55,
        mu_receiver: opts.mu_receiver ?? 0.55,
        mode: opts.mode ?? 'nominal_handover', // 'nominal_handover' | 'receiver_slip_abort' | 'tension_fight'
        dt_ms: opts.dt_ms ?? 25
      };
      this.coord = new HandoverCoordinator({ total_load_N: this.cfg.total_load_N, dwell_frames: 4 });
      this.reset();
    }

    reset(override = null) {
      if (override) this.cfg = { ...this.cfg, ...override };
      this.coord = new HandoverCoordinator({ total_load_N: this.cfg.total_load_N, dwell_frames: 4 });
      this.t_ms = 0;
      this.donorN = 4.6;
      this.recvN = 0;
      this.transfer = 0; // 0 = donor carries 100%, 1 = receiver carries 100%
    }

    step() {
      const c = this.cfg;
      const t = this.t_ms / 1000;
      let recvSlip = false;
      let txDonor = 0, txRecv = 0;

      if (!this.coord.aborted) {
        if (t < 0.45) {
          this.recvN = 0;
          this.transfer = 0;
        } else if (t < 1.0) {
          const u = clamp((t - 0.45) / 0.55, 0, 1);
          this.recvN = 4.8 * u;
          this.transfer = 0.15 * u;
        } else if (t < 2.2) {
          const u = clamp((t - 1.0) / 1.2, 0, 1);
          this.recvN = 4.8;
          this.transfer = 0.15 + 0.85 * u;
          if (c.mode === 'receiver_slip_abort' && t >= 1.45) {
            recvSlip = true;
          }
          if (c.mode === 'tension_fight' && t >= 1.35) {
            txDonor = -2.1;
            txRecv = 2.1;
          }
        } else {
          this.recvN = 4.8;
          this.transfer = 1.0;
          if (this.coord.phase === 'RECEIVER_SECURED') {
            this.donorN = Math.max(0.4, this.donorN - 0.25);
          }
        }
      } else {
        // Fail-closed abort: donor immediately re-assumes full load & holds steady!
        this.transfer = Math.max(0, this.transfer - 0.12);
        this.donorN = 5.2;
      }

      const donorCarry = c.total_load_N * (1 - this.transfer);
      const recvCarry = c.total_load_N * this.transfer;
      const snap = this.coord.step(
        { normal_N: this.donorN, load_carry_N: donorCarry, tangent_x_N: txDonor, mu_low: c.mu_donor, peak_Pa: this.donorN * 11500 },
        { normal_N: this.recvN, load_carry_N: recvCarry, tangent_x_N: txRecv, mu_low: c.mu_receiver, peak_Pa: this.recvN * 11500, slip: recvSlip },
        this.t_ms
      );
      this.t_ms += c.dt_ms;
      return snap;
    }
  }

  return { evaluateCoCarry, HandoverCoordinator, HandoverSimulator, DISCLAIMER };
})();
if (typeof module !== 'undefined') module.exports = Bimanual;
