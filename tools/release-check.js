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
  const arenaOk = arena.challenges.length === 8 && arena.leaderboard[0]?.id === 'full_stack_adaptive' && arena.leaderboard[0]?.score === 100;
  const stress = runStress(opts.stressFrames ?? 80);
  const shieldBench = Shield.runAdversarialBenchmark();
  const shieldOk = shieldBench.shielded.safety_compliance_pct === 100
    && shieldBench.shielded.drops === 0
    && shieldBench.shielded.overpressure_frames === 0
    && shieldBench.shielded.slew_violations === 0
    && shieldBench.shielded.veto_violations === 0
    && shieldBench.unshielded.safety_compliance_pct < 60;
  const tests = checkTests(opts.skipTests === true);

  const ok = audit.ok && sdk.ok && historical.ok && sweep.ok && arenaOk && stress.ok && shieldOk && tests.ok;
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
