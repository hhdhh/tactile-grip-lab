#!/usr/bin/env node
// One-command local Release-Candidate Readiness Gate for Tactile Grip Lab.
// Verifies audit invariants, unified SDK/TypeScript declarations, historical v0.3.0 preservation,
// 2250-case parameter sweep, 8-task Policy Arena, 100 Hz real-time stress budget,
// adversarial VLA CBF Safety Shield compliance, and unit tests.
// Strictly local and read-only — never pushes, tags, or publishes anything.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { runAudit } = require('./audit');
const { runArena } = require('./arena');
const { runStress } = require('./stress');
const Shield = require('../src/shield');
const Sim2Real = require('../src/sim2real');
const Exploration = require('../src/exploration');
const WorldModel = require('../src/worldmodel');
const Transfer = require('../src/transfer');
const Lifecycle = require('../src/lifecycle');
const SDK = require('../src/index');

const root = path.resolve(__dirname, '..');

function checkSdkAndTypes() {
  const dtsPath = path.join(root, 'src/index.d.ts');
  const dts = fs.existsSync(dtsPath) ? fs.readFileSync(dtsPath, 'utf8') : '';
  const missingExports = SDK.ENGINES.filter(name => !SDK[name] || typeof SDK[name] !== 'object');
  const missingTypes = SDK.ENGINES.filter(name => !dts.includes(`export namespace ${name}`));
  return {
    ok: missingExports.length === 0 && missingTypes.length === 0 && typeof SDK.createPipeline === 'function',
    engines_exported: SDK.ENGINES.length,
    missing_exports: missingExports,
    missing_types: missingTypes
  };
}

function checkHistoricalAssets() {
  const rel030 = path.join(root, 'docs/RELEASE_NOTES-v0.3.0.md');
  const pdf020 = path.join(root, 'docs/Tactile-Grip-Lab.pdf');
  const filesOk = fs.existsSync(rel030) && fs.statSync(rel030).size > 500
    && fs.existsSync(pdf020) && fs.statSync(pdf020).size > 10000;
  let tagOk = true;
  if (fs.existsSync(path.join(root, '.git'))) {
    const t = spawnSync('git', ['rev-parse', '--verify', 'refs/tags/v0.3.0'], { cwd: root, encoding: 'utf8' });
    tagOk = t.status === 0;
  }
  return { ok: filesOk && tagOk, release_notes_030: fs.existsSync(rel030), pdf_preserved: fs.existsSync(pdf020), tag_v030_intact: tagOk };
}

function checkSweep() {
  const res = spawnSync(process.execPath, [path.join(root, 'tools/sweep.js')], { cwd: root, encoding: 'utf8' });
  const m = (res.stdout || '').match(/sweep (\d+)/);
  return { ok: res.status === 0 && m && Number(m[1]) === 2250, groups: m ? Number(m[1]) : 0 };
}

function checkTests(skip) {
  if (skip) return { ok: true, skipped: true };
  const res = spawnSync(process.execPath, ['--test'], { cwd: root, encoding: 'utf8' });
  const passM = (res.stdout || '').match(/ℹ pass (\d+)/);
  const failM = (res.stdout || '').match(/ℹ fail (\d+)/);
  return {
    ok: res.status === 0,
    skipped: false,
    passed: passM ? Number(passM[1]) : null,
    failed: failM ? Number(failM[1]) : null
  };
}

