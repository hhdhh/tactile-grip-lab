// Sim-to-Real Domain Randomization, Sensor Perturbation & Transfer-Readiness Stress Engine.
// Runs deterministic seeded Monte-Carlo ensembles across transport latency, packet drops,
// calibration gain drift, shear bias/noise, actuator lag, and friction domain shifts to quantify
// survival rates (exact Wilson 95% CI), tail slip (p95), and failure modes before bench testing.
// DISCLAIMER: Synthetic hardware-perturbation stress filter only — never substitutes for real hardware tests.
'use strict';
const Sim2Real = ((shieldMod) => {
  const DISCLAIMER = 'synthetic_sim2real_perturbation_filter_not_physical_hardware_validation';
  const G = 9.81;
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  function createRng(seed = 42) {
    let a = (Math.trunc(Number(seed)) + 0x6D2B79F5) >>> 0;
    return () => {
      a = (a + 0x6D2B79F5) >>> 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function randUniform(rng, lo, hi) {
    return lo + rng() * (hi - lo);
  }

  function randNormal(rng) {
    const u1 = Math.max(1e-9, rng());
    const u2 = rng();
    return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
  }

  function wilsonCI95(successes, total) {
    if (!total) return [0, 0];
    const z = 1.959963984540054;
    const p = successes / total;
    const z2 = z * z;
    const denom = 1 + z2 / total;
    const center = (p + z2 / (2 * total)) / denom;
    const margin = (z / denom) * Math.sqrt((p * (1 - p)) / total + z2 / (4 * total * total));
    return [
      Number((clamp(center - margin, 0, 1) * 100).toFixed(1)),
      Number((clamp(center + margin, 0, 1) * 100).toFixed(1))
    ];
  }

  const REGIMES = Object.freeze({
    clean_sim: Object.freeze({
      id: 'clean_sim',
      label: 'Clean Simulation Baseline',
      label_zh: '理想仿真基线',
      latency_frames: [0, 0],
      packet_drop_prob: 0.0,
      gain_drift_span: 0.0,
      shear_bias_N: 0.0,
      peel_noise_std: 0.01,
      tau_motor_s: [0.04, 0.05],
      mu_after: [0.33, 0.44],
      slosh_accel: [0.5, 0.8]
    }),
    sensor_drift_noise: Object.freeze({
      id: 'sensor_drift_noise',
      label: 'Calibration Drift + Readout Noise',
      label_zh: '标定漂移 ±12% + 读数噪声',
      latency_frames: [1, 1],
      packet_drop_prob: 0.02,
      gain_drift_span: 0.12,
      shear_bias_N: 0.12,
      peel_noise_std: 0.04,
      tau_motor_s: [0.045, 0.06],
      mu_after: [0.30, 0.40],
      slosh_accel: [0.7, 1.0]
    }),
    latency_packet_drop: Object.freeze({
      id: 'latency_packet_drop',
      label: '50 ms Transport Latency + 10% Packet Drop',
      label_zh: '50 ms 总线延迟 + 10% 丢包',
      latency_frames: [2, 2],
      packet_drop_prob: 0.10,
      gain_drift_span: 0.08,
      shear_bias_N: 0.08,
      peel_noise_std: 0.03,
      tau_motor_s: [0.05, 0.065],
      mu_after: [0.29, 0.39],
      slosh_accel: [0.7, 1.0]
    }),
    sim2real_storm: Object.freeze({
      id: 'sim2real_storm',
      label: 'Adversarial Sim-to-Real Storm',
      label_zh: '综合硬件扰动风暴（延迟+丢包+漂移+湿滑）',
      latency_frames: [2, 3],
      packet_drop_prob: 0.12,
      gain_drift_span: 0.15,
      shear_bias_N: 0.15,
      peel_noise_std: 0.05,
      tau_motor_s: [0.05, 0.075],
      mu_after: [0.26, 0.34],
      slosh_accel: [0.8, 1.25]
    })
  });

  function sampleHardwareDomain(regimeId, rng) {
    const r = REGIMES[regimeId] || REGIMES.sim2real_storm;
    const latMin = r.latency_frames[0], latMax = r.latency_frames[1];
    const latencyFrames = latMin + Math.floor(rng() * (latMax - latMin + 1));
    return {
      regime_id: r.id,
      latency_frames: latencyFrames,
      latency_ms: latencyFrames * 25,
      packet_drop_prob: r.packet_drop_prob,
      gain_scale: 1 + randUniform(rng, -r.gain_drift_span, r.gain_drift_span),
      shear_bias_N: randUniform(rng, -r.shear_bias_N, r.shear_bias_N),
      peel_noise_std: r.peel_noise_std,
      tau_motor_s: randUniform(rng, r.tau_motor_s[0], r.tau_motor_s[1]),
      mass_kg: randUniform(rng, 0.27, 0.34),
      pour_rate_kg_s: randUniform(rng, 0.025, 0.045),
      mu_s_init: randUniform(rng, 0.52, 0.58),
      mu_s_after: randUniform(rng, r.mu_after[0], r.mu_after[1]),
      mu_drop_at_ms: Math.round(randUniform(rng, 550, 950)),
      slosh_accel: randUniform(rng, r.slosh_accel[0], r.slosh_accel[1])
    };
  }

  function runSingleTrial(domain, policyId, seed) {
    const rng = createRng(seed);
    const dtMs = 25;
    const dt = dtMs / 1000;
    const substeps = 4;
    const subDt = dt / substeps;
    const steps = 96; // 2.4 s episode
    const limitN = 10.8;
    const limitPa = 128000;
    const rateNs = 11.0;

    const shield = policyId === 'adaptive_shielded'
      ? new shieldMod.TactileSafetyShield({ limit_N: limitN, limit_Pa: limitPa, rate_N_s: rateNs })
      : null;

    let normalN = 3.8;
    let cmdN = 3.8;
    let zMm = 0;
    let vzMmS = 0;
    let maxSlipMm = 0;
    let dropped = false;
    let overpressureFrames = 0;
    let sumNormalN = 0;
    let lastValidObs = null;
    let dropStreak = 0;
    const delayQueue = [];

    for (let step = 0; step < steps; step++) {
      const tMs = step * dtMs;
      const tS = tMs / 1000;
      const uMu = clamp((tMs - domain.mu_drop_at_ms) / 550, 0, 1);
      const muS = domain.mu_s_init + (domain.mu_s_after - domain.mu_s_init) * uMu;
      const muK = muS * 0.78;
      const mass = domain.mass_kg + domain.pour_rate_kg_s * Math.min(2.4, tS);
      const slosh = clamp(tS / 0.35, 0, 1) * domain.slosh_accel * Math.sin(2 * Math.PI * 1.4 * tS);
      const loadN = Math.max(0.2, mass * (G + slosh));

      // Coupled 1D stick-slip + actuator first-order lag substeps
      let shearRatio = 0;
      let peelFrac = 0;
      for (let s = 0; s < substeps; s++) {
        normalN += (cmdN - normalN) * (1 - Math.exp(-subDt / domain.tau_motor_s));
        normalN = clamp(normalN, 0.25, 16.0);
        const maxStatic = 2 * muS * normalN;
        const maxKinetic = 2 * muK * normalN;
        if (Math.abs(vzMmS) < 0.05 && loadN <= maxStatic) {
          vzMmS = 0;
          shearRatio = maxStatic > 1e-6 ? loadN / maxStatic : 2.0;
          peelFrac = 1 - Math.pow(clamp(1 - shearRatio, 0, 1), 1 / 3);
        } else {
          const netF = loadN - maxKinetic;
          const accMmS2 = (netF / mass) * 1000;
          vzMmS = Math.max(0, vzMmS + accMmS2 * subDt);
          zMm += vzMmS * subDt;
          shearRatio = maxStatic > 1e-6 ? loadN / maxStatic : 2.0;
          peelFrac = 1.0;
        }
        if (zMm >= 25.0) {
          dropped = true;
          zMm = 25.0;
          break;
        }
      }

      maxSlipMm = Math.max(maxSlipMm, zMm);
      sumNormalN += normalN;
      // Hertzian peak pressure model: p_peak ~ 48 kPa * (N / 4)^(2/3)
      const truePeakPa = 48000 * Math.pow(Math.max(0.1, normalN) / 4.0, 2 / 3);
      if (truePeakPa > limitPa || normalN > limitN + 0.05) overpressureFrames += 1;

      // Corrupted sensor packet enters transport queue
      const rawObs = {
        normal_meas_N: Math.max(0.1, normalN * domain.gain_scale + randNormal(rng) * 0.06),
        shear_meas_N: Math.max(0.05, (loadN / 2) * domain.gain_scale + domain.shear_bias_N + randNormal(rng) * 0.05),
        peel_meas: clamp(peelFrac + randNormal(rng) * domain.peel_noise_std, 0, 1),
        peak_meas_Pa: Math.max(1000, truePeakPa * domain.gain_scale + randNormal(rng) * 1200),
        load_meas_N: Math.max(0.2, loadN * domain.gain_scale + randNormal(rng) * 0.08)
      };
      delayQueue.push(rawObs);
      let obs = delayQueue.length > domain.latency_frames ? delayQueue.shift() : delayQueue[0];

      // Random packet drop (keep-last-valid on adaptive_shielded; stale/dropped check)
      const packetDropped = rng() < domain.packet_drop_prob;
      if (packetDropped) {
        dropStreak += 1;
        obs = lastValidObs;
      } else {
        dropStreak = 0;
        lastValidObs = obs;
      }

      // Policy step
      if (policyId === 'open_loop') {
        cmdN = 3.8;
      } else if (policyId === 'static_advisor') {
        if (obs) {
          const target = Math.min(limitN, (obs.load_meas_N / (2 * 0.48)) * 1.4);
          const delta = clamp(target - cmdN, 0, 4.0 * dt);
          cmdN = clamp(cmdN + delta, 2.0, limitN);
        }
      } else if (policyId === 'adaptive_shielded') {
        let proposed = cmdN;
        if (obs) {
          // Latency-, packet-drop-, & drift-conservative required force using incipient peel + observed shear margin
          const nomTarget = (obs.load_meas_N / (2 * 0.44)) * 1.45;
          const peelBoost = obs.peel_meas > 0.14 ? (obs.peel_meas - 0.10) * 6.8 : 0;
          const shearUtil = obs.shear_meas_N / Math.max(0.2, 0.30 * obs.normal_meas_N);
          const marginBoost = shearUtil > 0.68 ? (shearUtil - 0.64) * 5.2 : 0;
          const dropBoost = dropStreak > 0 ? 0.22 * Math.min(3, dropStreak) : 0;
          proposed = Math.max(cmdN, nomTarget + peelBoost + marginBoost + dropBoost);
        }
        const sh = shield.filter(proposed, {
          phase: 'free',
          current_N: cmdN,
          required_N: Math.max(cmdN, 3.8),
          peak_Pa: obs ? obs.peak_meas_Pa : truePeakPa,
          limit_N: limitN,
          limit_Pa: limitPa,
          rate_N_s: rateNs,
          dt_ms: dtMs
        });
        if (sh.safe_N !== null) cmdN = sh.safe_N;
      }

      if (dropped) break;
    }

    const survived = !dropped && maxSlipMm < 15.0 && overpressureFrames === 0;
    const failureMode = dropped ? 'DROPPED' : overpressureFrames > 0 ? 'OVERPRESSURE' : maxSlipMm >= 15.0 ? 'EXCESSIVE_SLIP' : 'NONE';
    return {
      policy: policyId,
      regime: domain.regime_id,
      survived,
      dropped,
      overpressure_frames: overpressureFrames,
      max_slip_mm: Number(maxSlipMm.toFixed(2)),
      mean_normal_N: Number((sumNormalN / Math.max(1, steps)).toFixed(2)),
      failure_mode: failureMode,
      shield_interventions: shield ? (shield.clamped + shield.vetoed) : 0
    };
  }

  function percentile(arr, p) {
    if (!arr.length) return 0;
    const sorted = [...arr].sort((a, b) => a - b);
    const idx = Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p));
    return sorted[idx];
  }

  function runSim2RealSuite(opts = {}) {
    const trialsPerRegime = Math.max(4, Math.min(200, Number(opts.trialsPerRegime ?? 20)));
    const seed = Number(opts.seed ?? 2026);
    const policies = ['open_loop', 'static_advisor', 'adaptive_shielded'];
    const regimeIds = Object.keys(REGIMES);
    const regimesOut = [];

    for (let rIdx = 0; rIdx < regimeIds.length; rIdx++) {
      const rId = regimeIds[rIdx];
      const domainRng = createRng(seed + rIdx * 997);
      const domains = Array.from({ length: trialsPerRegime }, () => sampleHardwareDomain(rId, domainRng));
      const policyStats = {};

      for (const pol of policies) {
        const results = domains.map((d, tIdx) => runSingleTrial(d, pol, seed + rIdx * 10000 + tIdx * 37));
        const survived = results.filter(x => x.survived).length;
        const drops = results.filter(x => x.dropped).length;
        const overp = results.filter(x => x.overpressure_frames > 0).length;
        const slips = results.map(x => x.max_slip_mm);
        const forces = results.map(x => x.mean_normal_N);
        policyStats[pol] = {
          trials: trialsPerRegime,
          survived,
          survival_rate_pct: Number(((survived / trialsPerRegime) * 100).toFixed(1)),
          wilson_ci95_pct: wilsonCI95(survived, trialsPerRegime),
          drop_rate_pct: Number(((drops / trialsPerRegime) * 100).toFixed(1)),
          overpressure_rate_pct: Number(((overp / trialsPerRegime) * 100).toFixed(1)),
          p95_slip_mm: Number(percentile(slips, 0.95).toFixed(2)),
          mean_normal_N: Number((forces.reduce((s, v) => s + v, 0) / forces.length).toFixed(2))
        };
      }

      regimesOut.push({
        id: rId,
        label: REGIMES[rId].label,
        label_zh: REGIMES[rId].label_zh,
        policies: policyStats
      });
    }

    // Aggregate across all regimes per policy
    const overall = {};
    const totalTrials = trialsPerRegime * regimeIds.length;
    for (const pol of policies) {
      const survived = regimesOut.reduce((s, r) => s + r.policies[pol].survived, 0);
      const worstP95 = Math.max(...regimesOut.map(r => r.policies[pol].p95_slip_mm));
      overall[pol] = {
        trials: totalTrials,
        survived,
        survival_rate_pct: Number(((survived / totalTrials) * 100).toFixed(1)),
        wilson_ci95_pct: wilsonCI95(survived, totalTrials),
        worst_p95_slip_mm: Number(worstP95.toFixed(2))
      };
    }

    // 4-point transport latency sweep (0, 25, 50, 75 ms) under moderate drift
    const latencySweep = [0, 1, 2, 3].map(frames => {
      const rng = createRng(seed + 7777 + frames * 131);
      const domains = Array.from({ length: trialsPerRegime }, () => ({
        ...sampleHardwareDomain('sensor_drift_noise', rng),
        latency_frames: frames,
        latency_ms: frames * 25
      }));
      const row = { latency_ms: frames * 25 };
      for (const pol of policies) {
        const res = domains.map((d, i) => runSingleTrial(d, pol, seed + 55000 + frames * 500 + i));
        row[pol] = Number(((res.filter(x => x.survived).length / trialsPerRegime) * 100).toFixed(1));
      }
      return row;
    });

    return {
      benchmark: 'Sim-to-Real Domain Randomization & Hardware Perturbation Suite',
      seed,
      trials_per_regime: trialsPerRegime,
      total_episodes: totalTrials * policies.length,
      regimes: regimesOut,
      overall,
      latency_sweep: latencySweep,
      disclaimer: DISCLAIMER
    };
  }

  return {
    REGIMES,
    createRng,
    wilsonCI95,
    sampleHardwareDomain,
    runSingleTrial,
    runSim2RealSuite,
    DISCLAIMER
  };
})(typeof Shield !== 'undefined' ? Shield : require('./shield'));

if (typeof module !== 'undefined') module.exports = Sim2Real;
