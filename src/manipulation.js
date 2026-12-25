// In-hand tactile manipulation planner:
//   1. Controlled gravity pivoting corridor [N_min_slide, N_max_pivot] + simulator
//   2. Dexterous multi-finger gaiting (regrasp) lift-feasibility analyzer
// Zero-dependency pure JS. Read-only planning & simulation — never commands actuators.
'use strict';
const Manipulation = ((wrench, hand) => {
  const G = 9.81;
  const DISCLAIMER = 'read_only_in_hand_manipulation_planner_not_hardware_certified';
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  /**
   * Compute the safe normal-force corridor [N_min_slide, N_max_pivot] for controlled
   * gravity-assisted in-hand pivoting without linear sliding drop.
   */
  function planPivot(opts = {}) {
    const mass_kg = Number(opts.mass_kg ?? 0.25);
    const com_arm_mm = Number(opts.com_arm_mm ?? 42);
    const torsion_radius_mm = Number(opts.torsion_radius_mm ?? 9);
    const mu_s = Number(opts.mu_s ?? 0.50);
    const mu_k = Number(opts.mu_k ?? mu_s * 0.80);
    const theta_deg = Number(opts.theta_deg ?? 60);
    const target_deg = Number(opts.target_deg ?? 15);
    const limit_N = Number(opts.limit_N ?? 8.0);
    const safety = Number(opts.slide_safety ?? 1.25);
    const tol_deg = Number(opts.tol_deg ?? 2.0);

    if (!(mass_kg > 0 && com_arm_mm >= 0 && torsion_radius_mm > 0 && mu_s > 0 && mu_k > 0 && limit_N > 0)) {
      throw new Error('INVALID_PIVOT_PARAMS');
    }

    const weight_N = mass_kg * G;
    const sinTheta = Math.sin(clamp(theta_deg, 0, 179) * Math.PI / 180);
    const gravity_torque_Nmm = weight_N * com_arm_mm * sinTheta;
    const N_min_slide = safety * weight_N / (2 * mu_s);
    const N_max_pivot = gravity_torque_Nmm / (2 * mu_s * torsion_radius_mm);
    const N_brake = Math.min(limit_N, Math.max(N_min_slide * 1.25, N_max_pivot * 1.35));

    if (Math.abs(theta_deg - target_deg) <= tol_deg) {
      return {
        status: 'TARGET_REACHED',
        theta_deg: Number(theta_deg.toFixed(2)),
        target_deg: Number(target_deg.toFixed(2)),
        gravity_torque_Nmm: Number(gravity_torque_Nmm.toFixed(2)),
        N_min_slide: Number(N_min_slide.toFixed(3)),
        N_max_pivot: Number(N_max_pivot.toFixed(3)),
        recommended_corridor_N: null,
        recommended_N: Number(N_brake.toFixed(3)),
        brake_N: Number(N_brake.toFixed(3)),
        disclaimer: DISCLAIMER
      };
    }

    if (target_deg > theta_deg) {
      return {
        status: 'GRAVITY_OPPOSES_TARGET',
        theta_deg: Number(theta_deg.toFixed(2)),
        target_deg: Number(target_deg.toFixed(2)),
        gravity_torque_Nmm: Number(gravity_torque_Nmm.toFixed(2)),
        N_min_slide: Number(N_min_slide.toFixed(3)),
        N_max_pivot: Number(N_max_pivot.toFixed(3)),
        recommended_corridor_N: null,
        recommended_N: null,
        brake_N: Number(N_brake.toFixed(3)),
        disclaimer: DISCLAIMER
      };
    }

    const upper = Math.min(limit_N, N_max_pivot * 0.92);
    if (N_min_slide >= upper || N_min_slide > limit_N) {
      return {
        status: 'INFEASIBLE_CORRIDOR',
        theta_deg: Number(theta_deg.toFixed(2)),
        target_deg: Number(target_deg.toFixed(2)),
        gravity_torque_Nmm: Number(gravity_torque_Nmm.toFixed(2)),
        N_min_slide: Number(N_min_slide.toFixed(3)),
        N_max_pivot: Number(N_max_pivot.toFixed(3)),
        recommended_corridor_N: null,
        recommended_N: null,
        brake_N: Number(N_brake.toFixed(3)),
        disclaimer: DISCLAIMER
      };
    }

    // Pick a conservative point closer to upper edge for gentle controlled rotation.
    const recN = N_min_slide + 0.65 * (upper - N_min_slide);
    return {
      status: 'PIVOT_FEASIBLE',
      theta_deg: Number(theta_deg.toFixed(2)),
      target_deg: Number(target_deg.toFixed(2)),
      gravity_torque_Nmm: Number(gravity_torque_Nmm.toFixed(2)),
      N_min_slide: Number(N_min_slide.toFixed(3)),
      N_max_pivot: Number(N_max_pivot.toFixed(3)),
      recommended_corridor_N: [Number(N_min_slide.toFixed(3)), Number(upper.toFixed(3))],
      recommended_N: Number(recN.toFixed(3)),
      brake_N: Number(N_brake.toFixed(3)),
      disclaimer: DISCLAIMER
    };
  }

  /**
   * Closed-loop research simulator for controlled in-hand pivoting.
   */
  class PivotSimulator {
    constructor(opts = {}) {
      this.cfg = {
        mass_kg: opts.mass_kg ?? 0.25,
        com_arm_mm: opts.com_arm_mm ?? 42,
        torsion_radius_mm: opts.torsion_radius_mm ?? 14,
        inertia_kg_m2: opts.inertia_kg_m2 ?? 0.00055,
        mu_s: opts.mu_s ?? 0.50,
        mu_k: opts.mu_k ?? 0.40,
        theta_init_deg: opts.theta_init_deg ?? 68,
        target_deg: opts.target_deg ?? 20,
        limit_N: opts.limit_N ?? 8.0,
        dt_ms: opts.dt_ms ?? 25,
        mode: opts.mode ?? 'corridor_auto' // 'corridor_auto' | 'locked_high' | 'loose_slide'
      };
      this.reset();
    }

    reset(override = null) {
      if (override) this.cfg = { ...this.cfg, ...override };
      const c = this.cfg;
      this.t_ms = 0;
      this.theta_deg = c.theta_init_deg;
      this.omega_deg_s = 0;
      this.slide_mm = 0;
      this.normal_N = c.mode === 'locked_high' ? c.limit_N * 0.92 : c.mode === 'loose_slide' ? 2.0 : 5.2;
      this.state = 'HOLDING';
    }

    step() {
      const c = this.cfg;
      const dt = c.dt_ms / 1000;
      const plan = planPivot({
        mass_kg: c.mass_kg,
        com_arm_mm: c.com_arm_mm,
        torsion_radius_mm: c.torsion_radius_mm,
        mu_s: c.mu_s,
        mu_k: c.mu_k,
        theta_deg: this.theta_deg,
        target_deg: c.target_deg,
        limit_N: c.limit_N
      });

      let targetN;
      if (c.mode === 'locked_high') targetN = c.limit_N * 0.9;
      else if (c.mode === 'loose_slide') targetN = Math.max(0.8, plan.N_min_slide * 0.65);
      else {
        if (plan.status === 'PIVOT_FEASIBLE') targetN = plan.recommended_N;
        else targetN = plan.brake_N;
      }
      // First-order actuator tracking
      this.normal_N += (targetN - this.normal_N) * clamp(dt / 0.04, 0, 1);

      const weight_N = c.mass_kg * G;
      const maxSlideStatic = 2 * c.mu_s * this.normal_N;
      const tauG_Nm = (weight_N * (c.com_arm_mm / 1000)) * Math.sin(clamp(this.theta_deg, 0, 179) * Math.PI / 180);
      const tauStatic_Nm = 2 * c.mu_s * this.normal_N * (c.torsion_radius_mm / 1000);
      const tauKinetic_Nm = 2 * c.mu_k * this.normal_N * (c.torsion_radius_mm / 1000);

      if (weight_N > maxSlideStatic) {
        const aSlide = (weight_N - 2 * c.mu_k * this.normal_N) / c.mass_kg;
        this.slide_mm = Math.min(30, this.slide_mm + Math.max(0, aSlide * dt * dt * 500 + 25 * dt));
        this.state = 'LINEAR_SLIP_DROP';
      } else if (plan.status === 'TARGET_REACHED' && c.mode === 'corridor_auto') {
        this.omega_deg_s = 0;
        this.state = 'ARRESTED_AT_TARGET';
      } else if (tauG_Nm > tauStatic_Nm || Math.abs(this.omega_deg_s) > 0.5) {
        // Controlled rotational pivot toward vertical (decreasing theta_deg)
        const netTau = tauG_Nm - tauKinetic_Nm - 0.0006 * (this.omega_deg_s * Math.PI / 180);
        const alpha_rad = netTau / c.inertia_kg_m2;
        const nextOmega = Math.max(0, this.omega_deg_s + (alpha_rad * 180 / Math.PI) * dt);
        this.omega_deg_s = Math.min(95, nextOmega);
        this.theta_deg = Math.max(c.target_deg, this.theta_deg - this.omega_deg_s * dt);
        if (this.theta_deg <= c.target_deg + 0.5 && c.mode === 'corridor_auto') {
          this.theta_deg = c.target_deg;
          this.omega_deg_s = 0;
          this.state = 'ARRESTED_AT_TARGET';
        } else {
          this.state = 'PIVOTING';
        }
      } else {
        this.omega_deg_s = 0;
        this.state = 'LOCKED_STATIC';
      }

      this.t_ms += c.dt_ms;
      return {
        t_ms: this.t_ms,
        state: this.state,
        theta_deg: Number(this.theta_deg.toFixed(2)),
        target_deg: c.target_deg,
        omega_deg_s: Number(this.omega_deg_s.toFixed(1)),
        normal_N: Number(this.normal_N.toFixed(3)),
        slide_mm: Number(this.slide_mm.toFixed(2)),
        plan,
        disclaimer: DISCLAIMER
      };
    }
  }

  /**
   * Evaluate which single finger of a dexterous hand can be safely lifted for
   * finger-gaiting / in-hand regrasp while the remaining fingers preserve 3D stability.
   */
  function planFingerGait(profileId, frame, result, opts = {}) {
    const profile = hand.getProfile(profileId);
    const mu = opts.mu ?? 0.50;
    const minMargin = opts.min_margin_N ?? 0.12;
    const baseReport = hand.analyzeHand(profileId, frame, result, opts);
    const activeZones = baseReport.zones.filter(z => z.normal_N > 0.05);
    const padById = new Map(frame.pads.map((p, i) => [p.id, { pad: p, feat: result.pads[i] }]));
    const zoneById = new Map(profile.zones.map(z => [z.id, z]));
    const load_N = opts.load_N ?? result.load_N ?? 2.5;

    const candidates = activeZones.map(z => {
      const remaining = activeZones.filter(other => other.id !== z.id);
      const sideA = remaining.filter(o => o.side === 'a');
      const sideB = remaining.filter(o => o.side === 'b');
      if (!sideA.length || !sideB.length) {
        return {
          finger_id: z.id,
          liftable: false,
          blocked_reason: 'LOSES_OPPOSITION',
          remaining_fingers: remaining.length,
          remaining_covered_axes: 0,
          remaining_min_margin_N: null
        };
      }

      // Redistribute lifted finger's normal & vertical shear onto remaining fingers on same side
      // (a real regrasp shifts load to sibling fingers on the same opposing side before lift-off).
      const liftedFeat = padById.get(z.id)?.feat;
      const extraShearY = liftedFeat?.shear_N ? liftedFeat.shear_N[1] : 0;
      const extraNormal = z.normal_N;
      const sameSide = remaining.filter(o => o.side === z.side);
      const sameNormalSum = sameSide.reduce((s, o) => s + o.normal_N, 0) || 1;
      let overLimit = false;

      const contacts = remaining.map(o => {
        const spec = zoneById.get(o.id);
        const feat = padById.get(o.id)?.feat;
        const weight = o.side === z.side ? (o.normal_N / sameNormalSum) : 0;
        const newNormal = o.normal_N + extraNormal * weight;
        if (spec.limit_N && newNormal > spec.limit_N) overLimit = true;
        const baseShear = feat?.shear_N ?? [0, 0];
        const shear = [baseShear[0], baseShear[1] + extraShearY * weight];
        const normal = spec.normal;
        return {
          id: o.id,
          pos_mm: spec.pos_mm,
          normal,
          normal_N: newNormal,
          shear_N: feat?.shear_N ? shear : null,
          twist_Nmm: feat?.twist_Nmm ?? 0,
          mu,
          torsion_radius_mm: spec.torsion_radius_mm ?? 8
        };
      });

      const w = wrench.analyzeWrench(contacts, {
        com_mm: opts.com_mm ?? [0, 0, 0],
        external_force_N: [0, 0, frame.phase === 'supported' ? 0 : -load_N],
        external_torque_Nmm: [0, 0, 0],
        supported: frame.phase === 'supported'
      });

      const okStatus = !overLimit && !['SLIP_RISK', 'TIPPING_RISK', 'FORCE_IMBALANCE'].includes(w.status);
      const okAxes = w.covered_axes >= 10;
      const okMargin = w.min_inscribed_margin_N !== null && w.min_inscribed_margin_N >= minMargin;
      const liftable = okStatus && okAxes && okMargin;
      const blocked_reason = liftable ? null
        : overLimit ? 'SIBLING_FORCE_LIMIT'
          : !okStatus ? w.status
            : !okMargin ? 'LOW_FRICTION_MARGIN'
              : 'INSUFFICIENT_AXES';

      return {
        finger_id: z.id,
        liftable,
        blocked_reason,
        remaining_fingers: remaining.length,
        remaining_status: w.status,
        remaining_covered_axes: w.covered_axes,
        remaining_min_margin_N: w.min_inscribed_margin_N
      };
    });

    const liftableSorted = candidates
      .filter(c => c.liftable)
      .sort((a, b) => (b.remaining_min_margin_N ?? -99) - (a.remaining_min_margin_N ?? -99));

    return {
      profile_id: profile.id,
      active_fingers: activeZones.length,
      best_lift_candidate: liftableSorted[0]?.finger_id ?? null,
      candidates,
      disclaimer: DISCLAIMER
    };
  }

  return { planPivot, PivotSimulator, planFingerGait, DISCLAIMER };
})(typeof module !== 'undefined' ? require('./wrench') : Wrench,
   typeof module !== 'undefined' ? require('./hand') : Hand);
if (typeof module !== 'undefined') module.exports = Manipulation;