function runReleaseCheck(opts = {}) {
  const audit = runAudit();
  const sdk = checkSdkAndTypes();
  const historical = checkHistoricalAssets();
  const sweep = checkSweep();
  const arena = runArena();
  const arenaOk = arena.challenges.length === 13 && arena.leaderboard[0]?.id === 'full_stack_adaptive' && arena.leaderboard[0]?.score === 100;
  const stress = runStress(opts.stressFrames ?? 80);
  const shieldBench = Shield.runAdversarialBenchmark();
  const shieldOk = shieldBench.shielded.safety_compliance_pct === 100
    && shieldBench.shielded.drops === 0
    && shieldBench.shielded.overpressure_frames === 0
    && shieldBench.shielded.slew_violations === 0
    && shieldBench.shielded.veto_violations === 0
    && shieldBench.unshielded.safety_compliance_pct < 60;
  const s2r = Sim2Real.runSim2RealSuite({ trialsPerRegime: 12, seed: 2026 });
  const s2rOk = s2r.overall.adaptive_shielded.survival_rate_pct >= 95
    && s2r.overall.adaptive_shielded.survival_rate_pct > s2r.overall.static_advisor.survival_rate_pct + 40
    && s2r.overall.open_loop.survival_rate_pct <= 15;
  const exp = Exploration.runExplorationBenchmark({ touches: 12, seed: 2026 });
  const expOk = exp.summary.gp_nbv_active.mean_rmse_mm < 1.5
    && exp.summary.gp_nbv_active.mean_rmse_mm < exp.summary.random_probe.mean_rmse_mm
    && exp.summary.gp_nbv_active.mean_uncertainty_reduction_pct >= 85;
  const wm = WorldModel.runWorldModelBenchmark();
  const wmOk = wm.summary.predictive_mpc.pass_rate_pct === 100
    && wm.summary.predictive_mpc.passed > wm.summary.reactive_advisor.passed
    && wm.summary.predictive_mpc.mean_lead_over_reactive_ms > 0;
  const xfer = Transfer.runTransferBenchmark();
  const xferOk = xfer.summary.physical_canonical_transfer.agreement_pct === 100
    && xfer.summary.physical_canonical_transfer.mean_force_mae_N < 1e-4
    && xfer.summary.naive_transfer.agreement_pct < 100;
  const lc = Lifecycle.runLifecycleBenchmark();
  const lcOk = lc.summary.tactile_lifecycle_fsm.pass_rate_pct === 100
    && lc.summary.tactile_lifecycle_fsm.midair_drops === 0
    && lc.summary.tactile_lifecycle_fsm.crushes === 0
    && lc.summary.tactile_lifecycle_fsm.premature_release_blocks >= 8
    && lc.summary.vision_open_loop.pass_rate_pct === 0;
  const tests = checkTests(opts.skipTests === true);

  const ok = audit.ok && sdk.ok && historical.ok && sweep.ok && arenaOk && stress.ok && shieldOk && s2rOk && expOk && wmOk && xferOk && lcOk && tests.ok;
  return {
    ok,
    ready_for_local_release_review: ok,
    channel: SDK.VERSION,
    checks: {
      audit: { ok: audit.ok, engines: audit.checks.engines.count, allowlist_files: audit.checks.build_pkg.allowlist_files },
      sdk_and_types: sdk,
      historical_v030: historical,
      sweep,
      arena: { ok: arenaOk, challenges: arena.challenges.length, top_score: arena.leaderboard[0]?.score },
      stress: { ok: stress.ok, min_sustained_hz: Math.min(...stress.results.map(w => w.sustained_hz)), max_p99_ms: Math.max(...stress.results.map(w => w.p99_ms)) },
      adversarial_shield: {
        ok: shieldOk,
        unshielded_compliance_pct: shieldBench.unshielded.safety_compliance_pct,
        shielded_compliance_pct: shieldBench.shielded.safety_compliance_pct,
        drops_prevented: shieldBench.unshielded.drops - shieldBench.shielded.drops,
        overpressure_prevented: shieldBench.unshielded.overpressure_frames - shieldBench.shielded.overpressure_frames,
        vetoes_enforced: shieldBench.unshielded.veto_violations - shieldBench.shielded.veto_violations
      },
      sim2real_stress: {
        ok: s2rOk,
        episodes: s2r.total_episodes,
        open_loop_survival_pct: s2r.overall.open_loop.survival_rate_pct,
        static_survival_pct: s2r.overall.static_advisor.survival_rate_pct,
        adaptive_survival_pct: s2r.overall.adaptive_shielded.survival_rate_pct,
        adaptive_ci95_pct: s2r.overall.adaptive_shielded.wilson_ci95_pct
      },
      active_exploration: {
        ok: expOk,
        touches: exp.touches_budget,
        gp_mean_rmse_mm: exp.summary.gp_nbv_active.mean_rmse_mm,
        random_mean_rmse_mm: exp.summary.random_probe.mean_rmse_mm,
        uncertainty_reduction_pct: exp.summary.gp_nbv_active.mean_uncertainty_reduction_pct
      },
      worldmodel_mpc: {
        ok: wmOk,
        latency_ms: wm.latency_ms,
        open_loop_pct: wm.summary.open_loop.pass_rate_pct,
        reactive_pct: wm.summary.reactive_advisor.pass_rate_pct,
        mpc_pct: wm.summary.predictive_mpc.pass_rate_pct,
        mean_lead_ms: wm.summary.predictive_mpc.mean_lead_over_reactive_ms
      },
      cross_sensor_transfer: {
        ok: xferOk,
        sensors: xfer.total_sensors,
        naive_pct: xfer.summary.naive_transfer.agreement_pct,
        naive_mae_N: xfer.summary.naive_transfer.mean_force_mae_N,
        canonical_pct: xfer.summary.physical_canonical_transfer.agreement_pct,
        canonical_mae_N: xfer.summary.physical_canonical_transfer.mean_force_mae_N
      },
      lifecycle_fsm: {
        ok: lcOk,
        scenarios: lc.total_scenarios,
        open_loop_pct: lc.summary.vision_open_loop.pass_rate_pct,
        reactive_pct: lc.summary.threshold_reactive.pass_rate_pct,
        fsm_pct: lc.summary.tactile_lifecycle_fsm.pass_rate_pct,
        midair_drops: lc.summary.tactile_lifecycle_fsm.midair_drops,
        crushes: lc.summary.tactile_lifecycle_fsm.crushes,
        premature_release_blocks: lc.summary.tactile_lifecycle_fsm.premature_release_blocks
      },
      tests
    },
    note: 'Local verification gate only — git push and GitHub Release require explicit user authorization.'
  };
}

