// Closed-loop soft-elastomer & Coulomb stick-slip dynamics sandbox.
// Lumped 1D vertical + eccentric tipping physics with Cattaneo-Mindlin partial-slip
// tactile field synthesis. Deterministic, zero-dependency, research simulation only.
'use strict';
const Physics = ((grip, inc, wrench) => {
  const G = 9.81;
  const DISCLAIMER = 'lumped_1d_cattaneo_mindlin_sandbox_not_hardware_certified';

  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  function makeDefaults(opts = {}) {
    return {
      mass_kg: opts.mass_kg ?? 0.30,
      pour_rate_kg_s: opts.pour_rate_kg_s ?? 0.06,
      pour_duration_s: opts.pour_duration_s ?? 3.0,
      slosh_accel_m_s2: opts.slosh_accel_m_s2 ?? 1.2,
      slosh_freq_hz: opts.slosh_freq_hz ?? 1.4,
      mu_s_init: opts.mu_s_init ?? 0.55,
      mu_s_after: opts.mu_s_after ?? 0.32,
      mu_drop_at_ms: opts.mu_drop_at_ms ?? 900,
      mu_drop_span_ms: opts.mu_drop_span_ms ?? 600,
      mu_k_ratio: opts.mu_k_ratio ?? 0.78,
      advisor_mu: opts.advisor_mu ?? 0.48,
      initial_N: opts.initial_N ?? 3.8,
      limit_N: opts.limit_N ?? 8.0,
      limit_Pa: opts.limit_Pa ?? 120000,
      factor: opts.factor ?? 1.4,
      rate_N_s: opts.rate_N_s ?? 4.5,
      tau_motor_s: opts.tau_motor_s ?? 0.045,
      k_pad_N_mm: opts.k_pad_N_mm ?? 2.8,
      com_offset_mm: opts.com_offset_mm ?? 0,
      drop_threshold_mm: opts.drop_threshold_mm ?? 25,
      dt_ms: opts.dt_ms ?? 25,
      substeps: opts.substeps ?? 5,
      mode: opts.mode ?? 'advisor_plus_incipient' // 'open_loop' | 'advisor_only' | 'advisor_plus_incipient'
    };
  }

  function muStaticAt(cfg, t_ms) {
    if (cfg.mu_drop_at_ms == null || cfg.mu_s_after === cfg.mu_s_init) return cfg.mu_s_init;
    if (t_ms <= cfg.mu_drop_at_ms) return cfg.mu_s_init;
    const span = Math.max(1, cfg.mu_drop_span_ms);
    const u = clamp((t_ms - cfg.mu_drop_at_ms) / span, 0, 1);
    return cfg.mu_s_init + (cfg.mu_s_after - cfg.mu_s_init) * u;
  }

  function massAt(cfg, t_ms) {
    const t_s = Math.min(cfg.pour_duration_s, Math.max(0, t_ms / 1000));
    return cfg.mass_kg + cfg.pour_rate_kg_s * t_s;
  }

  function sloshAccelAt(cfg, t_ms) {
    if (!cfg.slosh_accel_m_s2) return 0;
    const t_s = t_ms / 1000;
    const env = clamp(t_s / 0.4, 0, 1);
    return env * cfg.slosh_accel_m_s2 * Math.sin(2 * Math.PI * cfg.slosh_freq_hz * t_s);
  }

  function synthesizePads(state, cfg) {
    const d = 1.25;
    const rows = 24, cols = 16;
    const N = Math.max(0.25, state.normal_N);
    // Hertzian patch width grows gently with N^(1/3) so peak pressure stays physical.
    const hertz = Math.pow(N / 4.0, 1 / 3);
    const sigX = 2.05 * clamp(hertz, 0.72, 1.32);
    const sigY = 3.25 * clamp(hertz, 0.72, 1.32);

    // Core stays stuck during STICK/INCIPIENT_PEEL, shifts downward on GROSS_SLIP.
    const coreSlipCells = clamp(state.z_mm / d, 0, 6.5);
    // Cattaneo-Mindlin partial slip: outer annulus shears upward relative to core as eta rises.
    const peelCells = state.peel_shift_mm / d;
    const peelAmp = 0.48 * clamp(state.peel_fraction, 0, 1);

    const pads = ['L', 'R'].map((id, i) => {
      const opp = i === 1;
      const cx = 7.5 + (opp ? 0.6 : -0.6);
      const cy = 11.5 + coreSlipCells * 0.45;
      let sum = 0;
      const grid = Array.from({ length: rows }, (_, r) => Array.from({ length: cols }, (_, c) => {
        const dx = c - cx + (r - cy) * (opp ? -0.10 : 0.10);
        const dyCore = r - cy;
        let v = Math.exp(-0.5 * ((dx / sigX) ** 2 + (dyCore / sigY) ** 2));
        if (peelAmp > 1e-4) {
          const dyHalo = r - (cy - peelCells);
          v += peelAmp * Math.exp(-0.5 * ((dx / (sigX * 1.48)) ** 2 + (dyHalo / (sigY * 1.38)) ** 2));
        }
        sum += v;
        return v;
      }));
      const scale = N * 1e6 / (sum * d * d);
      const p_Pa = grid.map(row => row.map(v => v * scale));
      const shear_N = [0, state.friction_per_pad_N];
      return { id, pitch_mm: d, status: 'ok', p_Pa, shear_N };
    });

    return {
      t_ms: state.t_ms,
      phase: 'free',
      slip: false, // Intentionally false so perception must detect slip from tactile signals
      load_N: state.effective_load_N,
      pads
    };
  }

  class Sandbox {
    constructor(opts = {}) {
      this.cfg = makeDefaults(opts);
      this.reset();
    }

    reset(override = null) {
      if (override) this.cfg = makeDefaults({ ...this.cfg, ...override });
      const c = this.cfg;
      this.t_ms = 0;
      this.normal_N = c.initial_N;
      this.cmd_N = c.initial_N;
      this.incipient_floor_N = c.initial_N;
      this.z_mm = 0;
      this.vz_mm_s = 0;
      this.peel_fraction = 0;
      this.peel_shift_mm = 0;
      this.contact_state = 'STICK';
      this.dropped = false;
      this.first_incipient_alarm_ms = null;
      this.first_gross_slip_ms = null;
      this.first_drop_ms = null;
      this.max_slip_mm = 0;
      this.max_peak_Pa = 0;
      this.min_margin_N = Infinity;
      this.steps = 0;

      const m0 = massAt(c, 0);
      this.mass_kg = m0;
      this.mu_s = muStaticAt(c, 0);
      this.mu_k = this.mu_s * c.mu_k_ratio;
      this.slosh_accel_m_s2 = 0;
      this.effective_load_N = m0 * G;
      this.friction_per_pad_N = this.effective_load_N / 2;
      this.shear_ratio = this.effective_load_N / (2 * this.mu_s * this.normal_N);

      this.advisorCfg = {
        model: 'pinch',
        load_N: this.effective_load_N,
        mu: c.advisor_mu,
        factor: c.factor,
        limit_N: c.limit_N,
        limit_Pa: c.limit_Pa,
        rate_N_s: c.rate_N_s
      };
      this.advisor = new grip.Advisor(this.advisorCfg);
      this.detector = new inc.IncipientDetector({ peel_speed_mm_s: 2.2, dwell_frames: 2 });
      this.lastFrame = null;
      this.lastResult = null;
      this.lastIncipient = null;
      this.lastWrench = null;
    }

    setMode(mode) {
      if (!['open_loop', 'advisor_only', 'advisor_plus_incipient'].includes(mode)) {
        throw new Error('INVALID_MODE');
      }
      this.cfg.mode = mode;
    }

    step() {
      const c = this.cfg;
      const dt_s = c.dt_ms / 1000;
      const sub_dt = dt_s / c.substeps;

      if (this.steps > 0) {
        for (let s = 0; s < c.substeps; s++) {
          const t_sub_ms = this.t_ms + (s + 1) * (c.dt_ms / c.substeps);
          const m = massAt(c, t_sub_ms);
          const a_slosh = sloshAccelAt(c, t_sub_ms);
          const W_eff = Math.max(0.1, m * (G + a_slosh));
          const mu_s = muStaticAt(c, t_sub_ms);
          const mu_k = mu_s * c.mu_k_ratio;

          // First-order motor lag + slew rate limit.
          const err = this.cmd_N - this.normal_N;
          const desiredRate = err / Math.max(1e-3, c.tau_motor_s);
          const rate = clamp(desiredRate, -c.rate_N_s * 1.4, c.rate_N_s * 1.4);
          this.normal_N = clamp(this.normal_N + rate * sub_dt, 0.25, c.limit_N);

          const maxStatic = 2 * mu_s * this.normal_N;
          const maxKinetic = 2 * mu_k * this.normal_N;
          const eta = W_eff / Math.max(1e-6, maxStatic);

          if (!this.dropped) {
            if (this.vz_mm_s > 0.05 || W_eff > maxStatic) {
              // Gross sliding regime with kinetic friction drop (mu_k < mu_s).
              const netForce = W_eff - maxKinetic;
              const az_mm_s2 = (netForce / m) * 1000;
              this.vz_mm_s = Math.max(0, this.vz_mm_s + az_mm_s2 * sub_dt);
              this.z_mm += this.vz_mm_s * sub_dt;
              this.friction_per_pad_N = Math.min(W_eff, maxKinetic) / 2;
              this.contact_state = 'GROSS_SLIP';
              if (this.first_gross_slip_ms === null && this.z_mm >= 0.15) {
                this.first_gross_slip_ms = Math.round(t_sub_ms);
              }
              if (this.z_mm >= c.drop_threshold_mm) {
                this.z_mm = c.drop_threshold_mm;
                this.dropped = true;
                this.contact_state = 'DROPPED';
                if (this.first_drop_ms === null) this.first_drop_ms = Math.round(t_sub_ms);
              }
            } else {
              // Sticking or Cattaneo-Mindlin partial-slip regime.
              this.vz_mm_s = 0;
              this.friction_per_pad_N = W_eff / 2;
              this.contact_state = eta >= 0.68 ? 'INCIPIENT_PEEL' : 'STICK';
            }

            // Cattaneo-Mindlin partial-slip elastomer shear creep of outer annulus.
            const targetPeel = eta > 0.62 ? Math.pow(clamp((eta - 0.62) / 0.38, 0, 1.35), 1.35) : 0;
            this.peel_fraction += (targetPeel - this.peel_fraction) * clamp(sub_dt / 0.06, 0, 1);
            const targetShift = this.peel_fraction * 3.8; // mm
            this.peel_shift_mm += (targetShift - this.peel_shift_mm) * clamp(sub_dt / 0.055, 0, 1);
          } else {
            this.friction_per_pad_N = 0;
            this.contact_state = 'DROPPED';
          }

          this.mass_kg = m;
          this.slosh_accel_m_s2 = a_slosh;
          this.effective_load_N = W_eff;
          this.mu_s = mu_s;
          this.mu_k = mu_k;
          this.shear_ratio = eta;
        }
        this.t_ms += c.dt_ms;
      }

      const frame = synthesizePads(this, c);
      const result = this.advisor.step(frame, this.t_ms);
      const incipient = this.detector.step(frame, result);
      const w = wrench.fromPlanarFrame(frame, result, this.advisorCfg, {
        com_offset_mm: [0, c.com_offset_mm, 0]
      });

      if (this.first_incipient_alarm_ms === null && incipient.stage !== 'STABLE') {
        this.first_incipient_alarm_ms = this.t_ms;
      }

      const peakPa = Math.max(...result.pads.map(p => p.peak_Pa));
      const minMargin = Math.min(...result.pads.map(p => Number.isFinite(p.reserve_N) ? p.reserve_N : Infinity));
      this.max_slip_mm = Math.max(this.max_slip_mm, this.z_mm);
      this.max_peak_Pa = Math.max(this.max_peak_Pa, peakPa);
      if (Number.isFinite(minMargin)) this.min_margin_N = Math.min(this.min_margin_N, minMargin);

      // Closed-loop command update for next tick (respecting safety veto!).
      if (!this.dropped) {
        if (c.mode === 'open_loop') {
          this.cmd_N = c.initial_N;
        } else if (c.mode === 'advisor_only') {
          if (result.next_N && Number.isFinite(result.next_N[0])) {
            this.cmd_N = result.next_N[0];
          }
        } else if (c.mode === 'advisor_plus_incipient') {
          let next = (result.next_N && Number.isFinite(result.next_N[0])) ? result.next_N[0] : this.cmd_N;
          const overpressure = peakPa >= c.limit_Pa * 0.88 || (result.state === 'BLOCK' && result.reason === 'LIMIT');
          if (!overpressure && (incipient.stage === 'PRE_SLIP_CANDIDATE' || incipient.stage === 'MIGRATING')) {
            // Proactive rate-limited squeeze ratchet triggered by Cattaneo-Mindlin peeling before gross slip.
            // Never relaxes below the ratcheted floor during free grasp (same principle as Advisor).
            const peelSpd = incipient.pads[0]?.peel_speed_mm_s || 0;
            const boost = Math.min(0.65, 0.28 + 0.06 * peelSpd);
            this.incipient_floor_N = Math.min(c.limit_N * 0.96, Math.max(this.incipient_floor_N, this.normal_N) + boost);
          }
          next = Math.max(next, this.incipient_floor_N);
          this.cmd_N = clamp(next, 0.5, c.limit_N);
        }
      }

      this.steps++;
      this.lastFrame = frame;
      this.lastResult = result;
      this.lastIncipient = incipient;
      this.lastWrench = w;

      const lead_time_ms = (this.first_incipient_alarm_ms !== null && this.first_gross_slip_ms !== null)
        ? this.first_gross_slip_ms - this.first_incipient_alarm_ms
        : null;

      return {
        t_ms: this.t_ms,
        frame,
        result,
        incipient,
        wrench: w,
        physics: {
          mode: c.mode,
          contact_state: this.contact_state,
          dropped: this.dropped,
          z_mm: Number(this.z_mm.toFixed(3)),
          vz_mm_s: Number(this.vz_mm_s.toFixed(2)),
          normal_N: Number(this.normal_N.toFixed(3)),
          cmd_N: Number(this.cmd_N.toFixed(3)),
          effective_load_N: Number(this.effective_load_N.toFixed(3)),
          mass_kg: Number(this.mass_kg.toFixed(3)),
          slosh_accel_m_s2: Number(this.slosh_accel_m_s2.toFixed(3)),
          mu_s: Number(this.mu_s.toFixed(3)),
          mu_k: Number(this.mu_k.toFixed(3)),
          shear_ratio: Number(this.shear_ratio.toFixed(3)),
          peel_fraction: Number(this.peel_fraction.toFixed(3)),
          peel_shift_mm: Number(this.peel_shift_mm.toFixed(3)),
          first_incipient_alarm_ms: this.first_incipient_alarm_ms,
          first_gross_slip_ms: this.first_gross_slip_ms,
          first_drop_ms: this.first_drop_ms,
          lead_time_ms,
          disclaimer: DISCLAIMER
        }
      };
    }
  }

  function runEpisode(opts = {}) {
    const duration_ms = opts.duration_ms ?? 3200;
    const sb = new Sandbox(opts);
    const totalSteps = Math.max(1, Math.floor(duration_ms / sb.cfg.dt_ms) + 1);
    const trace = [];
    let last = null;
    for (let i = 0; i < totalSteps; i++) {
      last = sb.step();
      trace.push(last.physics);
    }
    const lead = (sb.first_incipient_alarm_ms !== null && sb.first_gross_slip_ms !== null)
      ? sb.first_gross_slip_ms - sb.first_incipient_alarm_ms
      : null;
    return {
      mode: sb.cfg.mode,
      steps: sb.steps,
      dropped: sb.dropped,
      final_state: sb.contact_state,
      max_slip_mm: Number(sb.max_slip_mm.toFixed(3)),
      max_peak_kPa: Number((sb.max_peak_Pa / 1000).toFixed(2)),
      min_margin_N: Number.isFinite(sb.min_margin_N) ? Number(sb.min_margin_N.toFixed(3)) : null,
      first_incipient_alarm_ms: sb.first_incipient_alarm_ms,
      first_gross_slip_ms: sb.first_gross_slip_ms,
      first_drop_ms: sb.first_drop_ms,
      lead_time_ms: lead,
      disclaimer: DISCLAIMER,
      trace
    };
  }

  return { Sandbox, runEpisode, DISCLAIMER };
})(typeof module !== 'undefined' ? require('./grip') : Grip,
   typeof module !== 'undefined' ? require('./incipient') : Incipient,
   typeof module !== 'undefined' ? require('./wrench') : Wrench);
if (typeof module !== 'undefined') module.exports = Physics;
