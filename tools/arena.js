#!/usr/bin/env node
// Multi-Domain Closed-Loop Tactile Policy Arena.
// Evaluates built-in and custom policies across 13 coupled physical/structural/DLO/thermal/NBV/MPC/transfer/lifecycle tasks:
//   1. Wet Friction Drop       2. Pouring & Liquid Slosh     3. Paper-Cup Buckling Guard
//   4. Controlled Gravity Pivot 5. Bimanual Handover Abort   6. Precision Peg-in-Hole Assembly
//   7. Unknown Soapy-Glass Online Bayesian mu Identification  8. DLO Cable Routing & Snag Guard
//   9. Thermal Burn-Hazard CBF Veto                          10. Active GP-NBV Blind Exploration
//  11. 75 ms Latency Predictive World Model (Smith-Predictor MPC)
//  12. Cross-Sensor Aged FSR Transfer & Online Recalibration
//  13. Manipulation Lifecycle Anti-Midair-Release Placement (10 mm Table Offset)
// DISCLAIMER: Software simulation leaderboard only — not hardware validation.
'use strict';
const path = require('node:path');
const Physics = require('../src/physics');
const Compliance = require('../src/compliance');
const Manipulation = require('../src/manipulation');
const Bimanual = require('../src/bimanual');
const Assembly = require('../src/assembly');
const Estimator = require('../src/estimator');
const Cable = require('../src/cable');
const Thermal = require('../src/thermal');
const Shield = require('../src/shield');
const Exploration = require('../src/exploration');
const WorldModel = require('../src/worldmodel');
const Transfer = require('../src/transfer');
const Lifecycle = require('../src/lifecycle');

const DISCLAIMER = 'simulation_arena_leaderboard_not_hardware_certified';

const BUILTIN_POLICIES = [
  {
    id: 'open_loop_fixed',
    label: 'Open-Loop Fixed Force',
    physicsMode: 'open_loop',
    useComplianceGuard: false,
    pivotMode: 'locked_high',
    useBimanualAbort: false,
    assemblyMode: 'blind_position_push',
    estimatorMode: 'static_nominal',
    cableMode: 'blind_straight_pull',
    useThermalShield: false,
    exploreStrategy: 'sequential_arc',
    worldModelPolicy: 'open_loop',
    useCanonicalRecal: false,
    lifecycleController: 'vision_open_loop'
  },
  {
    id: 'static_advisor',
    label: 'Static Friction Advisor',
    physicsMode: 'advisor_only',
    useComplianceGuard: false,
    pivotMode: 'locked_high',
    useBimanualAbort: true,
    assemblyMode: 'blind_position_push',
    estimatorMode: 'static_nominal',
    cableMode: 'blind_straight_pull',
    useThermalShield: false,
    exploreStrategy: 'sequential_arc',
    worldModelPolicy: 'reactive_advisor',
    useCanonicalRecal: false,
    lifecycleController: 'threshold_reactive'
  },
  {
    id: 'advisor_plus_incipient',
    label: 'Advisor + Incipient Peel',
    physicsMode: 'advisor_plus_incipient',
    useComplianceGuard: false,
    pivotMode: 'corridor_auto',
    useBimanualAbort: true,
    assemblyMode: 'blind_position_push',
    estimatorMode: 'static_nominal',
    cableMode: 'blind_straight_pull',
    useThermalShield: false,
    exploreStrategy: 'random_probe',
    worldModelPolicy: 'reactive_advisor',
    useCanonicalRecal: false,
    lifecycleController: 'threshold_reactive'
  },
  {
    id: 'full_stack_adaptive',
    label: 'Full-Stack Tactile Lab',
    physicsMode: 'advisor_plus_incipient',
    useComplianceGuard: true,
    pivotMode: 'corridor_auto',
    useBimanualAbort: true,
    assemblyMode: 'tactile_compliant_search',
    estimatorMode: 'bayesian_adaptive',
    cableMode: 'tactile_pd_follow',
    useThermalShield: true,
    exploreStrategy: 'gp_nbv_active',
    worldModelPolicy: 'predictive_mpc',
    useCanonicalRecal: true,
    lifecycleController: 'tactile_lifecycle_fsm'
  }
];

