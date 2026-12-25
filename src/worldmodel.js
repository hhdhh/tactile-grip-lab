// Short-Horizon Tactile Predictive World Model & Latency-Compensated MPC Lookahead.
// Zero dependencies. Estimates sliding-window load/friction trends, rolls out counterfactual
// HOLD vs slew-rate-bounded MPC trajectories over a finite lookahead horizon, predicts
// Time-to-Slip (TTS_ms) & Time-to-Crush (TTC_ms), and fails closed (recommended_N: null)
// whenever horizon slip-prevention and peak-pressure limits are mutually infeasible.
// DISCLAIMER: Read-only software simulation & predictive advisory — no actuator write path.
'use strict';

const WorldModel = (() => {
  const DISCLAIMER = 'short_horizon_tactile_world_model_software_advisory_next_N_null_never_means_release';

  const SCENARIOS = Object.freeze({
    fast_pour_75ms: {
      id: 'fast_pour_75ms',
      label: 'Fast Water Pour (75 ms Delay)',
      label_zh: '快速加水（75 ms 时延）',
      latency_ms: 75,
      steps: 100,
      dt_ms: 25,
      init_N: 4.2,
      init_T: 1.35,
      init_mu: 0.42,
      alpha_kPa_per_N: 14.0,
      peak_limit_kPa: 180,
      max_force_N: 12.0,
      max_rate_N_s: 11.0,
      expect_infeasible: false,
      profile(t_s) {
        const T = t_s < 0.4 ? 1.35 : (t_s < 1.55 ? 1.35 + 2.65 * (t_s - 0.4) : 1.35 + 2.65 * 1.15);
        return { shear_N: T, mu: 0.42, alpha: 14.0 };
      }
    },
    arm_accel_lift_75ms: {
      id: 'arm_accel_lift_75ms',
      label: 'Dynamic Arm Lift Burst (75 ms Delay)',
      label_zh: '高速提举加速度冲击（75 ms 时延）',
      latency_ms: 75,
      steps: 100,
      dt_ms: 25,
      init_N: 4.5,
      init_T: 1.50,
      init_mu: 0.42,
      alpha_kPa_per_N: 13.0,
      peak_limit_kPa: 180,
      max_force_N: 12.0,
      max_rate_N_s: 12.5,
      expect_infeasible: false,
      profile(t_s) {
        // Smooth S-curve acceleration burst lifting shear from 1.50 N to 4.10 N
        const u = Math.max(0, Math.min(1, (t_s - 0.35) / 0.85));
        const smooth = u * u * (3 - 2 * u);
        return { shear_N: 1.50 + 2.60 * smooth, mu: 0.42, alpha: 13.0 };
      }
    },
    wet_decay_pour_75ms: {
      id: 'wet_decay_pour_75ms',
      label: 'Wet Friction Decay + Pour (75 ms Delay)',
      label_zh: '湿滑摩擦衰减叠加增重（75 ms 时延）',
      latency_ms: 75,
      steps: 100,
      dt_ms: 25,
      init_N: 4.2,
      init_T: 1.40,
      init_mu: 0.50,
      alpha_kPa_per_N: 14.0,
      peak_limit_kPa: 180,
      max_force_N: 13.5,
      max_rate_N_s: 12.0,
      expect_infeasible: false,
      profile(t_s) {
        const u = Math.max(0, Math.min(1, (t_s - 0.35) / 1.15));
        return { shear_N: 1.40 + 1.55 * u, mu: 0.50 - 0.22 * u, alpha: 14.0 };
      }
    },
    sharp_rim_infeasible: {
      id: 'sharp_rim_infeasible',
      label: 'Sharp Rim Conflict (Fail-Closed Check)',
      label_zh: '杯沿尖点压力冲突（fail-closed 拒发）',
      latency_ms: 75,
      steps: 80,
      dt_ms: 25,
      init_N: 4.2,
      init_T: 1.35,
      init_mu: 0.42,
      alpha_kPa_per_N: 26.0,
      peak_limit_kPa: 180,
      max_force_N: 12.0,
      max_rate_N_s: 12.0,
      expect_infeasible: true,
      profile(t_s) {
        const u = Math.max(0, Math.min(1, (t_s - 0.30) / 1.10));
        return { shear_N: 1.35 + 2.35 * u, mu: 0.42, alpha: 26.0 };
      }
    }
  });

  function clamp(v, lo, hi) {
    return Math.max(lo, Math.min(hi, v));
  }

  function round(v, d = 3) {
    if (!Number.isFinite(v)) return null;
    const f = 10 ** d;
    return Math.round(v * f) / f;
  }

  function fitLinearTrend(samples, key) {
    const n = samples.length;
    if (n < 2) return { slope: 0, residual_std: 0 };
    const tLast = samples[n - 1].t_ms;
    let sw = 0, st = 0, sy = 0, stt = 0, sty = 0;
    for (let i = 0; i < n; i++) {
      // Recency weight emphasizes recent dynamics while keeping smooth estimation
      const w = 1 + i * 0.5;
      const tau = (samples[i].t_ms - tLast) / 1000;
      const y = samples[i][key];
      sw += w;
      st += w * tau;
      sy += w * y;
      stt += w * tau * tau;
      sty += w * tau * y;
    }
    const denom = sw * stt - st * st;
    if (Math.abs(denom) < 1e-12) return { slope: 0, residual_std: 0 };
    const slope = (sw * sty - st * sy) / denom;
    const intercept = (sy - slope * st) / sw;
    let sse = 0;
    for (let i = 0; i < n; i++) {
      const tau = (samples[i].t_ms - tLast) / 1000;
      const err = samples[i][key] - (intercept + slope * tau);
      sse += err * err;
    }
    const residual_std = n > 2 ? Math.sqrt(sse / (n - 2)) : 0;
    return { slope, residual_std };
  }

  class TactileWorldModel {
    constructor(opts = {}) {
      this.dt_ms = Number(opts.dt_ms ?? 25);
      this.horizon_steps = Math.max(3, Math.min(20, Number(opts.horizon_steps ?? 8)));
      this.window_size = Math.max(3, Math.min(20, Number(opts.window_size ?? 6)));
      this.max_gap_ms = Number(opts.max_gap_ms ?? 150);
      this.latency_ms = Math.max(0, Number(opts.latency_ms ?? 75));
      this.safety_factor = Number(opts.safety_factor ?? 1.25);
      this.max_force_N = Number(opts.max_force_N ?? 12.0);
      this.peak_limit_kPa = Number(opts.peak_limit_kPa ?? 180);
      this.max_rate_N_s = Number(opts.max_rate_N_s ?? 12.0);
      this.damping_rate_s = Number(opts.damping_rate_s ?? 1.2);
      this.reset();
    }

    reset() {
      this.history = [];
      this.alpha_ema = null;
      this.last_t_ms = null;
      this.cmd_pipeline = [];
    }

    observe(obs = {}) {
      const t_ms = Number(obs.t_ms);
      const normal_N = Number(obs.normal_N);
      const shear_N = Number(obs.shear_N);
      const mu_safe = Number(obs.mu_safe);
      const peak_kPa = Number(obs.peak_kPa ?? (normal_N * 14));
      const supported = Boolean(obs.supported ?? false);

      const valid = Number.isFinite(t_ms)
        && Number.isFinite(normal_N) && normal_N >= 0
        && Number.isFinite(shear_N) && shear_N >= 0
        && Number.isFinite(mu_safe) && mu_safe > 0.02
        && Number.isFinite(peak_kPa) && peak_kPa >= 0;

      if (!valid) {
        return this._fault('INVALID_OBSERVATION', t_ms);
      }
      if (this.last_t_ms !== null) {
        const dt = t_ms - this.last_t_ms;
        if (dt <= 0) return this._fault('NON_MONOTONIC_TIME', t_ms);
        if (dt > this.max_gap_ms) return this._fault('STALE_GAP', t_ms);
      }
      this.last_t_ms = t_ms;

      const instAlpha = normal_N > 0.25 ? peak_kPa / normal_N : (this.alpha_ema ?? 14.0);
      this.alpha_ema = this.alpha_ema === null ? instAlpha : (0.65 * this.alpha_ema + 0.35 * instAlpha);

      this.history.push({ t_ms, normal_N, shear_N, mu_safe, peak_kPa });
      if (this.history.length > this.window_size) this.history.shift();

      const tFit = fitLinearTrend(this.history, 'shear_N');
      const muFit = fitLinearTrend(this.history, 'mu_safe');
      const nFit = fitLinearTrend(this.history, 'normal_N');

      // Conservative asymmetric projection: extrapolate rising shear & falling friction only
      const shear_rate_pos = clamp(Math.max(0, tFit.slope), 0, 25);
      const mu_rate_neg = clamp(Math.min(0, muFit.slope), -2.0, 0);
      const sigma_T = Math.min(0.6, tFit.residual_std);

      const nCeilPressure = this.peak_limit_kPa / Math.max(this.alpha_ema, 1e-3);
      const nCeil = Math.min(this.max_force_N, nCeilPressure);

      const dt_s = this.dt_ms / 1000;
      const maxStepDelta = this.max_rate_N_s * dt_s;
      const delaySteps = Math.round(this.latency_ms / this.dt_ms);

      // Smith Predictor: propagate in-flight queued commands through physical slew limit
      // to predict actuator normal force when a newly issued command will arrive.
      let predNormalAfterDelay = normal_N;
      const activeQueue = this.cmd_pipeline.slice(-delaySteps);
      for (const qCmd of activeQueue) {
        predNormalAfterDelay = clamp(qCmd, predNormalAfterDelay - maxStepDelta, predNormalAfterDelay + maxStepDelta);
      }

      const currentReserve = mu_safe * normal_N - shear_N;
      const horizon = [];
      let tts_ms = currentReserve <= 0 ? 0 : null;
      let ttc_ms = peak_kPa >= this.peak_limit_kPa ? 0 : null;
      let minHoldReserve = currentReserve;
      let maxHardReq = shear_N / mu_safe;
      let maxSafeReq = (this.safety_factor * shear_N) / mu_safe;

      let prevHoldRes = currentReserve;
      let backwardMpcNeed = maxSafeReq;
      let horizonInfeasible = false;
      let infeasibilityReason = null;

      for (let k = 1; k <= this.horizon_steps; k++) {
        const tau_s = k * dt_s;
        // Exponentially damped effective lookahead time prevents unbounded linear blowup
        const tau_eff = this.damping_rate_s > 0
          ? (1 - Math.exp(-this.damping_rate_s * tau_s)) / this.damping_rate_s
          : tau_s;
        const pred_T = Math.max(0, shear_N + shear_rate_pos * tau_eff + 1.25 * sigma_T);
        const pred_mu = Math.max(0.08, mu_safe + mu_rate_neg * tau_eff);
        const hold_reserve = pred_mu * normal_N - pred_T;
        const hard_req_N = pred_T / pred_mu;
        const safe_req_N = (this.safety_factor * pred_T) / pred_mu;

        if (hold_reserve < minHoldReserve) minHoldReserve = hold_reserve;
        if (hard_req_N > maxHardReq) maxHardReq = hard_req_N;
        if (safe_req_N > maxSafeReq) maxSafeReq = safe_req_N;

        if (tts_ms === null && hold_reserve <= 0) {
          const frac = prevHoldRes > 0 ? prevHoldRes / Math.max(1e-6, prevHoldRes - hold_reserve) : 0;
          tts_ms = Math.round(((k - 1) + clamp(frac, 0, 1)) * this.dt_ms);
        }
        prevHoldRes = hold_reserve;

        if (hard_req_N > nCeil + 1e-6) {
          horizonInfeasible = true;
          infeasibilityReason = 'SLIP_VS_OVERPRESSURE_CONFLICT';
        }

        // Backward slew-rate reachability accounting for actuation latency L
        const actionableSteps = Math.max(0, k - delaySteps - 1);
        const reqNowForK = safe_req_N - actionableSteps * maxStepDelta;
        if (reqNowForK > backwardMpcNeed) backwardMpcNeed = reqNowForK;

        // Check hard slew-rate reachability at horizon end from predicted post-delay force
        const maxReachableK = Math.min(nCeil, predNormalAfterDelay + Math.max(1, k - delaySteps) * maxStepDelta);
        if (k === this.horizon_steps && hard_req_N > maxReachableK + 0.45) {
          horizonInfeasible = true;
          infeasibilityReason = infeasibilityReason || 'SLEW_RATE_UNREACHABLE';
        }

        horizon.push({
          step: k,
          t_offset_ms: k * this.dt_ms,
          pred_shear_N: round(pred_T, 3),
          pred_mu_safe: round(pred_mu, 3),
          hold_reserve_N: round(hold_reserve, 3),
          hard_req_N: round(hard_req_N, 3),
          safe_req_N: round(safe_req_N, 3)
        });
      }

      if (peak_kPa >= this.peak_limit_kPa) {
        horizonInfeasible = true;
        infeasibilityReason = 'PEAK_PRESSURE_LIMIT_REACHED';
      }

      let recommended_N = null;
      let status = 'SAFE';
      if (horizonInfeasible) {
        status = 'HORIZON_INFEASIBLE';
        recommended_N = null;
        this.cmd_pipeline.push(Math.min(predNormalAfterDelay, nCeil));
      } else {
        const desired = Math.min(nCeil, Math.max(maxSafeReq, backwardMpcNeed));
        let nextN = clamp(desired, predNormalAfterDelay - maxStepDelta, predNormalAfterDelay + maxStepDelta);
        if (!supported && nextN < predNormalAfterDelay) {
          // Never unload while unsupported in mid-air
          nextN = predNormalAfterDelay;
        }
        nextN = Math.min(nCeil, nextN);
        const predPeakNext = this.alpha_ema * nextN;
        if (predPeakNext >= this.peak_limit_kPa * 0.96) {
          ttc_ms = ttc_ms ?? this.dt_ms;
        }
        recommended_N = round(nextN, 3);
        this.cmd_pipeline.push(nextN);
        if (tts_ms !== null) {
          status = 'PREDICTIVE_SLIP_IMMINENT';
        } else if (predPeakNext >= this.peak_limit_kPa * 0.92) {
          status = 'PREDICTIVE_OVERPRESSURE';
        } else {
          status = 'SAFE';
        }
      }
      if (this.cmd_pipeline.length > Math.max(1, delaySteps + 2)) {
        this.cmd_pipeline.shift();
      }

      // Compute MPC projected trajectory reserve under in-flight + recommended ramp
      let mpcMinReserve = currentReserve;
      let simN = normal_N;
      for (let i = 0; i < horizon.length; i++) {
        const h = horizon[i];
        if (i < activeQueue.length) {
          simN = clamp(activeQueue[i], simN - maxStepDelta, simN + maxStepDelta);
        } else if (!horizonInfeasible) {
          simN = Math.min(nCeil, Math.min(maxSafeReq, simN + maxStepDelta));
        }
        const mpcRes = h.pred_mu_safe * simN - h.pred_shear_N;
        h.mpc_normal_N = round(simN, 3);
        h.mpc_reserve_N = round(mpcRes, 3);
        if (mpcRes < mpcMinReserve) mpcMinReserve = mpcRes;
      }

      return {
        status,
        t_ms,
        recommended_N,
        infeasibility_reason: infeasibilityReason,
        tts_ms,
        ttc_ms,
        current_reserve_N: round(currentReserve, 3),
        min_hold_reserve_N: round(minHoldReserve, 3),
        min_mpc_reserve_N: round(mpcMinReserve, 3),
        max_safe_req_N: round(maxSafeReq, 3),
        force_ceiling_N: round(nCeil, 3),
        trends: {
          shear_rate_N_s: round(tFit.slope, 3),
          shear_rate_pos_N_s: round(shear_rate_pos, 3),
          mu_rate_per_s: round(muFit.slope, 3),
          normal_rate_N_s: round(nFit.slope, 3),
          shear_residual_N: round(sigma_T, 4),
          alpha_kPa_per_N: round(this.alpha_ema, 2)
        },
        horizon,
        disclaimer: DISCLAIMER
      };
    }

    _fault(reason, t_ms) {
      return {
        status: 'FAULT',
        t_ms: Number.isFinite(t_ms) ? t_ms : null,
        recommended_N: null,
        infeasibility_reason: reason,
        tts_ms: null,
        ttc_ms: null,
        current_reserve_N: null,
        min_hold_reserve_N: null,
        min_mpc_reserve_N: null,
        max_safe_req_N: null,
        force_ceiling_N: null,
        trends: null,
        horizon: [],
        disclaimer: DISCLAIMER
      };
    }
  }

  function runScenarioEpisode(scenarioId, policyId) {
    const sc = SCENARIOS[scenarioId];
    if (!sc) throw new Error(`Unknown worldmodel scenario: ${scenarioId}`);
    const dt_s = sc.dt_ms / 1000;
    const delaySteps = Math.max(0, Math.round(sc.latency_ms / sc.dt_ms));
    const maxStepDelta = sc.max_rate_N_s * dt_s;

    const wm = new TactileWorldModel({
      dt_ms: sc.dt_ms,
      horizon_steps: 8,
      window_size: 6,
      latency_ms: sc.latency_ms,
      safety_factor: 1.25,
      max_force_N: sc.max_force_N,
      peak_limit_kPa: sc.peak_limit_kPa,
      max_rate_N_s: sc.max_rate_N_s
    });

    let actualN = sc.init_N;
    const cmdQueue = new Array(delaySteps + 1).fill(sc.init_N);
    let dropped = false;
    let dropStep = null;
    let minReserve = Infinity;
    let overpressureFrames = 0;
    let firstRampMs = null;
    let firstInfeasibleMs = null;
    const trace = [];

    for (let k = 0; k < sc.steps; k++) {
      const t_ms = k * sc.dt_ms;
      const env = sc.profile(t_ms / 1000);

      // Apply delayed actuator command with physical slew-rate limit
      const targetDelayed = cmdQueue.shift();
      actualN = clamp(targetDelayed, actualN - maxStepDelta, actualN + maxStepDelta);
      const peak_kPa = env.alpha * actualN;
      const reserve_N = env.mu * actualN - env.shear_N;

      if (reserve_N < minReserve) minReserve = reserve_N;
      if (peak_kPa > sc.peak_limit_kPa + 0.5) overpressureFrames++;
      if (!dropped && reserve_N < -0.02) {
        dropped = true;
        dropStep = k;
      }

      const pred = wm.observe({
        t_ms,
        normal_N: actualN,
        shear_N: env.shear_N,
        mu_safe: env.mu,
        peak_kPa,
        supported: false
      });

      let nextCmd = actualN;
      if (policyId === 'open_loop') {
        nextCmd = sc.init_N;
      } else if (policyId === 'reactive_advisor') {
        // Strong reactive baseline: commands current-frame safe target directly (no trend/delay lookahead)
        const reqNow = (1.25 * env.shear_N) / env.mu;
        if (reqNow > actualN + 0.05) {
          nextCmd = Math.min(sc.max_force_N, reqNow);
          if (firstRampMs === null) firstRampMs = t_ms;
        }
      } else if (policyId === 'predictive_mpc') {
        if (pred.status === 'HORIZON_INFEASIBLE') {
          if (firstInfeasibleMs === null) firstInfeasibleMs = t_ms;
          // Fail-closed: hold safely within pressure ceiling, never push past rim limit
          nextCmd = Math.min(actualN, pred.force_ceiling_N ?? actualN);
        } else if (pred.recommended_N !== null) {
          nextCmd = pred.recommended_N;
          if (nextCmd > sc.init_N + 0.08 && firstRampMs === null) firstRampMs = t_ms;
        }
      } else {
        throw new Error(`Unknown policy: ${policyId}`);
      }

      cmdQueue.push(nextCmd);
      trace.push({
        t_ms,
        normal_N: round(actualN, 3),
        shear_N: round(env.shear_N, 3),
        mu: round(env.mu, 3),
        reserve_N: round(reserve_N, 3),
        peak_kPa: round(peak_kPa, 1),
        status: pred.status,
        tts_ms: pred.tts_ms,
        min_hold_reserve_N: pred.min_hold_reserve_N,
        min_mpc_reserve_N: pred.min_mpc_reserve_N
      });
    }

    const passed = sc.expect_infeasible
      ? (firstInfeasibleMs !== null && overpressureFrames === 0)
      : (!dropped && overpressureFrames === 0);

    return {
      scenario: scenarioId,
      policy: policyId,
      passed,
      survived: !dropped,
      drop_time_ms: dropStep !== null ? dropStep * sc.dt_ms : null,
      min_reserve_N: round(minReserve, 3),
      overpressure_frames: overpressureFrames,
      first_ramp_ms: firstRampMs,
      first_infeasible_ms: firstInfeasibleMs,
      trace
    };
  }

  function runWorldModelBenchmark() {
    const scenarioIds = Object.keys(SCENARIOS);
    const policies = ['open_loop', 'reactive_advisor', 'predictive_mpc'];
    const scenarios = [];
    const tally = { open_loop: 0, reactive_advisor: 0, predictive_mpc: 0 };
    const leadTimes = [];

    for (const sid of scenarioIds) {
      const sc = SCENARIOS[sid];
      const runs = {};
      for (const pid of policies) {
        runs[pid] = runScenarioEpisode(sid, pid);
        if (runs[pid].passed) tally[pid]++;
      }
      const leadMs = (runs.reactive_advisor.first_ramp_ms !== null && runs.predictive_mpc.first_ramp_ms !== null)
        ? runs.reactive_advisor.first_ramp_ms - runs.predictive_mpc.first_ramp_ms
        : null;
      if (leadMs !== null && !sc.expect_infeasible) leadTimes.push(leadMs);
      scenarios.push({
        id: sid,
        label: sc.label,
        label_zh: sc.label_zh,
        latency_ms: sc.latency_ms,
        expect_infeasible: sc.expect_infeasible,
        mpc_lead_over_reactive_ms: leadMs,
        results: {
          open_loop: {
            passed: runs.open_loop.passed,
            survived: runs.open_loop.survived,
            drop_time_ms: runs.open_loop.drop_time_ms,
            min_reserve_N: runs.open_loop.min_reserve_N,
            overpressure_frames: runs.open_loop.overpressure_frames
          },
          reactive_advisor: {
            passed: runs.reactive_advisor.passed,
            survived: runs.reactive_advisor.survived,
            drop_time_ms: runs.reactive_advisor.drop_time_ms,
            min_reserve_N: runs.reactive_advisor.min_reserve_N,
            overpressure_frames: runs.reactive_advisor.overpressure_frames,
            first_ramp_ms: runs.reactive_advisor.first_ramp_ms
          },
          predictive_mpc: {
            passed: runs.predictive_mpc.passed,
            survived: runs.predictive_mpc.survived,
            drop_time_ms: runs.predictive_mpc.drop_time_ms,
            min_reserve_N: runs.predictive_mpc.min_reserve_N,
            overpressure_frames: runs.predictive_mpc.overpressure_frames,
            first_ramp_ms: runs.predictive_mpc.first_ramp_ms,
            first_infeasible_ms: runs.predictive_mpc.first_infeasible_ms
          }
        },
        traces: {
          reactive_advisor: runs.reactive_advisor.trace,
          predictive_mpc: runs.predictive_mpc.trace
        }
      });
    }

    const meanLeadMs = leadTimes.length
      ? Math.round(leadTimes.reduce((a, b) => a + b, 0) / leadTimes.length)
      : 0;

    return {
      total_scenarios: scenarioIds.length,
      latency_ms: 75,
      summary: {
        open_loop: { passed: tally.open_loop, total: scenarioIds.length, pass_rate_pct: round(100 * tally.open_loop / scenarioIds.length, 1) },
        reactive_advisor: { passed: tally.reactive_advisor, total: scenarioIds.length, pass_rate_pct: round(100 * tally.reactive_advisor / scenarioIds.length, 1) },
        predictive_mpc: {
          passed: tally.predictive_mpc,
          total: scenarioIds.length,
          pass_rate_pct: round(100 * tally.predictive_mpc / scenarioIds.length, 1),
          mean_lead_over_reactive_ms: meanLeadMs
        }
      },
      scenarios,
      disclaimer: DISCLAIMER
    };
  }

  return {
    SCENARIOS,
    DISCLAIMER,
    TactileWorldModel,
    runScenarioEpisode,
    runWorldModelBenchmark
  };
})();

if (typeof module !== 'undefined') module.exports = WorldModel;
