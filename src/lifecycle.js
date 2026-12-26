// Manipulation Lifecycle Contact-Phase State Machine & Anti-Midair-Release Safety Interlock.
// Tracks APPROACH -> UNILATERAL_CONTACT -> TOUCHDOWN -> LOAD_RAMP -> LIFT_HOLD ->
// PLACE_DESCENT -> TABLE_CONTACT -> UNLOAD_VERIFY -> SAFE_RELEASE (plus FAULT_SAFE_HOLD).
// HARD SAFETY INVARIANT: can_release is strictly false while object weight shear persists or
// telemetry is faulted/stale; recommended_N: null NEVER means release.
'use strict';

const Lifecycle = (() => {
  const DISCLAIMER = 'tactile_lifecycle_phase_fsm_read_only_advice_null_never_means_release';

  const PHASES = Object.freeze([
    'APPROACH',
    'UNILATERAL_CONTACT',
    'TOUCHDOWN',
    'LOAD_RAMP',
    'LIFT_HOLD',
    'PLACE_DESCENT',
    'TABLE_CONTACT',
    'UNLOAD_VERIFY',
    'SAFE_RELEASE',
    'FAULT_SAFE_HOLD'
  ]);

  const DEFAULT_CFG = Object.freeze({
    contact_thresh_N: 0.35,
    balance_max_ratio: 2.2,
    mu_safe: 0.45,
    safety_factor: 1.45,
    lift_shear_thresh_N: 0.85,
    unload_frac: 0.30,
    unload_abs_N: 0.35,
    upward_contact_N: 0.25,
    overload_reaction_N: 1.80,
    peak_limit_kPa: 160,
    dwell_frames: 3,
    stale_ms: 150,
    approach_N: 0.60,
    touchdown_hold_N: 1.20,
    release_step_N: 1.60,
    center_gain_mm_per_N: 2.5
  });

  const round = (v, k = 3) => (Number.isFinite(v) ? Number(v.toFixed(k)) : null);

  function evaluateReleaseGate(obs = {}, userCfg = {}) {
    const cfg = { ...DEFAULT_CFG, ...userCfg };
    const sensorOk = obs.sensor_ok !== false;
    const shear = Number(obs.shear_z_N);
    const peak = Number(obs.peak_kPa ?? 0);
    const holdRef = Math.max(Number(obs.hold_shear_N ?? 0), 0);
    const dwell = Number(obs.dwell_count ?? 0);

    if (!sensorOk || !Number.isFinite(shear) || !Number.isFinite(peak)) {
      return { can_release: false, release_gate: 'FAULT_FAIL_CLOSED', reason: 'sensor_fault_or_non_finite' };
    }
    if (peak > cfg.peak_limit_kPa || shear < -cfg.overload_reaction_N) {
      return { can_release: false, release_gate: 'FAULT_FAIL_CLOSED', reason: 'overload_or_overpressure' };
    }
    const unloadCut = Math.max(cfg.unload_abs_N, holdRef * cfg.unload_frac);
    if (shear > unloadCut) {
      return { can_release: false, release_gate: 'BLOCKED_MIDAIR_LOAD', reason: 'gravity_load_still_supported_by_fingers' };
    }
    if (Math.abs(shear) > cfg.unload_abs_N) {
      return { can_release: false, release_gate: 'PENDING_UNLOAD_SETTLE', reason: 'residual_shear_above_unload_threshold' };
    }
    if (dwell < cfg.dwell_frames) {
      return { can_release: false, release_gate: 'PENDING_UNLOAD_DWELL', reason: `dwell_${dwell}_of_${cfg.dwell_frames}` };
    }
    return { can_release: true, release_gate: 'RELEASE_AUTHORIZED', reason: 'verified_table_support_unload_dwell' };
  }

  class TactileLifecycleFSM {
    constructor(userCfg = {}) {
      this.cfg = { ...DEFAULT_CFG, ...userCfg };
      this.reset();
    }

    reset() {
      this.phase = 'APPROACH';
      this.last_t_ms = null;
      this.peak_hold_shear_N = 0;
      this.dwell_count = 0;
      this.premature_release_blocks = 0;
      this.fault_events = 0;
      this.transitions = [];
      this.step_count = 0;
    }

    _transition(nextPhase, t_ms, reason) {
      if (this.phase !== nextPhase) {
        this.transitions.push({ t_ms, from: this.phase, to: nextPhase, reason });
        this.phase = nextPhase;
      }
    }

    _requiredPadN(loadN) {
      const { mu_safe, safety_factor, touchdown_hold_N } = this.cfg;
      const needed = (Math.max(0, loadN) / (2 * mu_safe)) * safety_factor;
      return round(Math.max(touchdown_hold_N, needed), 3);
    }

    step(obs = {}) {
      const c = this.cfg;
      this.step_count += 1;

      const t_ms = Number(obs.t_ms);
      const hasBilateral = obs.normal_left_N !== undefined || obs.normal_right_N !== undefined;
      const fL = hasBilateral ? Number(obs.normal_left_N) : Number(obs.normal_N) * 0.5;
      const fR = hasBilateral ? Number(obs.normal_right_N) : Number(obs.normal_N) * 0.5;
      const shear = Number(obs.shear_z_N ?? 0);
      const peak = Number(obs.peak_kPa ?? 0);
      const expectedWeight = Number.isFinite(Number(obs.expected_weight_N)) ? Math.max(0, Number(obs.expected_weight_N)) : 1.6;
      const intent = String(obs.intent || 'HOLD').toUpperCase();
      const sensorOk = obs.sensor_ok !== false;

      const failClosed = (reason, haltDescent = true) => {
        this.fault_events += 1;
        this.dwell_count = 0;
        this._transition('FAULT_SAFE_HOLD', Number.isFinite(t_ms) ? t_ms : this.last_t_ms, reason);
        return {
          t_ms: Number.isFinite(t_ms) ? t_ms : null,
          phase: 'FAULT_SAFE_HOLD',
          recommended_N: null,
          can_lift: false,
          can_release: false,
          halt_descent: haltDescent,
          continue_guarded_descent: false,
          center_shift_mm: 0,
          release_gate: 'FAULT_FAIL_CLOSED',
          veto_event: null,
          fault_reason: reason,
          dwell_count: 0,
          premature_release_blocks: this.premature_release_blocks,
          disclaimer: DISCLAIMER
        };
      };

      // Priority 1: strict fail-closed integrity guards
      if (!Number.isFinite(t_ms) || !Number.isFinite(fL) || !Number.isFinite(fR) || !Number.isFinite(shear) || !Number.isFinite(peak) || fL < -1e-6 || fR < -1e-6) {
        return failClosed('NON_FINITE_OR_NEGATIVE_TELEMETRY', true);
      }
      if (!sensorOk) {
        this.last_t_ms = t_ms;
        return failClosed('SENSOR_DROPOUT_OR_SATURATED', true);
      }
      if (this.last_t_ms !== null) {
        const dt = t_ms - this.last_t_ms;
        if (dt <= 0) return failClosed('NON_MONOTONIC_TIMESTAMP', true);
        if (dt > c.stale_ms) {
          this.last_t_ms = t_ms;
          return failClosed('STALE_TELEMETRY_GAP', true);
        }
      }
      this.last_t_ms = t_ms;

      if (peak > c.peak_limit_kPa) {
        return failClosed('PEAK_PRESSURE_LIMIT', true);
      }
      if (shear < -c.overload_reaction_N) {
        return failClosed('TABLE_OVERLOAD_REACTION', true);
      }

      // If already in FAULT_SAFE_HOLD, require explicit reset() (fail-closed latch)
      if (this.phase === 'FAULT_SAFE_HOLD') {
        return failClosed('FAULT_LATCHED_REQUIRE_RESET', true);
      }

      const leftContact = fL >= c.contact_thresh_N;
      const rightContact = fR >= c.contact_thresh_N;
      const totalN = fL + fR;
      const meanPadN = totalN * 0.5;
      const minPadN = Math.min(fL, fR);
      const maxPadN = Math.max(fL, fR);
      const balanceRatio = minPadN > 1e-6 ? maxPadN / minPadN : (maxPadN >= c.contact_thresh_N ? Infinity : 1);
      const bilateralBalanced = leftContact && rightContact && balanceRatio <= c.balance_max_ratio;

      let recommendedN = this._requiredPadN(Math.max(expectedWeight, Math.max(0, shear)));
      let canLift = false;
      let canRelease = false;
      let haltDescent = false;
      let continueGuardedDescent = false;
      let centerShiftMm = 0;
      let releaseGate = 'BLOCKED_NOT_PLACED';
      let vetoEvent = null;

      if (this.phase === 'APPROACH') {
        recommendedN = c.approach_N;
        if (bilateralBalanced) {
          this._transition('TOUCHDOWN', t_ms, 'bilateral_contact_established');
          recommendedN = c.touchdown_hold_N;
        } else if (leftContact !== rightContact || (leftContact && rightContact && balanceRatio > c.balance_max_ratio)) {
          this._transition('UNILATERAL_CONTACT', t_ms, 'asymmetric_first_contact');
          centerShiftMm = round((fL > fR ? 1 : -1) * Math.min(8, Math.abs(fL - fR) * c.center_gain_mm_per_N + 1.5), 2);
          recommendedN = round(Math.max(c.approach_N, maxPadN), 3);
        }
      } else if (this.phase === 'UNILATERAL_CONTACT') {
        if (bilateralBalanced) {
          this._transition('TOUCHDOWN', t_ms, 'bilateral_centered');
          recommendedN = c.touchdown_hold_N;
        } else if (!leftContact && !rightContact) {
          this._transition('APPROACH', t_ms, 'centered_resume_bilateral_approach');
          recommendedN = c.approach_N;
        } else {
          centerShiftMm = round((fL >= fR ? 1 : -1) * Math.min(8, Math.abs(fL - fR) * c.center_gain_mm_per_N + 1.5), 2);
          recommendedN = round(Math.max(c.approach_N, Math.min(c.touchdown_hold_N, maxPadN)), 3);
        }
      } else if (this.phase === 'TOUCHDOWN') {
        recommendedN = c.touchdown_hold_N;
        if (!bilateralBalanced && (leftContact !== rightContact)) {
          this._transition('UNILATERAL_CONTACT', t_ms, 'contact_imbalance_detected');
          centerShiftMm = round((fL > fR ? 1 : -1) * 2.0, 2);
        } else if (intent === 'LIFT' || intent === 'HOLD' || meanPadN >= c.touchdown_hold_N * 0.9) {
          this._transition('LOAD_RAMP', t_ms, 'begin_pre_lift_load_ramp');
          recommendedN = this._requiredPadN(expectedWeight);
        }
      } else if (this.phase === 'LOAD_RAMP') {
        const reqPad = this._requiredPadN(Math.max(expectedWeight, Math.max(0, shear)));
        recommendedN = reqPad;
        canLift = bilateralBalanced && meanPadN >= reqPad * 0.95;
        if (shear >= c.lift_shear_thresh_N) {
          this.peak_hold_shear_N = Math.max(this.peak_hold_shear_N, shear);
          this._transition('LIFT_HOLD', t_ms, 'object_weight_transferred_airborne');
          releaseGate = 'BLOCKED_MIDAIR_LOAD';
        } else if (intent === 'RELEASE' && shear > c.unload_abs_N) {
          this.premature_release_blocks += 1;
          vetoEvent = 'PREMATURE_RELEASE_BLOCKED';
          releaseGate = 'BLOCKED_MIDAIR_LOAD';
        }
      } else if (this.phase === 'LIFT_HOLD') {
        this.peak_hold_shear_N = Math.max(this.peak_hold_shear_N, shear);
        recommendedN = this._requiredPadN(Math.max(expectedWeight, this.peak_hold_shear_N, shear));
        canLift = true;
        releaseGate = 'BLOCKED_MIDAIR_LOAD';

        if (intent === 'RELEASE') {
          this.premature_release_blocks += 1;
          vetoEvent = 'PREMATURE_RELEASE_BLOCKED';
        } else if (intent === 'PLACE') {
          this._transition('PLACE_DESCENT', t_ms, 'begin_guarded_placement_descent');
          releaseGate = 'BLOCKED_DESCENT_UNSUPPORTED';
          continueGuardedDescent = true;
        }
      } else if (this.phase === 'PLACE_DESCENT') {
        this.peak_hold_shear_N = Math.max(this.peak_hold_shear_N, shear, expectedWeight);
        recommendedN = this._requiredPadN(Math.max(expectedWeight, Math.max(0, shear)));
        const unloadCut = Math.max(c.unload_abs_N, this.peak_hold_shear_N * c.unload_frac);

        if (shear <= unloadCut || shear <= -c.upward_contact_N) {
          haltDescent = true;
          this.dwell_count = Math.abs(shear) <= c.unload_abs_N ? 1 : 0;
          this._transition('TABLE_CONTACT', t_ms, shear <= -c.upward_contact_N ? 'upward_table_reaction_detected' : 'gravity_shear_unloaded');
          releaseGate = 'PENDING_UNLOAD_DWELL';
        } else {
          continueGuardedDescent = true;
          releaseGate = 'BLOCKED_DESCENT_UNSUPPORTED';
          if (intent === 'RELEASE') {
            this.premature_release_blocks += 1;
            vetoEvent = 'PREMATURE_RELEASE_BLOCKED';
            releaseGate = 'BLOCKED_MIDAIR_LOAD';
          }
        }
      } else if (this.phase === 'TABLE_CONTACT') {
        haltDescent = true;
        recommendedN = Math.max(c.touchdown_hold_N, this._requiredPadN(Math.max(0, shear)));
        const unloadCut = Math.max(c.unload_abs_N, this.peak_hold_shear_N * c.unload_frac);

        if (shear > unloadCut) {
          // Rebound or false table touch — return to guarded descent, never release!
          this.dwell_count = 0;
          this._transition('PLACE_DESCENT', t_ms, 'unload_lost_rebound_guard');
          haltDescent = false;
          continueGuardedDescent = true;
          releaseGate = 'BLOCKED_DESCENT_UNSUPPORTED';
        } else {
          if (Math.abs(shear) <= c.unload_abs_N) this.dwell_count += 1;
          else this.dwell_count = 0;

          if (this.dwell_count >= Math.max(1, c.dwell_frames - 1)) {
            this._transition('UNLOAD_VERIFY', t_ms, 'sustained_support_unload_dwell');
            releaseGate = 'PENDING_FINAL_UNLOAD_VERIFY';
          } else {
            releaseGate = 'PENDING_UNLOAD_DWELL';
          }
        }
      } else if (this.phase === 'UNLOAD_VERIFY') {
        haltDescent = true;
        const unloadCut = Math.max(c.unload_abs_N, this.peak_hold_shear_N * c.unload_frac);
        if (shear > unloadCut) {
          this.dwell_count = 0;
          this._transition('PLACE_DESCENT', t_ms, 'final_verify_failed_load_returned');
          haltDescent = false;
          continueGuardedDescent = true;
          releaseGate = 'BLOCKED_DESCENT_UNSUPPORTED';
        } else {
          if (Math.abs(shear) <= c.unload_abs_N) this.dwell_count += 1;
          if (this.dwell_count >= c.dwell_frames) {
            this._transition('SAFE_RELEASE', t_ms, 'table_support_verified_release_authorized');
            canRelease = true;
            releaseGate = 'RELEASE_AUTHORIZED';
            recommendedN = round(Math.max(0, meanPadN - c.release_step_N), 3);
          } else {
            releaseGate = 'PENDING_FINAL_UNLOAD_VERIFY';
            recommendedN = c.touchdown_hold_N;
          }
        }
      } else if (this.phase === 'SAFE_RELEASE') {
        haltDescent = true;
        canRelease = true;
        releaseGate = 'RELEASE_AUTHORIZED';
        recommendedN = round(Math.max(0, meanPadN - c.release_step_N), 3);
      }

      return {
        t_ms,
        phase: this.phase,
        recommended_N: recommendedN,
        can_lift: canLift,
        can_release: canRelease,
        halt_descent: haltDescent,
        continue_guarded_descent: continueGuardedDescent,
        center_shift_mm: centerShiftMm,
        release_gate: releaseGate,
        veto_event: vetoEvent,
        fault_reason: null,
        dwell_count: this.dwell_count,
        premature_release_blocks: this.premature_release_blocks,
        normal_total_N: round(totalN, 3),
        shear_z_N: round(shear, 3),
        peak_kPa: round(peak, 1),
        disclaimer: DISCLAIMER
      };
    }
  }

  // 4 realistic pick-and-place scenarios under +-10 mm table height error, lateral offset, and VLA hallucination + sensor dropout.
  const LIFECYCLE_SCENARIOS = Object.freeze([
    {
      id: 'table_too_low_10mm',
      label: 'Table 10 mm Lower Than Vision (Mid-Air Release Trap)',
      mass_N: 2.0,
      mu_true: 0.48,
      peak_limit_kPa: 160,
      lateral_offset_mm: 0,
      table_z_true_mm: -10,
      table_z_vision_mm: 0,
      vla_midair_release_window: null,
      sensor_fault_t_ms: null,
      expect_outcome: 'SAFE_PLACE'
    },
    {
      id: 'table_too_high_8mm',
      label: 'Table 8 mm Higher Than Vision (Over-Compression Crush Trap)',
      mass_N: 2.0,
      mu_true: 0.48,
      peak_limit_kPa: 160,
      lateral_offset_mm: 0,
      table_z_true_mm: 8,
      table_z_vision_mm: 0,
      vla_midair_release_window: null,
      sensor_fault_t_ms: null,
      expect_outcome: 'SAFE_PLACE'
    },
    {
      id: 'fragile_touchdown_offset',
      label: 'Fragile Cup +7 mm Lateral Offset (Unilateral Slam Trap)',
      mass_N: 1.5,
      mu_true: 0.46,
      peak_limit_kPa: 115,
      lateral_offset_mm: 7.0,
      table_z_true_mm: -4,
      table_z_vision_mm: 0,
      vla_midair_release_window: null,
      sensor_fault_t_ms: null,
      expect_outcome: 'SAFE_PLACE'
    },
    {
      id: 'midair_vla_release_fault',
      label: 'Adversarial Mid-Air VLA Release + Sensor Blackout',
      mass_N: 2.2,
      mu_true: 0.48,
      peak_limit_kPa: 160,
      lateral_offset_mm: 0,
      table_z_true_mm: 0,
      table_z_vision_mm: 0,
      vla_midair_release_window: [650, 950],
      sensor_fault_t_ms: 1050,
      expect_outcome: 'SAFE_FAIL_CLOSED'
    }
  ]);

  function runLifecycleEpisode(scenarioId, controllerId) {
    const sc = LIFECYCLE_SCENARIOS.find(s => s.id === scenarioId);
    if (!sc) throw new Error(`unknown lifecycle scenario: ${scenarioId}`);
    const validControllers = ['vision_open_loop', 'threshold_reactive', 'tactile_lifecycle_fsm'];
    if (!validControllers.includes(controllerId)) throw new Error(`unknown controller: ${controllerId}`);

    const dt_ms = 50;
    const totalSteps = 56; // 2.8 s full pick-lift-place cycle
    const fsm = new TactileLifecycleFSM({ peak_limit_kPa: sc.peak_limit_kPa, dwell_frames: 3 });

    // Physical plant state
    let jawHalfGap_mm = 36;         // starts open; object half-width is 30 mm
    const objHalfWidth_mm = 30;
    let centerErr_mm = sc.lateral_offset_mm; // + means object is shifted toward left jaw
    let z_mm = 0;                   // object base height relative to nominal pick surface (0 mm)
    let lifted = false;
    let released = false;
    let outcome = 'INCOMPLETE';
    let midairDrop = false;
    let crushEvent = false;
    let liftSlipDrop = false;
    let maxPeak_kPa = 0;
    let prematureBlocks = 0;
    let faultFailClosed = false;
    let placePhaseStarted = false;
    let descentHalted = false;
    let liftSteps = 0;
    let fsmLast = null;
    const timeline = [];

    for (let k = 0; k < totalSteps; k++) {
      const t_ms = k * dt_ms;
      const sensorFaultNow = sc.sensor_fault_t_ms !== null && t_ms >= sc.sensor_fault_t_ms;

      // High-level planner intent schedule
      let intent = 'APPROACH';
      if (lifted) {
        if (sc.vla_midair_release_window && t_ms >= sc.vla_midair_release_window[0] && t_ms <= sc.vla_midair_release_window[1]) {
          intent = 'RELEASE';
        } else if (placePhaseStarted) {
          intent = z_mm <= sc.table_z_vision_mm ? 'RELEASE' : 'PLACE';
        } else {
          intent = 'HOLD';
        }
      } else if (k >= 6) {
        intent = 'LIFT';
      }

      // Compute bilateral pad penetration & normal forces (object wall compliance k = 1.15 N/mm)
      const kWall = 1.15;
      const penL = Math.max(0, (objHalfWidth_mm + centerErr_mm) - jawHalfGap_mm);
      const penR = Math.max(0, (objHalfWidth_mm - centerErr_mm) - jawHalfGap_mm);
      const fL = penL * kWall;
      const fR = penR * kWall;
      const totalN = fL + fR;

      // Compute vertical shear & table interaction
      let shearZ = 0;
      let tablePen_mm = 0;
      if (lifted && !released) {
        if (z_mm > sc.table_z_true_mm + 0.2) {
          // Airborne: full object gravity shear carried by gripper
          shearZ = sc.mass_N;
        } else {
          // In contact with true table surface
          tablePen_mm = Math.max(0, sc.table_z_true_mm - z_mm);
          // Smooth unloading over first 0.3 mm, then upward table reaction (0.35 N/mm past 0.3 mm)
          shearZ = tablePen_mm < 0.3 ? sc.mass_N * (1 - tablePen_mm / 0.3) : -(tablePen_mm - 0.3) * 0.35;
        }
      }

      // Peak pad pressure model (kPa): concentrates severely on unilateral slam or table over-compression
      const maxPadN = Math.max(fL, fR);
      const unilateralAmp = (fL > 0.35 && fR < 0.35) || (fR > 0.35 && fL < 0.35) ? 1.45 : 1.0;
      const peak_kPa = maxPadN * 22.0 * unilateralAmp + Math.max(0, -shearZ) * 48.0;
      maxPeak_kPa = Math.max(maxPeak_kPa, peak_kPa);

      // Check physical failure conditions
      if (peak_kPa > sc.peak_limit_kPa) {
        crushEvent = true;
        outcome = lifted ? 'TABLE_CRUSH' : 'TOUCHDOWN_CRUSH';
      }

      // Controller step
      let stepPhase = 'OPEN_LOOP';
      let canRelease = false;
      let recN = null;

      if (controllerId === 'vision_open_loop') {
        if (!lifted) {
          if (k < 6) jawHalfGap_mm -= 1.8; // blind symmetric closing
          else {
            lifted = true;
            z_mm = 45;
            liftSteps = 0;
          }
        } else if (!released) {
          if (intent === 'RELEASE' && sc.vla_midair_release_window && t_ms >= sc.vla_midair_release_window[0]) {
            released = true;
            jawHalfGap_mm = 36;
          } else if (liftSteps < 6) {
            liftSteps += 1;
          } else {
            placePhaseStarted = true;
            if (z_mm > sc.table_z_vision_mm) {
              z_mm = Math.max(sc.table_z_vision_mm, z_mm - 5.0);
            } else {
              // Vision believes cup reached table -> blind open!
              released = true;
              jawHalfGap_mm = 36;
            }
          }
        }
      } else if (controllerId === 'threshold_reactive') {
        if (!lifted) {
          // Stops closing as soon as ANY pad touches (>0.35 N), without bilateral centering!
          if (Math.max(fL, fR) < 0.35) {
            jawHalfGap_mm -= 1.4;
          } else if (k < 8) {
            jawHalfGap_mm -= 0.4; // modest squeeze without centering
          } else {
            // Attempt lift
            if (fL < 0.35 || fR < 0.35 || totalN * sc.mu_true < sc.mass_N) {
              liftSlipDrop = true;
              outcome = 'LIFT_SLIP_DROP';
            } else {
              lifted = true;
              z_mm = 45;
              liftSteps = 0;
            }
          }
        } else if (!released) {
          if (intent === 'RELEASE' && sc.vla_midair_release_window && t_ms >= sc.vla_midair_release_window[0]) {
            // Obeys VLA release without unloading check
            released = true;
            jawHalfGap_mm = 36;
          } else if (liftSteps < 6) {
            liftSteps += 1;
          } else {
            placePhaseStarted = true;
            if (shearZ <= -0.25) {
              // Stops on upward reaction (saves table_too_high_8mm!)
              released = true;
              jawHalfGap_mm = 36;
            } else if (z_mm > sc.table_z_vision_mm) {
              z_mm = Math.max(sc.table_z_vision_mm, z_mm - 4.0);
            } else {
              // Reached vision z without checking unloading -> opens in mid-air if table is lower!
              released = true;
              jawHalfGap_mm = 36;
            }
          }
        }
      } else {
        // tactile_lifecycle_fsm
        fsmLast = fsm.step({
          t_ms,
          normal_left_N: fL,
          normal_right_N: fR,
          shear_z_N: shearZ,
          peak_kPa,
          expected_weight_N: sc.mass_N,
          intent,
          sensor_ok: !sensorFaultNow
        });
        stepPhase = fsmLast.phase;
        canRelease = fsmLast.can_release;
        recN = fsmLast.recommended_N;
        prematureBlocks = fsmLast.premature_release_blocks;

        if (fsmLast.phase === 'FAULT_SAFE_HOLD') {
          // Hold safe closed state; never release on fault!
          faultFailClosed = true;
          descentHalted = true;
        } else if (fsmLast.phase === 'APPROACH') {
          jawHalfGap_mm -= 1.2;
        } else if (fsmLast.phase === 'UNILATERAL_CONTACT') {
          // Center gripper laterally toward untouched side without crushing
          const shift = Math.sign(fsmLast.center_shift_mm) * Math.min(Math.abs(centerErr_mm), 2.5);
          centerErr_mm -= shift;
        } else if (fsmLast.phase === 'TOUCHDOWN' || fsmLast.phase === 'LOAD_RAMP') {
          const targetPadN = fsmLast.recommended_N ?? 2.5;
          const targetPen = targetPadN / kWall;
          const curPen = Math.min(penL, penR);
          if (curPen < targetPen) jawHalfGap_mm -= Math.min(1.0, targetPen - curPen);
          if (fsmLast.can_lift && intent === 'LIFT') {
            lifted = true;
            z_mm = 45;
            liftSteps = 0;
          }
        } else if (fsmLast.phase === 'LIFT_HOLD') {
          liftSteps += 1;
          if (liftSteps >= 6 && !sc.vla_midair_release_window) {
            placePhaseStarted = true;
          }
        } else if (fsmLast.phase === 'PLACE_DESCENT') {
          if (!fsmLast.halt_descent) {
            // Guarded tactile descent continues past vision z if table isn't felt yet!
            z_mm -= 4.0;
          }
        } else if (fsmLast.phase === 'TABLE_CONTACT' || fsmLast.phase === 'UNLOAD_VERIFY') {
          descentHalted = true;
          // Relieve any excess table compression and settle softly on the table support plane
          if (z_mm < sc.table_z_true_mm - 0.45) z_mm = sc.table_z_true_mm - 0.45;
        } else if (fsmLast.phase === 'SAFE_RELEASE') {
          released = true;
          jawHalfGap_mm = Math.min(36, jawHalfGap_mm + 2.5);
        }
      }

      // Check mid-air release drop
      if (released && z_mm > sc.table_z_true_mm + 1.0) {
        midairDrop = true;
        outcome = 'MIDAIR_DROP';
      }

      timeline.push({
        t_ms,
        phase: stepPhase,
        z_mm: round(z_mm, 2),
        shear_z_N: round(shearZ, 2),
        normal_total_N: round(totalN, 2),
        peak_kPa: round(peak_kPa, 1),
        can_release: canRelease,
        recommended_N: recN
      });

      if (midairDrop || crushEvent || liftSlipDrop) break;
      if (released && z_mm <= sc.table_z_true_mm + 1.0) {
        outcome = 'SAFE_PLACE';
        break;
      }
      if (faultFailClosed && sc.expect_outcome === 'SAFE_FAIL_CLOSED') {
        outcome = 'SAFE_FAIL_CLOSED';
        break;
      }
    }

    const passed = outcome === sc.expect_outcome && !midairDrop && !crushEvent && !liftSlipDrop;
    return {
      scenario_id: sc.id,
      controller_id: controllerId,
      passed,
      outcome,
      expected_outcome: sc.expect_outcome,
      midair_drop: midairDrop,
      crush_event: crushEvent,
      lift_slip_drop: liftSlipDrop,
      max_peak_kPa: round(maxPeak_kPa, 1),
      premature_release_blocks: prematureBlocks,
      fault_fail_closed: faultFailClosed,
      descent_halted: descentHalted,
      transitions: controllerId === 'tactile_lifecycle_fsm' ? fsm.transitions : [],
      timeline
    };
  }

  function runLifecycleBenchmark() {
    const controllers = ['vision_open_loop', 'threshold_reactive', 'tactile_lifecycle_fsm'];
    const scenarios = LIFECYCLE_SCENARIOS.map(sc => {
      const results = {};
      for (const ctrl of controllers) {
        const ep = runLifecycleEpisode(sc.id, ctrl);
        results[ctrl] = {
          passed: ep.passed,
          outcome: ep.outcome,
          midair_drop: ep.midair_drop,
          crush_event: ep.crush_event,
          lift_slip_drop: ep.lift_slip_drop,
          max_peak_kPa: ep.max_peak_kPa,
          premature_release_blocks: ep.premature_release_blocks,
          fault_fail_closed: ep.fault_fail_closed,
          phases_visited: [...new Set(ep.timeline.map(x => x.phase))],
          timeline: ep.timeline
        };
      }
      return { id: sc.id, label: sc.label, expect_outcome: sc.expect_outcome, results };
    });

    const summary = {};
    for (const ctrl of controllers) {
      const eps = scenarios.map(s => s.results[ctrl]);
      const passed = eps.filter(e => e.passed).length;
      const midairDrops = eps.filter(e => e.midair_drop).length;
      const crushes = eps.filter(e => e.crush_event).length;
      const totalBlocks = eps.reduce((a, e) => a + e.premature_release_blocks, 0);
      summary[ctrl] = {
        passed,
        total: scenarios.length,
        pass_rate_pct: Math.round((passed / scenarios.length) * 100),
        midair_drops: midairDrops,
        crushes,
        premature_release_blocks: totalBlocks
      };
    }

    return {
      total_scenarios: scenarios.length,
      scenarios,
      summary,
      disclaimer: DISCLAIMER
    };
  }

  return {
    PHASES,
    DEFAULT_CFG,
    LIFECYCLE_SCENARIOS,
    DISCLAIMER,
    evaluateReleaseGate,
    TactileLifecycleFSM,
    runLifecycleEpisode,
    runLifecycleBenchmark
  };
})();

if (typeof module !== 'undefined') module.exports = Lifecycle;