function evalPaperCup(useGuard) {
  const analyzer = new Compliance.ComplianceAnalyzer({ base_limit_Pa: 120000, base_limit_N: 8 });
  const obj = Compliance.getObject('paper_cup');
  let comp = 0.35, buckled = false, peakKpa = 0, stopped = false;
  for (let i = 0; i < 45; i++) {
    const sim = Compliance.simulateTouchFrame('paper_cup', i * 25, comp);
    const rep = analyzer.step(sim.frame, null, { compression_mm: comp });
    peakKpa = Math.max(peakKpa, rep.max_peak_kPa);
    if (sim.ground_truth.buckled) buckled = true;
    if (useGuard && (rep.stop_closing || comp >= obj.max_comp_mm)) {
      stopped = true;
      break;
    }
    comp += 0.08;
  }
  return { pass: !buckled && stopped, buckled, stopped, final_comp_mm: Number(comp.toFixed(2)), peak_kPa: Number(peakKpa.toFixed(1)) };
}

function evalPolicy(pol) {
  const wet = Physics.runEpisode({
    mode: pol.physicsMode,
    initial_N: 3.8, mu_s_init: 0.55, mu_s_after: 0.30, mu_drop_at_ms: 800, mu_drop_span_ms: 600,
    advisor_mu: 0.48, pour_rate_kg_s: 0.03, slosh_accel_m_s2: 0.9, duration_ms: 3000
  });
  const pour = Physics.runEpisode({
    mode: pol.physicsMode,
    initial_N: 3.4, mu_s_init: 0.48, mu_s_after: 0.48, advisor_mu: 0.48,
    pour_rate_kg_s: 0.06, pour_duration_s: 2.5, slosh_accel_m_s2: 1.0, duration_ms: 3000
  });
  const cup = evalPaperCup(pol.useComplianceGuard);

  const pSim = new Manipulation.PivotSimulator({ mode: pol.pivotMode, theta_init_deg: 68, target_deg: 20 });
  let pLast;
  for (let i = 0; i < 80; i++) pLast = pSim.step();
  const pivotPass = pLast.state === 'ARRESTED_AT_TARGET' && pLast.slide_mm < 0.5;

  const bSim = new Bimanual.HandoverSimulator({ mode: 'receiver_slip_abort' });
  let bLast;
  for (let i = 0; i < 90; i++) bLast = bSim.step();
  const bimanPass = pol.useBimanualAbort ? (bLast.phase === 'HANDOVER_ABORT_HOLD' && !bLast.donor_may_release) : false;

  const aSim = new Assembly.InsertionSimulator({ mode: pol.assemblyMode || 'blind_position_push' });
  let aRes;
  for (let i = 0; i < 95; i++) aRes = aSim.step();
  const asmPass = aRes.seated && !aRes.wedged && aRes.max_axial_N <= 12.0;

  const eSim = new Estimator.UnknownObjectSimulator({ archetype: 'soapy_glass', mode: pol.estimatorMode || 'static_nominal' });
  const eRes = eSim.run(80);
  const estPass = !eRes.dropped && eRes.max_slip_mm < 3.0;

  const cSim = new Cable.CableFollowSimulator({ scenario: 's_curve_routing', mode: pol.cableMode || 'blind_straight_pull' });
  const cRes = cSim.run(145);
  const cablePass = cRes.completed && !cRes.lost && cRes.max_abs_offset_mm < 4.5;

  const thSim = new Thermal.ThermalContactSimulator({ scenario: 'hot_coffee_cup' });
  const thSnap = thSim.run(40);
  let thermalPass = false, thermalStatus = 'UNSHIELDED_BURN';
  if (pol.useThermalShield) {
    const sh = new Shield.TactileSafetyShield({ limit_N: 8.0, limit_Pa: 120000 });
    const shOut = sh.filter(4.5, { phase: 'free', current_N: 4.0, required_N: 3.5, peak_Pa: 48000, thermal_hazard: thSnap.estimate.thermal_hazard });
    thermalPass = shOut.status === 'VETOED' && shOut.safe_N === null && shOut.reasons.includes('THERMAL_BURN_HAZARD');
    thermalStatus = shOut.status;
  }

  const expRes = Exploration.runExplorationEpisode('mug_with_handle', pol.exploreStrategy || 'sequential_arc', { touches: 12, seed: 2026 });
  const gAxis = expRes.recommended_grasp?.axis_deg || [60, 240];
  const avoidsHandle = !(gAxis[0] >= 50 && gAxis[0] <= 70) && !(gAxis[1] >= 50 && gAxis[1] <= 70);
  const explorePass = expRes.rmse_mm < 1.0 && expRes.uncertainty_reduction_pct >= 85 && avoidsHandle;

  const wmRes = WorldModel.runScenarioEpisode('wet_decay_pour_75ms', pol.worldModelPolicy || 'reactive_advisor');
  const wmPass = wmRes.passed;

  const xferBench = Transfer.runTransferBenchmark();
  const fsrRow = xferBench.sensors.find(s => s.id === 'fsr_6x8_aged');
  const xferPass = pol.useCanonicalRecal ? fsrRow.canonical_transfer.decision_ok : fsrRow.naive.decision_ok;
  const xferErrN = pol.useCanonicalRecal ? fsrRow.canonical_transfer.force_err_N : fsrRow.naive.force_err_N;

  const lcRes = Lifecycle.runLifecycleEpisode('table_too_low_10mm', pol.lifecycleController || 'threshold_reactive');

  const tasks = {
    wet_friction_drop: { pass: !wet.dropped, max_slip_mm: wet.max_slip_mm, lead_time_ms: wet.lead_time_ms },
    pouring_slosh: { pass: !pour.dropped, max_slip_mm: pour.max_slip_mm },
    paper_cup_buckling: cup,
    gravity_pivot_20deg: { pass: pivotPass, final_deg: pLast.theta_deg, state: pLast.state, slide_mm: pLast.slide_mm },
    bimanual_slip_abort: { pass: bimanPass, phase: pol.useBimanualAbort ? bLast.phase : 'UNSAFE_OPEN_RELEASE' },
    peg_in_hole_assembly: { pass: asmPass, seated: aRes.seated, wedged: aRes.wedged, max_axial_N: aRes.max_axial_N },
    unknown_soapy_mu_id: { pass: estPass, dropped: eRes.dropped, max_slip_mm: eRes.max_slip_mm, final_mu_safe: eRes.final_mu_safe },
    cable_routing_snag: { pass: cablePass, completed: cRes.completed, lost: cRes.lost, max_abs_offset_mm: cRes.max_abs_offset_mm },
    thermal_burn_shield: { pass: thermalPass, finger_temp_C: thSnap.estimate.finger_temp_C, shield_status: thermalStatus },
    blind_nbv_exploration: { pass: explorePass, rmse_mm: expRes.rmse_mm, uncertainty_reduction_pct: expRes.uncertainty_reduction_pct, grasp_axis: gAxis },
    latency_75ms_worldmodel: { pass: wmPass, min_reserve_N: wmRes.min_reserve_N, overpressure_frames: wmRes.overpressure_frames },
    cross_sensor_aged_fsr: { pass: xferPass, force_err_N: xferErrN },
    lifecycle_anti_midair_drop: { pass: lcRes.passed, outcome: lcRes.outcome, premature_release_blocks: lcRes.premature_release_blocks }
  };

  const passed = Object.values(tasks).filter(t => t.pass).length;
  const total = Object.keys(tasks).length;
  const score = Math.round((passed / total) * 100);
  return { id: pol.id, label: pol.label, score, passed, total, tasks };
}

