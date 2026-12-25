// Online unknown-object physical property estimator (Bayesian friction mu, mass, CoM offset).
// Zero-dependency pure JS. Fail-closed conservative safety quantile (mu_safe <= nominal_mu).
// DISCLAIMER: Research simulation & read-only advisory estimator — not hardware-certified.
'use strict';
const Estimator = (() => {
  const DISCLAIMER = 'read_only_online_property_estimator_not_hardware_certified';
  const G = 9.81;
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  // 47 discrete friction hypotheses spanning [0.08, 1.00] in 0.02 increments.
  const MU_GRID = Array.from({ length: 47 }, (_, i) => Number((0.08 + i * 0.02).toFixed(2)));

  const OBJECT_ARCHETYPES = {
    soapy_glass: {
      id: 'soapy_glass',
      label: '肥皂湿滑玻璃 (μ*=0.24)',
      short: '湿滑玻璃',
      true_mu: 0.24,
      true_mass_kg: 0.26,
      true_com_mm: 6,
      initial_N: 3.8
    },
    eccentric_bottle: {
      id: 'eccentric_bottle',
      label: '偏心半满水瓶 (CoM=+28mm)',
      short: '偏心水瓶',
      true_mu: 0.38,
      true_mass_kg: 0.42,
      true_com_mm: 28,
      initial_N: 5.8
    },
    oily_metal: {
      id: 'oily_metal',
      label: '油膜金属件 (μ*=0.18)',
      short: '油膜金属',
      true_mu: 0.18,
      true_mass_kg: 0.31,
      true_com_mm: -5,
      initial_N: 5.2
    },
    dry_ceramic: {
      id: 'dry_ceramic',
      label: '干燥陶瓷杯 (μ*=0.62)',
      short: '干燥陶瓷',
      true_mu: 0.62,
      true_mass_kg: 0.22,
      true_com_mm: 2,
      initial_N: 3.4
    }
  };

  function listArchetypes() {
    return Object.values(OBJECT_ARCHETYPES).map(o => ({ ...o }));
  }

  function getArchetype(id) {
    return OBJECT_ARCHETYPES[id] ? { ...OBJECT_ARCHETYPES[id] } : null;
  }

  function quantile(grid, probs, q) {
    let acc = 0;
    for (let i = 0; i < grid.length; i++) {
      const next = acc + probs[i];
      if (next >= q) {
        if (i === 0 || probs[i] <= 1e-12) return grid[i];
        const frac = clamp((q - acc) / probs[i], 0, 1);
        return grid[i - 1] + frac * (grid[i] - grid[i - 1]);
      }
      acc = next;
    }
    return grid[grid.length - 1];
  }

  /**
   * Recursive 1D Bayesian friction filter + EWMA mass & CoM estimator.
   * Safety invariant: mu_safe = min(mu_p05, nominal_mu) unless allow_optimistic is explicitly true.
   */
  class OnlinePropertyEstimator {
    constructor(opts = {}) {
      this.cfg = {
        nominal_mu: clamp(Number(opts.nominal_mu ?? 0.50), 0.10, 0.95),
        prior_std: clamp(Number(opts.prior_std ?? 0.22), 0.05, 0.60),
        safety_factor: clamp(Number(opts.safety_factor ?? 1.45), 1.05, 3.0),
        contact_sides: Math.max(1, Number(opts.contact_sides ?? 2)),
        process_mix: clamp(Number(opts.process_mix ?? 0.008), 0, 0.1),
        allow_optimistic: opts.allow_optimistic === true,
        eccentric_warn_mm: Number(opts.eccentric_warn_mm ?? 15)
      };
      this.reset();
    }

    reset() {
      const m0 = this.cfg.nominal_mu;
      const s0 = this.cfg.prior_std;
      let sum = 0;
      this.probs = MU_GRID.map(mu => {
        const p = Math.exp(-0.5 * ((mu - m0) / s0) ** 2) + 0.04;
        sum += p;
        return p;
      });
      for (let i = 0; i < this.probs.length; i++) this.probs[i] /= sum;

      this.obs_count = 0;
      this.peel_events = 0;
      this.slip_events = 0;
      this.max_stick_ratio = 0;
      this.mass_hat_kg = 0;
      this.mass_var = 0.04;
      this.mass_samples = 0;
      this.com_offset_mm = 0;
      this.last_summary = this.snapshot(0, 0);
    }

    update(obs = {}) {
      const fn = Math.max(0, Number(obs.normal_N ?? 0));
      const ft = Math.abs(Number(obs.shear_N ?? 0));
      const torque = Number(obs.torque_Nmm ?? 0);
      const supported = obs.supported === true;
      const peel = obs.incipient_peel === true;
      const slipSpeed = Math.max(0, Number(obs.slip_mm_s ?? 0));
      const totalVert = obs.total_vertical_N != null
        ? Math.abs(Number(obs.total_vertical_N))
        : ft * this.cfg.contact_sides;

      // Update mass & CoM once object is unsupported in free air
      if (!supported && totalVert > 0.15) {
        const mInst = totalVert / G;
        this.mass_samples += 1;
        const alpha = this.mass_samples <= 4 ? (1 / this.mass_samples) : 0.18;
        const prev = this.mass_hat_kg;
        this.mass_hat_kg = this.mass_samples === 1 ? mInst : (prev + alpha * (mInst - prev));
        const err = mInst - this.mass_hat_kg;
        this.mass_var = this.mass_samples === 1 ? 0.01 : (0.82 * this.mass_var + 0.18 * err * err);

        const dInst = clamp(torque / Math.max(0.25, totalVert), -60, 60);
        this.com_offset_mm = this.mass_samples === 1 ? dInst : (this.com_offset_mm + 0.22 * (dInst - this.com_offset_mm));
      }

      let ratio = 0;
      if (fn > 0.25) {
        ratio = clamp(ft / fn, 0, 1.4);
        this.obs_count += 1;

        // Local tridiagonal diffusion + tiny uniform floor: keeps filter responsive
        // to sudden mid-grasp wetting without drifting back toward 0.50 during quiet stick.
        const mix = this.cfg.process_mix;
        const u = 1 / MU_GRID.length;
        const prevP = this.probs.slice();
        const nBins = prevP.length;
        for (let i = 0; i < nBins; i++) {
          const left = i > 0 ? prevP[i - 1] : prevP[i];
          const right = i < nBins - 1 ? prevP[i + 1] : prevP[i];
          const diffused = (1 - 2 * mix) * prevP[i] + mix * (left + right);
          this.probs[i] = 0.9994 * diffused + 0.0006 * u;
        }

        let norm = 0;
        if (slipSpeed >= 1.5) {
          this.slip_events += 1;
          for (let i = 0; i < MU_GRID.length; i++) {
            const like = Math.exp(-0.5 * ((MU_GRID[i] - ratio) / 0.038) ** 2) + 0.002;
            this.probs[i] *= like;
            norm += this.probs[i];
          }
        } else if (peel) {
          this.peel_events += 1;
          // Incipient Cattaneo-Mindlin edge peeling begins near ~0.82 * mu_s
          const target = clamp(ratio / 0.82, 0.08, 1.0);
          for (let i = 0; i < MU_GRID.length; i++) {
            const like = Math.exp(-0.5 * ((MU_GRID[i] - target) / 0.055) ** 2) + 0.004;
            this.probs[i] *= like;
            norm += this.probs[i];
          }
        } else if (ratio > 0.06) {
          this.max_stick_ratio = Math.max(this.max_stick_ratio, ratio);
          for (let i = 0; i < MU_GRID.length; i++) {
            // Soft lower-bound likelihood: static stick proves mu >= ratio
            const sig = 0.03 + 0.97 / (1 + Math.exp(-(MU_GRID[i] - ratio) / 0.024));
            this.probs[i] *= Math.pow(sig, 0.35);
            norm += this.probs[i];
          }
        } else {
          norm = 1;
        }

        if (norm > 0 && Number.isFinite(norm)) {
          for (let i = 0; i < this.probs.length; i++) this.probs[i] /= norm;
        }
      }

      this.last_summary = this.snapshot(ratio, ft);
      return this.last_summary;
    }

    snapshot(ratio = 0, shearN = 0) {
      let mean = 0;
      for (let i = 0; i < MU_GRID.length; i++) mean += MU_GRID[i] * this.probs[i];
      const p05 = quantile(MU_GRID, this.probs, 0.05);
      const p50 = quantile(MU_GRID, this.probs, 0.50);
      const p95 = quantile(MU_GRID, this.probs, 0.95);
      const ci90 = Math.max(0, p95 - p05);
      const mu_safe = this.cfg.allow_optimistic ? p05 : Math.min(p05, this.cfg.nominal_mu);
      const eccentric = Math.abs(this.com_offset_mm) >= this.cfg.eccentric_warn_mm;
      const lowFriction = (this.peel_events > 0 || this.slip_events > 0) && (p05 < this.cfg.nominal_mu * 0.72);

      let status = 'PROBING';
      if (this.obs_count < 3) status = 'PRIOR_ONLY';
      else if (lowFriction) status = 'LOW_FRICTION_ALERT';
      else if (eccentric) status = 'ECCENTRIC_COM_WARN';
      else if (ci90 <= 0.24) status = 'IDENTIFIED';

      const recommended_normal_N = shearN > 0.05
        ? Number(((shearN * this.cfg.safety_factor) / Math.max(0.08, mu_safe)).toFixed(2))
        : null;

      return {
        status,
        obs_count: this.obs_count,
        mobilized_ratio: Number(ratio.toFixed(3)),
        mu_mean: Number(mean.toFixed(3)),
        mu_p05: Number(p05.toFixed(3)),
        mu_p50: Number(p50.toFixed(3)),
        mu_p95: Number(p95.toFixed(3)),
        mu_safe: Number(mu_safe.toFixed(3)),
        nominal_mu: this.cfg.nominal_mu,
        ci90_width: Number(ci90.toFixed(3)),
        mass_hat_kg: Number(this.mass_hat_kg.toFixed(3)),
        mass_std_kg: Number(Math.sqrt(Math.max(0, this.mass_var)).toFixed(3)),
        com_offset_mm: Number(this.com_offset_mm.toFixed(1)),
        eccentric_com: eccentric,
        low_friction_alert: lowFriction,
        peel_events: this.peel_events,
        slip_events: this.slip_events,
        recommended_normal_N,
        posterior: this.probs.map(p => Number(p.toFixed(5))),
        mu_grid: MU_GRID,
        disclaimer: DISCLAIMER
      };
    }
  }

  /**
   * Closed-loop unknown-object lift & transport simulator comparing:
   *  - 'bayesian_adaptive': updates conservative mu_safe online via OnlinePropertyEstimator
   *  - 'static_nominal'   : trusts fixed nominal_mu = 0.50 without online adaptation
   */
  class UnknownObjectSimulator {
    constructor(opts = {}) {
      const arch = OBJECT_ARCHETYPES[opts.archetype] || OBJECT_ARCHETYPES.soapy_glass;
      this.cfg = {
        archetype: arch.id,
        mode: opts.mode ?? 'bayesian_adaptive', // 'bayesian_adaptive' | 'static_nominal'
        nominal_mu: opts.nominal_mu ?? 0.50,
        safety_factor: opts.safety_factor ?? 1.45,
        true_mu: opts.true_mu ?? arch.true_mu,
        true_mass_kg: opts.true_mass_kg ?? arch.true_mass_kg,
        true_com_mm: opts.true_com_mm ?? arch.true_com_mm,
        initial_N: opts.initial_N ?? arch.initial_N,
        max_normal_N: opts.max_normal_N ?? 18.0,
        slew_N_per_s: opts.slew_N_per_s ?? 22.0,
        drop_slip_mm: opts.drop_slip_mm ?? 12.0,
        dt_ms: opts.dt_ms ?? 25
      };
      this.reset();
    }

    reset(override = null) {
      if (override) {
        const arch = override.archetype && OBJECT_ARCHETYPES[override.archetype]
          ? OBJECT_ARCHETYPES[override.archetype]
          : null;
        this.cfg = {
          ...this.cfg,
          ...(arch ? {
            archetype: arch.id,
            true_mu: arch.true_mu,
            true_mass_kg: arch.true_mass_kg,
            true_com_mm: arch.true_com_mm,
            initial_N: arch.initial_N
          } : {}),
          ...override
        };
      }
      this.t_ms = 0;
      this.step_idx = 0;
      this.normal_N = this.cfg.initial_N;
      this.slip_mm = 0;
      this.slip_vel_mm_s = 0;
      this.dropped = false;
      this.first_adapt_ms = null;
      this.estimator = new OnlinePropertyEstimator({
        nominal_mu: this.cfg.nominal_mu,
        safety_factor: this.cfg.safety_factor,
        contact_sides: 2
      });
    }

    step() {
      this.step_idx += 1;
      const dt = this.cfg.dt_ms / 1000;
      this.t_ms += this.cfg.dt_ms;

      // Lift-off ramp (0..325ms), then gentle sinusoidal transport acceleration (325..1500ms)
      const liftFrac = clamp(this.t_ms / 325, 0.15, 1.0);
      const supported = this.t_ms < 225;
      const pulse = this.t_ms >= 350 && this.t_ms <= 1650
        ? 0.24 * Math.sin(((this.t_ms - 350) / 1300) * Math.PI * 2)
        : 0;
      const jitter = 0.015 * Math.sin(this.step_idx * 1.7);
      const accel_g = 1.0 + Math.max(-0.15, pulse) + jitter;

      const totalVert = this.dropped ? 0 : this.cfg.true_mass_kg * G * liftFrac * accel_g;
      const ft_per_side = totalVert / 2;
      const torque_Nmm = this.dropped ? 0 : totalVert * this.cfg.true_com_mm * (1 + 0.04 * Math.cos(this.step_idx * 0.9));

      const ratio = this.normal_N > 0.2 ? ft_per_side / this.normal_N : 0;
      const peel = !this.dropped && ratio >= 0.74 * this.cfg.true_mu;

      if (!this.dropped) {
        const cap_per_side = this.cfg.true_mu * this.normal_N;
        if (ft_per_side > cap_per_side) {
          const excess_N = (ft_per_side - cap_per_side) * 2;
          const acc_mm_s2 = (excess_N / Math.max(0.05, this.cfg.true_mass_kg)) * 1000;
          this.slip_vel_mm_s = Math.min(280, this.slip_vel_mm_s + acc_mm_s2 * dt);
        } else {
          this.slip_vel_mm_s = Math.max(0, this.slip_vel_mm_s * 0.45 - 6);
        }
        this.slip_mm += this.slip_vel_mm_s * dt;
        if (this.slip_mm >= this.cfg.drop_slip_mm) {
          this.dropped = true;
          this.slip_vel_mm_s = 0;
        }
      }

      const est = this.estimator.update({
        normal_N: this.normal_N,
        shear_N: ft_per_side,
        torque_Nmm,
        total_vertical_N: totalVert,
        supported,
        incipient_peel: peel,
        slip_mm_s: this.slip_vel_mm_s,
        dt_ms: this.cfg.dt_ms
      });

      if (!this.dropped) {
        const effMu = this.cfg.mode === 'bayesian_adaptive' ? est.mu_safe : this.cfg.nominal_mu;
        const targetN = clamp((ft_per_side * this.cfg.safety_factor) / Math.max(0.08, effMu), this.cfg.initial_N, this.cfg.max_normal_N);
        if (this.cfg.mode === 'bayesian_adaptive' && est.low_friction_alert && this.first_adapt_ms === null) {
          this.first_adapt_ms = this.t_ms;
        }
        const maxDelta = this.cfg.slew_N_per_s * dt;
        const delta = clamp(targetN - this.normal_N, -maxDelta * 0.25, maxDelta);
        // Never trim while in free air if incipient peel or slip is present
        if (delta > 0 || (supported && !peel && this.slip_vel_mm_s < 0.5)) {
          this.normal_N = clamp(this.normal_N + delta, 0.5, this.cfg.max_normal_N);
        }
      }

      return {
        t_ms: this.t_ms,
        mode: this.cfg.mode,
        archetype: this.cfg.archetype,
        supported,
        normal_N: Number(this.normal_N.toFixed(2)),
        shear_per_side_N: Number(ft_per_side.toFixed(2)),
        torque_Nmm: Number(torque_Nmm.toFixed(1)),
        incipient_peel: peel,
        slip_mm: Number(this.slip_mm.toFixed(2)),
        slip_vel_mm_s: Number(this.slip_vel_mm_s.toFixed(1)),
        dropped: this.dropped,
        first_adapt_ms: this.first_adapt_ms,
        ground_truth: {
          mu: this.cfg.true_mu,
          mass_kg: this.cfg.true_mass_kg,
          com_mm: this.cfg.true_com_mm
        },
        estimate: est
      };
    }

    run(steps = 80) {
      const trace = [];
      for (let i = 0; i < steps; i++) trace.push(this.step());
      const last = trace[trace.length - 1];
      return {
        mode: this.cfg.mode,
        archetype: this.cfg.archetype,
        dropped: this.dropped,
        max_slip_mm: Number(this.slip_mm.toFixed(2)),
        first_adapt_ms: this.first_adapt_ms,
        final_mu_hat: last.estimate.mu_mean,
        final_mu_safe: last.estimate.mu_safe,
        final_mass_kg: last.estimate.mass_hat_kg,
        final_com_mm: last.estimate.com_offset_mm,
        ground_truth: last.ground_truth,
        trace,
        disclaimer: DISCLAIMER
      };
    }
  }

  return {
    MU_GRID,
    OBJECT_ARCHETYPES,
    listArchetypes,
    getArchetype,
    OnlinePropertyEstimator,
    UnknownObjectSimulator,
    DISCLAIMER
  };
})();

if (typeof module !== 'undefined') module.exports = Estimator;