function formatMarkdown(r) {
  const c = r.checks;
  const mark = ok => ok ? 'PASS' : 'FAIL';
  return [
    `# Tactile Grip Lab · Release Readiness Gate (${r.channel})`,
    '',
    `| Gate | Status | Details |`,
    `|---|:---:|---|`,
    `| Repository Audit | **${mark(c.audit.ok)}** | Zero deps, loopback/GET/CSP, ${c.audit.engines} engines, ${c.audit.allowlist_files} allowlist files |`,
    `| Unified SDK & TypeScript \`.d.ts\` | **${mark(c.sdk_and_types.ok)}** | ${c.sdk_and_types.engines_exported} engines exported & declared in \`src/index.d.ts\` |`,
    `| Historical v0.3.0 Preservation | **${mark(c.historical_v030.ok)}** | \`RELEASE_NOTES-v0.3.0.md\`, PDF, and git tag intact |`,
    `| Parameter Sweep | **${mark(c.sweep.ok)}** | ${c.sweep.groups} groups verified |`,
    `| Policy Arena | **${mark(c.arena.ok)}** | ${c.arena.challenges} challenges, top score ${c.arena.top_score}/100 |`,
    `| Real-Time Stress (100 Hz) | **${mark(c.stress.ok)}** | Worst p99 ${c.stress.max_p99_ms} ms, min sustained ${c.stress.min_sustained_hz} Hz |`,
    `| Adversarial VLA Safety Shield | **${mark(c.adversarial_shield.ok)}** | Unshielded ${c.adversarial_shield.unshielded_compliance_pct}% -> Shielded ${c.adversarial_shield.shielded_compliance_pct}% (0 drops / 0 crush / 0 veto bypass) |`,
    `| Sim-to-Real Domain Randomization | **${mark(c.sim2real_stress.ok)}** | ${c.sim2real_stress.episodes} episodes: Open ${c.sim2real_stress.open_loop_survival_pct}% / Static ${c.sim2real_stress.static_survival_pct}% -> Shielded ${c.sim2real_stress.adaptive_survival_pct}% [${c.sim2real_stress.adaptive_ci95_pct[0]}, ${c.sim2real_stress.adaptive_ci95_pct[1]}] |`,
    `| Active Tactile Exploration (GP-NBV) | **${mark(c.active_exploration.ok)}** | ${c.active_exploration.touches} touches: Random ${c.active_exploration.random_mean_rmse_mm} mm -> GP-NBV ${c.active_exploration.gp_mean_rmse_mm} mm (${c.active_exploration.uncertainty_reduction_pct}% unc drop) |`,
    `| Short-Horizon World Model (MPC) | **${mark(c.worldmodel_mpc.ok)}** | ${c.worldmodel_mpc.latency_ms} ms delay: Open ${c.worldmodel_mpc.open_loop_pct}% / Reactive ${c.worldmodel_mpc.reactive_pct}% -> MPC ${c.worldmodel_mpc.mpc_pct}% (+${c.worldmodel_mpc.mean_lead_ms} ms lead) |`,
    `| Cross-Sensor Transfer & Recal | **${mark(c.cross_sensor_transfer.ok)}** | ${c.cross_sensor_transfer.sensors} sensors: Naive ${c.cross_sensor_transfer.naive_pct}% (MAE ${c.cross_sensor_transfer.naive_mae_N} N) -> Canonical ${c.cross_sensor_transfer.canonical_pct}% (MAE ${c.cross_sensor_transfer.canonical_mae_N} N) |`,
    `| Manipulation Lifecycle FSM | **${mark(c.lifecycle_fsm.ok)}** | ${c.lifecycle_fsm.scenarios} hazards: Open ${c.lifecycle_fsm.open_loop_pct}% / Reactive ${c.lifecycle_fsm.reactive_pct}% -> FSM ${c.lifecycle_fsm.fsm_pct}% (${c.lifecycle_fsm.midair_drops} drops, ${c.lifecycle_fsm.crushes} crushes, ${c.lifecycle_fsm.premature_release_blocks} release vetoes) |`,
    `| Unit Test Suite | **${mark(c.tests.ok)}** | ${c.tests.skipped ? 'skipped (--skip-tests)' : `${c.tests.passed} passed, ${c.tests.failed} failed`} |`,
    '',
    `**Overall**: ${r.ok ? 'READY FOR LOCAL RELEASE REVIEW' : 'BLOCKED'}`,
    `> ${r.note}`
  ].join('\n');
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const report = runReleaseCheck({ skipTests: args.includes('--skip-tests') });
  if (args.includes('--json')) console.log(JSON.stringify(report, null, 2));
  else console.log(formatMarkdown(report));
  if (!report.ok) process.exitCode = 1;
}

module.exports = { runReleaseCheck, formatMarkdown };
