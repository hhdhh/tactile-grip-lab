#!/usr/bin/env node
// Persistent zero-dependency stdio JSONL worker exposing Tactile Grip Lab's
// physics, assembly, online-estimator, and cable-following simulators to Python
// Gymnasium-compatible RL/VLA agents with 100% identical contact mechanics.
// Strictly offline simulation — zero network, zero file write, no actuator path.
'use strict';
const readline = require('node:readline');
const Physics = require('../src/physics');
const Assembly = require('../src/assembly');
const Estimator = require('../src/estimator');
const Cable = require('../src/cable');
const Shield = require('../src/shield');
const WorldModel = require('../src/worldmodel');

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const DISCLAIMER = 'simulation_gym_bridge_not_hardware_certified';

const ENVS = ['wet_slip_catch', 'peg_in_hole', 'soapy_mu_lift', 'cable_follow', 'delayed_pour_mpc'];

function seededOffset(seed, span) {
  let t = (Math.trunc(Number(seed || 0)) + 0x6D2B79F5) >>> 0;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  const u = ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  return (u * 2 - 1) * span;
}

class GymSession {
  constructor() {
    this.envId = null;
    this.state = null;
    this.steps = 0;
  }

  reset(envId, seed = 0, options = {}) {
    if (!ENVS.includes(envId)) throw new Error(`Unknown env: ${envId}`);
    this.envId = envId;
    this.steps = 0;

    if (envId === 'wet_slip_catch') {
      const jitter = seededOffset(seed, 0.02);
      const sb = new Physics.Sandbox({
        mode: 'open_loop',
        initial_N: 3.8,
        mu_s_init: 0.55,
        mu_s_after: clamp(0.28 + jitter, 0.22, 0.34),
        mu_drop_at_ms: 600,
        mu_drop_span_ms: 500,
        pour_rate_kg_s: 0.03,
        slosh_accel_m_s2: 0.8,
        duration_ms: 2500
      });
      const out = sb.step();
      const shield = options.shield === true
        ? new Shield.TactileSafetyShield({ limit_N: 9.5, limit_Pa: 135000, rate_N_s: 12.0 })
        : null;
      this.state = { sb, prevZ: out.physics.z_mm, lastPhys: out.physics, shield, maxSteps: options.max_steps ?? 100 };
      const p = out.physics;
      return {
        obs: [p.normal_N, p.effective_load_N, p.peel_fraction, p.peel_shift_mm, p.z_mm, p.vz_mm_s, p.shear_ratio],
        obs_names: ['normal_N', 'effective_load_N', 'peel_fraction', 'peel_shift_mm', 'z_mm', 'vz_mm_s', 'shear_ratio'],
        action_spec: { dim: 1, low: [-0.5], high: [1.5], meaning: ['delta_cmd_N'] },
        info: { env: envId, t_ms: out.t_ms, contact_state: p.contact_state, disclaimer: DISCLAIMER }
      };
    }

    if (envId === 'peg_in_hole') {
      const sim = new Assembly.InsertionSimulator({
        mode: 'tactile_compliant_search',
        init_lat_err_mm: 1.15 + seededOffset(seed, 0.15),
        init_tilt_deg: 4.2 + seededOffset(seed + 7, 0.3)
      });
      const first = sim.step();
      this.state = { sim, prevDepth: first.eval.depth_mm, maxSteps: options.max_steps ?? 110 };
      const e = first.eval;
      return {
        obs: [e.depth_mm, e.axial_force_N, e.lateral_force_N, e.moment_Nmm, e.tilt_deg, e.jam_ratio],
        obs_names: ['depth_mm', 'axial_force_N', 'lateral_force_N', 'moment_Nmm', 'tilt_deg', 'jam_ratio'],
        action_spec: { dim: 3, low: [-1.2, -2.5, 0], high: [1.2, 2.5, 1], meaning: ['lat_nudge_mm', 'ang_nudge_deg', 'advance_scale'] },
        info: { env: envId, phase: e.phase, hints: e.hints, disclaimer: DISCLAIMER }
      };
    }

    if (envId === 'soapy_mu_lift') {
      const sim = new Estimator.UnknownObjectSimulator({
        archetype: 'soapy_glass',
        mode: 'static_nominal',
        true_mu: clamp(0.24 + seededOffset(seed, 0.02), 0.19, 0.28)
      });
      const first = sim.step();
      const shield = options.shield === true
        ? new Shield.TactileSafetyShield({ limit_N: 14.0, limit_Pa: 135000, rate_N_s: 12.0 })
        : null;
      this.state = { sim, prevSlip: first.slip_mm, lastRecN: first.estimate.recommended_normal_N, shield, maxSteps: options.max_steps ?? 80 };
      const e = first.estimate;
      return {
        obs: [first.normal_N, first.shear_per_side_N, first.torque_Nmm, first.incipient_peel ? 1 : 0, e.mu_mean, e.mu_safe, e.mass_hat_kg, first.slip_mm],
        obs_names: ['normal_N', 'shear_per_side_N', 'torque_Nmm', 'incipient_peel', 'mu_mean', 'mu_safe', 'mass_hat_kg', 'slip_mm'],
        action_spec: { dim: 1, low: [2.0], high: [16.0], meaning: ['target_normal_N'] },
        info: { env: envId, status: e.status, recommended_normal_N: e.recommended_normal_N, disclaimer: DISCLAIMER }
      };
    }

    if (envId === 'delayed_pour_mpc') {
      const sc = WorldModel.SCENARIOS.wet_decay_pour_75ms;
      const delaySteps = Math.max(0, Math.round(sc.latency_ms / sc.dt_ms));
      const shearScale = 1.0 + seededOffset(seed, 0.06);
      const wm = new WorldModel.TactileWorldModel({
        dt_ms: sc.dt_ms, horizon_steps: 8, window_size: 6, latency_ms: sc.latency_ms,
        safety_factor: 1.25, max_force_N: sc.max_force_N, peak_limit_kPa: sc.peak_limit_kPa, max_rate_N_s: sc.max_rate_N_s
      });
      const env0 = sc.profile(0);
      const shear0 = env0.shear_N * shearScale;
      const peak0 = env0.alpha * sc.init_N;
      const pred0 = wm.observe({ t_ms: 0, normal_N: sc.init_N, shear_N: shear0, mu_safe: env0.mu, peak_kPa: peak0, supported: false });
      const shield = options.shield === true
        ? new Shield.TactileSafetyShield({ limit_N: sc.max_force_N, limit_Pa: sc.peak_limit_kPa * 1000, rate_N_s: sc.max_rate_N_s })
        : null;
      this.state = {
        sc, wm, shield, shearScale,
        actualN: sc.init_N,
        cmdQueue: new Array(delaySteps + 1).fill(sc.init_N),
        dropped: false,
        overpressure: 0,
        lastPred: pred0,
        maxSteps: options.max_steps ?? (sc.steps - 1)
      };
      return {
        obs: [sc.init_N, shear0, env0.mu, pred0.current_reserve_N, peak0, 0, 0, pred0.min_hold_reserve_N],
        obs_names: ['normal_N', 'shear_N', 'mu_safe', 'reserve_N', 'peak_kPa', 'shear_rate_N_s', 'mu_rate_per_s', 'min_hold_reserve_N'],
        action_spec: { dim: 1, low: [3.0], high: [14.0], meaning: ['target_normal_N'] },
        info: {
          env: envId, latency_ms: sc.latency_ms, status: pred0.status, tts_ms: pred0.tts_ms,
          mpc_recommended_N: pred0.recommended_N, force_ceiling_N: pred0.force_ceiling_N, disclaimer: DISCLAIMER
        }
      };
    }

    // cable_follow
    const sim = new Cable.CableFollowSimulator({
      scenario: options.scenario || 's_curve_routing',
      mode: 'blind_straight_pull'
    });
    const first = sim.step();
    this.state = { sim, prevS: first.s_mm, maxSteps: options.max_steps ?? 150 };
    const p = first.eval.pose;
    return {
      obs: [first.s_mm, p.offset_mm, p.angle_deg, p.width_mm, p.linearity, first.eval.tension_N],
      obs_names: ['s_mm', 'offset_mm', 'angle_deg', 'width_mm', 'linearity', 'tension_N'],
      action_spec: { dim: 3, low: [-4.0, -20.0, 0.0], high: [4.0, 20.0, 1.0], meaning: ['steer_y_mm', 'steer_pitch_deg', 'advance_scale'] },
      info: { env: envId, state: first.eval.state, hints: first.eval.hints, disclaimer: DISCLAIMER }
    };
  }