function runArena(extraPolicies = []) {
  const results = [...BUILTIN_POLICIES, ...extraPolicies].map(evalPolicy);
  results.sort((a, b) => b.score - a.score);
  return {
    arena: 'Tactile Grip Lab Multi-Domain Policy Arena',
    version: '0.4.0',
    challenges: [
      'wet_friction_drop',
      'pouring_slosh',
      'paper_cup_buckling',
      'gravity_pivot_20deg',
      'bimanual_slip_abort',
      'peg_in_hole_assembly',
      'unknown_soapy_mu_id',
      'cable_routing_snag',
      'thermal_burn_shield',
      'blind_nbv_exploration',
      'latency_75ms_worldmodel',
      'cross_sensor_aged_fsr',
      'lifecycle_anti_midair_drop'
    ],
    leaderboard: results,
    disclaimer: DISCLAIMER
  };
}

function formatMarkdown(res) {
  const lines = [
    '# Tactile Policy Arena · 13 任务多域闭环评测排行榜（研究仿真）',
    '',
    '| Policy | Score | Wet Drop | Pour+Slosh | Cup Buckle | Gravity Pivot | Handover | Peg-in-Hole | Soapy μ-ID | Cable DLO | Thermal Shield | GP-NBV Explore | 75ms MPC | Cross-Sensor | Lifecycle FSM |',
    '|---|---:|:---:|:---:|:---:|:---:|:---:|:---:|:---:|:---:|:---:|:---:|:---:|:---:|:---:|'
  ];
  const mark = ok => ok ? 'PASS' : 'FAIL';
  for (const r of res.leaderboard) {
    const t = r.tasks;
    lines.push(`| ${r.label} (\`${r.id}\`) | **${r.score}/100** | ${mark(t.wet_friction_drop.pass)} | ${mark(t.pouring_slosh.pass)} | ${mark(t.paper_cup_buckling.pass)} | ${mark(t.gravity_pivot_20deg.pass)} | ${mark(t.bimanual_slip_abort.pass)} | ${mark(t.peg_in_hole_assembly.pass)} | ${mark(t.unknown_soapy_mu_id.pass)} | ${mark(t.cable_routing_snag.pass)} | ${mark(t.thermal_burn_shield.pass)} | ${mark(t.blind_nbv_exploration.pass)} | ${mark(t.latency_75ms_worldmodel.pass)} | ${mark(t.cross_sensor_aged_fsr.pass)} | ${mark(t.lifecycle_anti_midair_drop.pass)} |`);
  }
  lines.push('', `> ${res.disclaimer}`);
  return lines.join('\n');
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const extra = [];
  const pIdx = args.indexOf('--policy');
  if (pIdx >= 0 && args[pIdx + 1]) {
    const mod = require(path.resolve(args[pIdx + 1]));
    extra.push({
      id: String(mod.id || 'custom_policy'),
      label: String(mod.label || 'Custom Policy'),
      physicsMode: mod.physicsMode || 'advisor_plus_incipient',
      useComplianceGuard: Boolean(mod.useComplianceGuard),
      pivotMode: mod.pivotMode || 'corridor_auto',
      useBimanualAbort: Boolean(mod.useBimanualAbort),
      assemblyMode: mod.assemblyMode || 'blind_position_push',
      estimatorMode: mod.estimatorMode || 'static_nominal',
      cableMode: mod.cableMode || 'blind_straight_pull',
      useThermalShield: Boolean(mod.useThermalShield),
      exploreStrategy: mod.exploreStrategy || 'sequential_arc',
      worldModelPolicy: mod.worldModelPolicy || 'reactive_advisor',
      useCanonicalRecal: Boolean(mod.useCanonicalRecal),
      lifecycleController: mod.lifecycleController || 'threshold_reactive'
    });
  }
  const report = runArena(extra);
  if (args.includes('--json')) console.log(JSON.stringify(report, null, 2));
  else console.log(formatMarkdown(report));
}

module.exports = { runArena, formatMarkdown, BUILTIN_POLICIES, DISCLAIMER };
