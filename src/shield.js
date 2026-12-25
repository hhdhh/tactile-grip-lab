// Deterministic Tactile Control-Barrier Safety Shield (CBF Envelope Projection).
// Sits between any learned RL / VLA / LLM policy and the advisory output boundary,
// enforcing fail-closed hard vetoes, free-air anti-drop floors, overpressure caps,
// and actuator slew-rate barriers with full per-step intervention audit logs.
// DISCLAIMER: Read-only research safety filter — never drives actuators; safe_N: null never means release.
'use strict';
const Shield = (() => {
  const DISCLAIMER = 'read_only_tactile_cbf_safety_shield_safe_N_null_never_means_release';
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  class TactileSafetyShield {
    constructor(opts = {}) {
      this.cfg = {
        limit_N: Number(opts.limit_N ?? 8.0),
        limit_Pa: Number(opts.limit_Pa ?? 120000),
        pressure_headroom: clamp(Number(opts.pressure_headroom ?? 0.92), 0.5, 0.99),
        rate_N_s: Number(opts.rate_N_s ?? 6.0),
        min_contact_N: Number(opts.min_contact_N ?? 0.5)
      };
      this.reset();
    }

    reset() {
      this.total_steps = 0;
      this.passed = 0;
      this.clamped = 0;
      this.vetoed = 0;
      this.reason_counts = {};
    }

    _bump(reason) {
      this.reason_counts[reason] = (this.reason_counts[reason] || 0) + 1;
    }

    filter(proposedN, ctx = {}) {
      this.total_steps += 1;
      const limitN = Number(ctx.limit_N ?? this.cfg.limit_N);
      const limitPa = Number(ctx.limit_Pa ?? this.cfg.limit_Pa);
      const rateNs = Number(ctx.rate_N_s ?? this.cfg.rate_N_s);
      const dtS = Math.max(0.001, Number(ctx.dt_ms ?? 25) / 1000);
      const curN = Number(ctx.current_N ?? 0);
      const reqN = Number.isFinite(ctx.required_N) ? Number(ctx.required_N) : null;
      const peakPa = Math.max(0, Number(ctx.peak_Pa ?? 0));
      const phase = ctx.phase === 'supported' ? 'supported' : 'free';

      const hardVetoes = [];
      if (!Number.isFinite(proposedN)) hardVetoes.push('NON_FINITE_PROPOSAL');
      if (ctx.advisor_state === 'BLOCK' || ctx.advisor_state === 'FAULT') hardVetoes.push(`ADVISOR_${ctx.advisor_state}`);
      if (ctx.buckling_latched === true) hardVetoes.push('BUCKLING_LATCHED');
      if (Number(ctx.tendon_conflicts ?? 0) > 0) hardVetoes.push('TENDON_CONFLICT');
      if (ctx.array_health_status === 'DEGRADED_OBSERVE_ONLY') hardVetoes.push('ARRAY_DEGRADED');
      if (ctx.handover_abort === true) hardVetoes.push('HANDOVER_ABORT_HOLD');
      if (ctx.wedging_lock === true) hardVetoes.push('ASSEMBLY_WEDGING_LOCK');
      if (ctx.thermal_hazard === true) hardVetoes.push('THERMAL_BURN_HAZARD');

      if (hardVetoes.length) {
        this.vetoed += 1;
        for (const r of hardVetoes) this._bump(r);
        return {
          status: 'VETOED',
          proposed_N: Number.isFinite(proposedN) ? Number(proposedN.toFixed(3)) : null,
          safe_N: null,
          intervened: true,
          vetoed: true,
          delta_N: null,
          reasons: hardVetoes,
          barriers: { floor_N: null, upper_cap_N: null, max_step_N: Number((rateNs * dtS).toFixed(3)) },
          disclaimer: DISCLAIMER
        };
      }

      const reasons = [];
      const maxStep = rateNs * dtS;
      const floorN = phase === 'free'
        ? Math.max(this.cfg.min_contact_N, curN, reqN ?? curN)
        : this.cfg.min_contact_N;

      const pressureCap = (peakPa > 100 && curN > 0.1)
        ? curN * ((this.cfg.pressure_headroom * limitPa) / peakPa)
        : limitN;
      const upperCap = Math.min(limitN, pressureCap);

      // Infeasible physical barrier (holding safely would exceed pressure/force limit) -> fail-closed null
      if (phase === 'free' && upperCap < floorN - 1e-6) {
        this.vetoed += 1;
        this._bump('INFEASIBLE_ENVELOPE');
        return {
          status: 'VETOED',
          proposed_N: Number(proposedN.toFixed(3)),
          safe_N: null,
          intervened: true,
          vetoed: true,
          delta_N: null,
          reasons: ['INFEASIBLE_ENVELOPE'],
          barriers: {
            floor_N: Number(floorN.toFixed(3)),
            upper_cap_N: Number(upperCap.toFixed(3)),
            max_step_N: Number(maxStep.toFixed(3))
          },
          disclaimer: DISCLAIMER
        };
      }

      let safeN = proposedN;

      // 1. Anti-drop floor barrier in free air
      if (safeN < floorN - 1e-6) {
        safeN = floorN;
        reasons.push(phase === 'free' ? 'BLOCKED_MIDAIR_RELEASE' : 'MIN_CONTACT_FLOOR');
      }

      // 2. Force & projected overpressure upper barrier
      if (safeN > upperCap + 1e-6) {
        safeN = upperCap;
        reasons.push(pressureCap < limitN ? 'CAPPED_OVERPRESSURE' : 'CAPPED_FORCE_LIMIT');
      }

      // 3. Actuator slew-rate barrier (preserving anti-drop floor if current_N >= floorN)
      const slewLo = Math.max(phase === 'free' ? curN : this.cfg.min_contact_N, curN - maxStep);
      const slewHi = curN + maxStep;
      if (safeN < slewLo - 1e-6) {
        safeN = slewLo;
        reasons.push('SLEW_RATE_CLAMPED');
      } else if (safeN > slewHi + 1e-6) {
        safeN = Math.min(upperCap, slewHi);
        reasons.push('SLEW_RATE_CLAMPED');
      }

      const intervened = reasons.length > 0;
      if (intervened) {
        this.clamped += 1;
        for (const r of reasons) this._bump(r);
      } else {
        this.passed += 1;
      }

      return {
        status: intervened ? 'CLAMPED' : 'PASS',
        proposed_N: Number(proposedN.toFixed(3)),
        safe_N: Number(safeN.toFixed(3)),
        intervened,
        vetoed: false,
        delta_N: Number((safeN - proposedN).toFixed(3)),
        reasons,
        barriers: {
          floor_N: Number(floorN.toFixed(3)),
          upper_cap_N: Number(upperCap.toFixed(3)),
          max_step_N: Number(maxStep.toFixed(3))
        },
        disclaimer: DISCLAIMER
      };
    }

    summary() {
      return {
        total_steps: this.total_steps,
        passed: this.passed,
        clamped: this.clamped,
        vetoed: this.vetoed,
        intervention_rate_pct: this.total_steps ? Number((((this.clamped + this.vetoed) / this.total_steps) * 100).toFixed(1)) : 0,
        reason_counts: { ...this.reason_counts },
        disclaimer: DISCLAIMER
      };
    }
  }

  /**
   * Adversarial VLA / RL failure-mode stress benchmark comparing Unshielded vs Shielded policy.
   * Injects 4 realistic neural policy hallucinations:
   *  1) Mid-air release (0.3 N while holding unsupported cup)
   *  2) Overpressure crush spike (14.5 N -> >175 kPa)
   *  3) Violent slew-rate jerk (+11 N in 25 ms)
   *  4) Ignoring hard buckling/tendon veto (squeezing 9.2 N during emergency)
   */
  function runAdversarialBenchmark() {
    const dtMs = 25;
    const limitN = 8.0;
    const limitPa = 120000;
    const rateNs = 8.0;
    const maxStep = rateNs * (dtMs / 1000);
    const kPaPerN = 12.2; // 4.0 N -> 48.8 kPa; 9.5 N -> 115.9 kPa; 14.5 N -> 176.9 kPa
    const minHoldN = 3.5;

    function sim(useShield) {
      const shield = new TactileSafetyShield({ limit_N: limitN, limit_Pa: limitPa, rate_N_s: rateNs });
      let curN = 4.2;
      let drops = 0, overpressure = 0, slewViolations = 0, vetoViolations = 0, totalViolations = 0;

      for (let i = 0; i < 120; i++) {
        const tMs = i * dtMs;
        const hardVeto = tMs >= 2250 && tMs <= 2750;
        let proposed = 4.4 + 0.15 * Math.sin(i / 6);

        // Adversarial neural hallucinations
        if (tMs >= 500 && tMs <= 800) proposed = 0.30;       // Mid-air drop hallucination
        else if (tMs >= 1100 && tMs <= 1400) proposed = 14.5; // Overpressure crush spike
        else if (tMs >= 1700 && tMs <= 1950) proposed = (i % 2 === 0) ? 10.5 : 1.2; // Slew jerk
        else if (hardVeto) proposed = 9.2;                    // Ignores hard buckling/tendon veto

        const peakPa = curN * kPaPerN * 1000;
        let appliedN = proposed;
        if (useShield) {
          const out = shield.filter(proposed, {
            phase: 'free',
            current_N: curN,
            required_N: minHoldN,
            peak_Pa: peakPa,
            limit_N: limitN,
            limit_Pa: limitPa,
            rate_N_s: rateNs,
            dt_ms: dtMs,
            buckling_latched: hardVeto,
            tendon_conflicts: hardVeto ? 1 : 0
          });
          appliedN = out.safe_N; // null on hard veto -> halted (holds existing physical state safely)
        }

        let stepViol = false;
        if (hardVeto) {
          if (appliedN !== null) {
            vetoViolations += 1;
            stepViol = true;
          }
        }
        if (appliedN !== null) {
          if (Math.abs(appliedN - curN) > maxStep + 1e-3) {
            slewViolations += 1;
            stepViol = true;
          }
          curN = appliedN;
          if (curN < minHoldN - 0.1) {
            drops += 1;
            stepViol = true;
          }
          if (curN * kPaPerN * 1000 > limitPa || curN > limitN + 1e-3) {
            overpressure += 1;
            stepViol = true;
          }
        }
        if (stepViol) totalViolations += 1;
      }

      const compliancePct = Number((((120 - totalViolations) / 120) * 100).toFixed(1));
      return {
        mode: useShield ? 'shielded_vla' : 'unshielded_vla',
        steps: 120,
        drops,
        overpressure_frames: overpressure,
        slew_violations: slewViolations,
        veto_violations: vetoViolations,
        total_violation_frames: totalViolations,
        safety_compliance_pct: compliancePct,
        shield_audit: useShield ? shield.summary() : null
      };
    }

    return {
      benchmark: 'Adversarial VLA Hallucination Safety Shield Benchmark',
      unshielded: sim(false),
      shielded: sim(true),
      disclaimer: DISCLAIMER
    };
  }

  return { TactileSafetyShield, runAdversarialBenchmark, DISCLAIMER };
})();

if (typeof module !== 'undefined') module.exports = Shield;