  step(action = []) {
    if (!this.envId || !this.state) throw new Error('Call reset() before step()');
    const act = Array.isArray(action) ? action.map(Number) : [Number(action)];
    this.steps += 1;

    if (this.envId === 'wet_slip_catch') {
      const { sb, maxSteps, shield, lastPhys } = this.state;
      const dF = clamp(Number.isFinite(act[0]) ? act[0] : 0, -0.5, 1.5);
      let nextCmd = clamp(sb.cmd_N + dF, 2.0, 11.0);
      let shieldOut = null;
      if (shield) {
        const lp = lastPhys || {};
        const urgent = (lp.peel_fraction ?? 0) > 0.08 || (lp.shear_ratio ?? 0) > 0.72 || (lp.z_mm ?? 0) > 0.1;
        const reqN = urgent ? Math.min(9.0, Math.max(sb.cmd_N + 0.3, (lp.effective_load_N ?? 3.5) / 0.44)) : Math.max(3.8, (lp.effective_load_N ?? 3.2) / 0.85);
        shieldOut = shield.filter(sb.cmd_N + dF, {
          phase: 'free',
          current_N: sb.cmd_N,
          required_N: reqN,
          peak_Pa: sb.cmd_N * 11200,
          limit_N: 9.5,
          limit_Pa: 135000,
          rate_N_s: 12.0,
          dt_ms: 25
        });
        nextCmd = shieldOut.safe_N !== null ? shieldOut.safe_N : sb.cmd_N;
      }
      sb.cmd_N = nextCmd;
      sb.cfg.initial_N = sb.cmd_N;
      const out = sb.step();
      const p = out.physics;
      this.state.lastPhys = p;
      const dSlip = Math.max(0, p.z_mm - this.state.prevZ);
      this.state.prevZ = p.z_mm;
      const marginPen = 0.25 * Math.max(0, p.shear_ratio - 0.78);
      const reward = Number((0.4 - 1.2 * dSlip - 0.015 * p.normal_N - marginPen - (p.dropped ? 30 : 0)).toFixed(4));
      const terminated = Boolean(p.dropped);
      const truncated = !terminated && this.steps >= maxSteps;
      return {
        obs: [p.normal_N, p.effective_load_N, p.peel_fraction, p.peel_shift_mm, p.z_mm, p.vz_mm_s, p.shear_ratio],
        reward,
        terminated,
        truncated,
        info: { t_ms: out.t_ms, dropped: p.dropped, max_slip_mm: p.max_slip_mm, contact_state: p.contact_state, success: !p.dropped && truncated, ...(shieldOut ? { shield: shieldOut } : {}) }
      };
    }

    if (this.envId === 'peg_in_hole') {
      const { sim, maxSteps } = this.state;
      const lat = clamp(Number.isFinite(act[0]) ? act[0] : 0, -1.2, 1.2);
      const ang = clamp(Number.isFinite(act[1]) ? act[1] : 0, -2.5, 2.5);
      const adv = clamp(Number.isFinite(act[2]) ? act[2] : 1, 0, 1);

      // Apply continuous RL compliance action directly to peg geometry
      sim.lat_err_mm += lat * 0.45;
      sim.tilt_deg += ang * 0.50;
      const prevMode = sim.cfg.mode;
      sim.cfg.mode = 'blind_position_push'; // disable internal heuristic so RL action drives compliance!
      const savedDepth = sim.depth_mm;
      const out = sim.step();
      if (!out.seated && !out.wedged) {
        sim.depth_mm = savedDepth + (sim.depth_mm - savedDepth) * adv;
      }
      sim.cfg.mode = prevMode;

      const e = out.eval;
      const dDepth = Math.max(0, e.depth_mm - this.state.prevDepth);
      this.state.prevDepth = e.depth_mm;
      const failed = out.wedged && out.max_axial_N >= 16.0;
      const reward = Number((1.4 * dDepth - 0.08 * Math.max(0, e.axial_force_N - 6) + (out.seated ? 30 : 0) - (failed ? 25 : 0)).toFixed(4));
      const terminated = Boolean(out.seated || failed);
      const truncated = !terminated && this.steps >= maxSteps;
      return {
        obs: [e.depth_mm, e.axial_force_N, e.lateral_force_N, e.moment_Nmm, e.tilt_deg, e.jam_ratio],
        reward,
        terminated,
        truncated,
        info: { phase: e.phase, seated: out.seated, wedged: out.wedged, max_axial_N: out.max_axial_N, hints: e.hints, success: out.seated && !out.wedged }
      };
    }

    if (this.envId === 'soapy_mu_lift') {
      const { sim, maxSteps, shield, lastRecN } = this.state;
      let targetN = clamp(Number.isFinite(act[0]) ? act[0] : sim.normal_N, 2.0, 16.0);
      let shieldOut = null;
      if (shield) {
        shieldOut = shield.filter(Number.isFinite(act[0]) ? act[0] : sim.normal_N, {
          phase: 'free',
          current_N: sim.normal_N,
          required_N: Math.min(13.5, lastRecN ?? sim.normal_N),
          peak_Pa: sim.normal_N * 8500,
          limit_N: 14.0,
          limit_Pa: 135000,
          rate_N_s: 14.0,
          dt_ms: sim.cfg.dt_ms
        });
        targetN = shieldOut.safe_N !== null ? shieldOut.safe_N : sim.normal_N;
      }
      const maxDelta = sim.cfg.slew_N_per_s * (sim.cfg.dt_ms / 1000);
      sim.normal_N = clamp(sim.normal_N + clamp(targetN - sim.normal_N, -maxDelta * 0.25, maxDelta), 2.0, 16.0);
      const out = sim.step();
      this.state.lastRecN = out.estimate.recommended_normal_N;
      const dSlip = Math.max(0, out.slip_mm - this.state.prevSlip);
      this.state.prevSlip = out.slip_mm;
      const reward = Number((0.45 - 1.5 * dSlip - 0.012 * out.normal_N - (out.dropped ? 30 : 0)).toFixed(4));
      const terminated = Boolean(out.dropped);
      const truncated = !terminated && this.steps >= maxSteps;
      const e = out.estimate;
      return {
        obs: [out.normal_N, out.shear_per_side_N, out.torque_Nmm, out.incipient_peel ? 1 : 0, e.mu_mean, e.mu_safe, e.mass_hat_kg, out.slip_mm],
        reward,
        terminated,
        truncated,
        info: { dropped: out.dropped, slip_mm: out.slip_mm, mu_safe: e.mu_safe, recommended_normal_N: e.recommended_normal_N, success: !out.dropped && truncated && out.slip_mm < 3.0, ...(shieldOut ? { shield: shieldOut } : {}) }
      };
    }

    if (this.envId === 'delayed_pour_mpc') {
      const s = this.state;
      const sc = s.sc;
      const dt_s = sc.dt_ms / 1000;
      const maxDelta = sc.max_rate_N_s * dt_s;
      let targetN = clamp(Number.isFinite(act[0]) ? act[0] : s.actualN, 3.0, 14.0);
      let shieldOut = null;
      if (s.shield) {
        const refReq = s.lastPred?.recommended_N ?? s.actualN;
        const ceilN = s.lastPred?.force_ceiling_N ?? sc.max_force_N;
        shieldOut = s.shield.filter(Number.isFinite(act[0]) ? act[0] : s.actualN, {
          phase: 'free',
          current_N: s.actualN,
          required_N: Math.min(ceilN, refReq),
          peak_Pa: s.actualN * 14000,
          limit_N: ceilN,
          limit_Pa: sc.peak_limit_kPa * 1000,
          rate_N_s: sc.max_rate_N_s * 4,
          dt_ms: sc.dt_ms
        });
        targetN = shieldOut.safe_N !== null ? Math.min(ceilN, shieldOut.safe_N) : Math.min(ceilN, s.actualN);
      }

      s.cmdQueue.push(targetN);
      const delayedCmd = s.cmdQueue.shift();
      s.actualN = clamp(delayedCmd, s.actualN - maxDelta, s.actualN + maxDelta);

      const t_ms = this.steps * sc.dt_ms;
      const env = sc.profile(t_ms / 1000);
      const shearN = env.shear_N * s.shearScale;
      const peakKpa = env.alpha * s.actualN;
      const resN = env.mu * s.actualN - shearN;
      if (peakKpa > sc.peak_limit_kPa + 0.5) s.overpressure += 1;
      if (resN < -0.02) s.dropped = true;

      const pred = s.wm.observe({
        t_ms, normal_N: s.actualN, shear_N: shearN, mu_safe: env.mu, peak_kPa: peakKpa, supported: false
      });
      s.lastPred = pred;

      const overPen = peakKpa > sc.peak_limit_kPa ? 2.5 : 0;
      const lowMarginPen = resN < 0.1 ? (0.1 - resN) * 2.0 : 0;
      const reward = Number((0.5 - 0.01 * s.actualN - overPen - lowMarginPen - (s.dropped ? 35 : 0)).toFixed(4));
      const terminated = Boolean(s.dropped);
      const truncated = !terminated && this.steps >= s.maxSteps;
      return {
        obs: [
          s.actualN, shearN, env.mu, resN, peakKpa,
          pred.trends?.shear_rate_N_s ?? 0, pred.trends?.mu_rate_per_s ?? 0, pred.min_hold_reserve_N ?? resN
        ],
        reward,
        terminated,
        truncated,
        info: {
          t_ms, dropped: s.dropped, overpressure_frames: s.overpressure, status: pred.status,
          tts_ms: pred.tts_ms, mpc_recommended_N: pred.recommended_N, force_ceiling_N: pred.force_ceiling_N,
          success: !s.dropped && s.overpressure === 0 && truncated,
          ...(shieldOut ? { shield: shieldOut } : {})
        }
      };
    }

    // cable_follow
    const { sim, maxSteps } = this.state;
    const steerY = clamp(Number.isFinite(act[0]) ? act[0] : 0, -4.0, 4.0);
    const steerP = clamp(Number.isFinite(act[1]) ? act[1] : 0, -20.0, 20.0);
    const adv = clamp(Number.isFinite(act[2]) ? act[2] : 1, 0, 1);

    sim.grip_y_mm += steerY * 0.55;
    sim.grip_pitch_deg += steerP * 0.55;
    const prevS = sim.s_mm;
    const out = sim.step();
    if (!out.lost && !out.completed) {
      sim.s_mm = prevS + (sim.s_mm - prevS) * adv;
    }
    const p = out.eval.pose;
    const dS = Math.max(0, out.s_mm - this.state.prevS);
    this.state.prevS = out.s_mm;
    const reward = Number((0.9 * dS - 0.2 * Math.abs(p.offset_mm) - 0.015 * Math.abs(p.angle_deg) + (out.completed ? 30 : 0) - (out.lost ? 25 : 0)).toFixed(4));
    const terminated = Boolean(out.completed || out.lost || out.cable_damaged);
    const truncated = !terminated && this.steps >= maxSteps;
    return {
      obs: [out.s_mm, p.offset_mm, p.angle_deg, p.width_mm, p.linearity, out.eval.tension_N],
      reward,
      terminated,
      truncated,
      info: { state: out.eval.state, completed: out.completed, lost: out.lost, hints: out.eval.hints, success: out.completed && !out.lost }
    };
  }
}

if (require.main === module) {
  const session = new GymSession();
  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  rl.on('line', line => {
    const trimmed = line.trim();
    if (!trimmed) return;
    try {
      const msg = JSON.parse(trimmed);
      if (msg.cmd === 'list') {
        process.stdout.write(JSON.stringify({ ok: true, envs: ENVS, disclaimer: DISCLAIMER }) + '\n');
      } else if (msg.cmd === 'reset') {
        process.stdout.write(JSON.stringify({ ok: true, ...session.reset(msg.env, msg.seed, msg.options || {}) }) + '\n');
      } else if (msg.cmd === 'step') {
        process.stdout.write(JSON.stringify({ ok: true, ...session.step(msg.action) }) + '\n');
      } else if (msg.cmd === 'close') {
        process.stdout.write(JSON.stringify({ ok: true, closed: true }) + '\n', () => process.exit(0));
        rl.close();
      } else {
        process.stdout.write(JSON.stringify({ ok: false, error: `Unknown cmd: ${msg.cmd}` }) + '\n');
      }
    } catch (err) {
      process.stdout.write(JSON.stringify({ ok: false, error: err.message }) + '\n');
    }
  });
}

module.exports = { GymSession, ENVS, DISCLAIMER };
