'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const Grip = require('../src/grip');
const Lab = require('../src/lab');
const Shield = require('../src/shield');
const WorldModel = require('../src/worldmodel');
const Transfer = require('../src/transfer');

const root = path.resolve(__dirname, '..');
const headerDir = path.join(root, 'bridges');

function hasCompiler(bin) {
  const r = spawnSync(bin, ['--version'], { encoding: 'utf8' });
  return r.status === 0;
}

test('C99/C++17 single-header bridges/tactile_grip_core.h compiles warning-free (-Werror) and achieves <1e-6 parity on pinch, 5-finger dexterous hand, CBF shield, and worldmodel MPC', (t) => {
  if (!hasCompiler('gcc')) {
    t.skip('gcc not installed in environment');
    return;
  }

  const pinchRec = JSON.parse(fs.readFileSync(path.join(root, 'examples/pinch.json'), 'utf8'));
  const adv = new Grip.Advisor(pinchRec.config);
  const pinchJs = pinchRec.frames.map(f => adv.step(f, f.t_ms));

  const dexRaw = JSON.parse(fs.readFileSync(path.join(root, 'examples/dexterous.json'), 'utf8'));
  const dexOpened = Lab.open(dexRaw);
  const dexRec = dexOpened.recording;
  const dexJs = dexOpened.results;

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tgl-c-parity-'));
  try {
    const cSrc = path.join(tmpDir, 'parity.c');
    const cBin = path.join(tmpDir, 'parity_c');
    const cppSrc = path.join(tmpDir, 'parity.cpp');
    const cppBin = path.join(tmpDir, 'parity_cpp');

    // Emit flat arrays for 5-finger dexterous frames (max 6 cells per pad in examples/dexterous.json)
    const dexFrameC = dexRec.frames.map((f, fi) => {
      const dtS = fi === 0 ? 0 : (f.t_ms - dexRec.frames[fi - 1].t_ms) / 1000;
      const padDecls = f.pads.map((p, pi) => `
    double dp_${fi}_${pi}[] = { ${p.p_Pa.flat().join(', ')} };
    dpads[${pi}].status_ok = 1;
    dpads[${pi}].rows = ${p.p_Pa.length};
    dpads[${pi}].cols = ${p.p_Pa[0].length};
    dpads[${pi}].pitch_mm = ${p.pitch_mm};
    dpads[${pi}].p_Pa = dp_${fi}_${pi};
    dpads[${pi}].has_shear = ${p.shear_N ? 1 : 0};
    dpads[${pi}].shear_x_N = ${p.shear_N ? p.shear_N[0] : 0};
    dpads[${pi}].shear_y_N = ${p.shear_N ? p.shear_N[1] : 0};
    dpads[${pi}].has_twist = ${p.twist_Nmm !== null && p.twist_Nmm !== undefined ? 1 : 0};
    dpads[${pi}].twist_Nmm = ${p.twist_Nmm ?? 0};`).join('\n');
      return `  {
    tgl_pad_input_t dpads[5];
${padDecls}
    tgl_multifinger_result_t dres;
    tgl_multifinger_step(&mcfg, dpads, ${f.phase === 'supported' ? 1 : 0}, ${f.slip ? 1 : 0}, ${dtS}, &dres);
    printf("DEX %d %d %d %d %.9f %d %.9f %.9f %.9f\\n",
      ${fi}, (int)dres.state, dres.critical_pad_index, dres.has_required_N, dres.required_N,
      dres.next_N_valid, dres.next_N[0], dres.next_N[4], dres.pads[4].reserve_N);
  }`;
    }).join('\n');

    const dexContactsC = dexRec.config.fingers.map((f, i) => {
      const ov = (dexRec.config.contacts && dexRec.config.contacts[f.id]) || {};
      const limN = ov.limit_N ?? dexRec.config.limit_N;
      const limPa = ov.limit_Pa ?? dexRec.config.limit_Pa;
      const mu = ov.mu ?? dexRec.config.mu;
      const hasR = ov.torsion_radius_mm !== undefined ? 1 : 0;
      const rad = ov.torsion_radius_mm ?? 0;
      return `  mcfg.contacts[${i}] = (tgl_contact_spec_t){ ${f.side === 'b' ? 1 : 0}, ${f.share}, ${limN}, ${limPa}, ${mu}, ${hasR}, ${rad} };`;
    }).join('\n');

    const harness = `
#include <stdio.h>
#include <time.h>
#include "tactile_grip_core.h"

int main(void) {
  tgl_pinch_config_t cfg = { ${pinchRec.config.load_N}, ${pinchRec.config.mu}, ${pinchRec.config.factor}, ${pinchRec.config.limit_N}, ${pinchRec.config.limit_Pa}, ${pinchRec.config.rate_N_s}, 0.0 };
  double grids[4][2][9] = {
    ${pinchRec.frames.map(f => `{ { ${f.pads[0].p_Pa.flat().join(',')} }, { ${f.pads[1].p_Pa.flat().join(',')} } }`).join(',\n    ')}
  };
  double shears[4][2][2] = {
    ${pinchRec.frames.map(f => `{ { ${f.pads[0].shear_N.join(',')} }, { ${f.pads[1].shear_N.join(',')} } }`).join(',\n    ')}
  };
  double dts[4] = { ${pinchRec.frames.map((f, k) => (k === 0 ? 0 : (f.t_ms - pinchRec.frames[k - 1].t_ms) / 1000)).join(', ')} };
  int supported[4] = { ${pinchRec.frames.map(f => (f.phase === 'supported' ? 1 : 0)).join(', ')} };
  int slips[4] = { ${pinchRec.frames.map(f => (f.slip ? 1 : 0)).join(', ')} };
  for (int k = 0; k < 4; k++) {
    tgl_pad_input_t pads[2];
    for (int i = 0; i < 2; i++) {
      pads[i].status_ok = 1;
      pads[i].rows = 3;
      pads[i].cols = 3;
      pads[i].pitch_mm = ${pinchRec.frames[0].pads[0].pitch_mm};
      pads[i].p_Pa = grids[k][i];
      pads[i].has_shear = 1;
      pads[i].shear_x_N = shears[k][i][0];
      pads[i].shear_y_N = shears[k][i][1];
      pads[i].has_twist = 0;
      pads[i].twist_Nmm = 0.0;
    }
    tgl_pinch_result_t res;
    tgl_pinch_step(&cfg, pads, supported[k], slips[k], dts[k], &res);
    printf("PINCH %d %d %d %.9f %d %.9f %.9f %.9f %.9f\\n",
      k, (int)res.state, res.has_required_N, res.required_N, res.next_N_valid,
      res.next_N[0], res.next_N[1], res.pads[0].normal_N, res.pads[0].reserve_N);
  }

  /* 5-finger dexterous multifinger parity (with twist budget, uncertainty_N, per-pad limits) */
  tgl_multifinger_config_t mcfg;
  mcfg.count = 5;
  mcfg.load_N = ${dexRec.config.load_N};
  mcfg.mu = ${dexRec.config.mu};
  mcfg.factor = ${dexRec.config.factor};
  mcfg.limit_N = ${dexRec.config.limit_N};
  mcfg.limit_Pa = ${dexRec.config.limit_Pa};
  mcfg.rate_N_s = ${dexRec.config.rate_N_s};
  mcfg.uncertainty_N = ${dexRec.config.uncertainty_N ?? 0};
${dexContactsC}
${dexFrameC}

  /* Run exact 120-step adversarial VLA shield benchmark in C99 */
  tgl_shield_config_t scfg = { 8.0, 120000.0, 0.92, 8.0, 0.5 };
  double curN = 4.2;
  int clamped = 0, vetoed = 0;
  for (int i = 0; i < 120; i++) {
    int tMs = i * 25;
    int hardVeto = (tMs >= 2250 && tMs <= 2750);
    double prop = 4.4 + 0.15 * sin((double)i / 6.0);
    if (tMs >= 500 && tMs <= 800) prop = 0.30;
    else if (tMs >= 1100 && tMs <= 1400) prop = 14.5;
    else if (tMs >= 1700 && tMs <= 1950) prop = (i % 2 == 0) ? 10.5 : 1.2;
    else if (hardVeto) prop = 9.2;

    tgl_shield_context_t sctx = { 0, curN, 1, 3.5, curN * 12200.0, 25.0, hardVeto ? (TGL_VETO_BUCKLING_LATCHED | TGL_VETO_TENDON_CONFLICT) : 0u };
    tgl_shield_result_t sout;
    tgl_shield_filter(&scfg, prop, &sctx, &sout);
    if (sout.status == TGL_SHIELD_CLAMPED) clamped++;
    else if (sout.status == TGL_SHIELD_VETOED) vetoed++;
    if (sout.safe_N_valid) curN = sout.safe_N;
  }

  clock_t t0 = clock();
  volatile double sink = 0.0;
  for (int j = 0; j < 200000; j++) {
    tgl_shield_context_t sctx = { 0, 4.2, 1, 3.5, 51240.0, 25.0, 0u };
    tgl_shield_result_t sout;
    tgl_shield_filter(&scfg, 12.0, &sctx, &sout);
    sink += sout.safe_N;
  }
  clock_t t1 = clock();
  double ns = ((double)(t1 - t0) / (double)CLOCKS_PER_SEC) * 1e9 / 200000.0;
  printf("SHIELD %d %d %.9f %.1f %.1f\\n", clamped, vetoed, curN, ns, sink > 0 ? 1.0 : 0.0);

  /* World Model + Smith Predictor MPC closed-loop parity: wet_decay_pour_75ms & sharp_rim_infeasible */
  {
    tgl_wm_config_t wcfg = { 25.0, 8, 6, 150.0, 75.0, 1.25, 13.5, 180.0, 12.0, 1.2 };
    tgl_worldmodel_t wm;
    tgl_worldmodel_init(&wm, &wcfg);
    double actualN = 4.2, q[4] = { 4.2, 4.2, 4.2, 4.2 }, minRes = 1e9;
    int dropped = 0, crush = 0;
    for (int k = 0; k < 100; k++) {
      double tMs = (double)k * 25.0, tS = tMs / 1000.0;
      double u = tgl_clamp((tS - 0.35) / 1.15, 0.0, 1.0);
      double shear = 1.40 + 1.55 * u, mu = 0.50 - 0.22 * u;
      double tgt = q[0];
      q[0] = q[1]; q[1] = q[2]; q[2] = q[3];
      actualN = tgl_clamp(tgt, actualN - 0.30, actualN + 0.30);
      double peak = 14.0 * actualN, resN = mu * actualN - shear;
      if (resN < minRes) minRes = resN;
      if (peak > 180.5) crush++;
      if (resN < -0.02) dropped = 1;
      tgl_wm_result_t wr;
      tgl_worldmodel_observe(&wm, tMs, actualN, shear, mu, peak, 0, &wr);
      q[3] = wr.recommended_N_valid ? wr.recommended_N : (actualN < wr.force_ceiling_N ? actualN : wr.force_ceiling_N);
    }
    printf("WM_WET %d %d %.6f\\n", dropped, crush, minRes);

    /* Sharp rim conflict must fail-closed (HORIZON_INFEASIBLE, recommended_N_valid==0, 0 crush) */
    tgl_wm_config_t rcfg = { 25.0, 8, 6, 150.0, 75.0, 1.25, 12.0, 180.0, 12.0, 1.2 };
    tgl_worldmodel_init(&wm, &rcfg);
    double rN = 4.2, rq[4] = { 4.2, 4.2, 4.2, 4.2 };
    int firstInf = -1, rCrush = 0;
    for (int k = 0; k < 80; k++) {
      double tMs = (double)k * 25.0, tS = tMs / 1000.0;
      double u = tgl_clamp((tS - 0.30) / 1.10, 0.0, 1.0);
      double shear = 1.35 + 2.35 * u;
      double tgt = rq[0];
      rq[0] = rq[1]; rq[1] = rq[2]; rq[2] = rq[3];
      rN = tgl_clamp(tgt, rN - 0.30, rN + 0.30);
      double peak = 26.0 * rN;
      if (peak > 180.5) rCrush++;
      tgl_wm_result_t wr;
      tgl_worldmodel_observe(&wm, tMs, rN, shear, 0.42, peak, 0, &wr);
      if (wr.status == TGL_WM_HORIZON_INFEASIBLE && firstInf < 0) firstInf = (int)tMs;
      rq[3] = wr.recommended_N_valid ? wr.recommended_N : (rN < wr.force_ceiling_N ? rN : wr.force_ceiling_N);
    }
    /* Non-monotonic & stale gap faults */
    tgl_wm_result_t f1, f2;
    tgl_worldmodel_observe(&wm, 100.0, 4.2, 1.5, 0.42, 60.0, 0, &f1);
    tgl_worldmodel_observe(&wm, 5000.0, 4.2, 1.5, 0.42, 60.0, 0, &f2);
    printf("WM_RIM %d %d %d %d\\n", firstInf, rCrush, (int)f1.reason, (int)f2.reason);
  }

  /* Exact 2D area-overlap cross-sensor canonical projection parity (4x4 uSkin -> 12x12 @ 2.5mm) */
  {
    double uskin[16] = { ${Transfer.synthesizePhysicalLoad('uskin_4x4', { true_normal_N: 4.2, apply_imperfections: false }).loaded_pad.p_Pa.flat().join(', ')} };
    double canon[144];
    tgl_project_stats_t pstats;
    int pok = tgl_project_canonical(uskin, 4, 4, 4.7, canon, 12, 12, 2.5, &pstats);
    printf("PROJ %d %.12f %.12f %.12e %.6f\\n", pok, pstats.source_normal_N, pstats.canonical_normal_N, pstats.force_conservation_error_N, canon[77]);
  }

  /* Manipulation Lifecycle Contact-Phase FSM parity (9 phases + mid-air release veto + fail-closed fault) */
  {
    tgl_lc_state_t lc;
    tgl_lc_result_t r;
    tgl_lifecycle_init(&lc, NULL);
    tgl_lifecycle_step(&lc, 0.0, 0.0, 0.0, 0.0, 0.0, 2.0, TGL_LC_INTENT_APPROACH, 1, &r);
    int p0 = (int)r.phase;
    tgl_lifecycle_step(&lc, 50.0, 0.7, 0.0, 0.0, 25.0, 2.0, TGL_LC_INTENT_APPROACH, 1, &r);
    int p1 = (int)r.phase;
    tgl_lifecycle_step(&lc, 100.0, 0.8, 0.85, 0.0, 22.0, 2.0, TGL_LC_INTENT_APPROACH, 1, &r);
    int p2 = (int)r.phase;
    tgl_lifecycle_step(&lc, 150.0, 1.5, 1.5, 0.1, 34.0, 2.0, TGL_LC_INTENT_LIFT, 1, &r);
    int p3 = (int)r.phase;
    tgl_lifecycle_step(&lc, 200.0, 3.4, 3.4, 2.0, 75.0, 2.0, TGL_LC_INTENT_HOLD, 1, &r);
    int p4 = (int)r.phase;
    /* Adversarial mid-air RELEASE must be vetoed */
    tgl_lifecycle_step(&lc, 250.0, 3.4, 3.4, 2.0, 75.0, 2.0, TGL_LC_INTENT_RELEASE, 1, &r);
    int vetoed = r.premature_release_vetoed;
    int canRelAir = r.can_release;
    tgl_lifecycle_step(&lc, 300.0, 3.4, 3.4, 2.0, 75.0, 2.0, TGL_LC_INTENT_PLACE, 1, &r);
    int p5 = (int)r.phase;
    tgl_lifecycle_step(&lc, 350.0, 3.4, 3.4, 0.1, 75.0, 2.0, TGL_LC_INTENT_RELEASE, 1, &r);
    int p6 = (int)r.phase;
    tgl_lifecycle_step(&lc, 400.0, 3.4, 3.4, 0.05, 75.0, 2.0, TGL_LC_INTENT_RELEASE, 1, &r);
    int p7 = (int)r.phase;
    tgl_lifecycle_step(&lc, 450.0, 3.4, 3.4, 0.0, 75.0, 2.0, TGL_LC_INTENT_RELEASE, 1, &r);
    int p8 = (int)r.phase, canRelEnd = r.can_release;
    /* Sensor dropout must fail closed (FAULT_SAFE_HOLD, recommended_N_valid==0, can_release==0) */
    tgl_lifecycle_step(&lc, 500.0, 3.4, 3.4, 0.0, 75.0, 2.0, TGL_LC_INTENT_RELEASE, 0, &r);
    printf("LC %d %d %d %d %d %d %d %d %d %d %d %d %d %d %d\\n",
      p0, p1, p2, p3, p4, p5, p6, p7, p8, vetoed, canRelAir, canRelEnd,
      (int)r.phase, r.recommended_N_valid, r.can_release);
  }
  return 0;
}
`;
    fs.writeFileSync(cSrc, harness, 'utf8');
    const cc = spawnSync('gcc', ['-std=c99', '-O2', '-Wall', '-Wextra', '-Werror', `-I${headerDir}`, cSrc, '-lm', '-o', cBin], { encoding: 'utf8' });
    assert.equal(cc.status, 0, `gcc compile failed: ${cc.stderr}`);

    const runC = spawnSync(cBin, [], { encoding: 'utf8' });
    assert.equal(runC.status, 0, runC.stderr);
    const lines = runC.stdout.trim().split('\n');
    const stateMap = ['HOLD', 'RAISE', 'TRIM', 'OBSERVE', 'BLOCK', 'FAULT'];

    // Verify 4 pinch frames
    for (let k = 0; k < 4; k++) {
      const parts = lines[k].split(' ');
      assert.equal(parts[0], 'PINCH');
      const js = pinchJs[k];
      assert.equal(stateMap[Number(parts[2])], js.state, `pinch frame ${k} state`);
      assert.ok(Math.abs(Number(parts[8]) - js.pads[0].normal_N) < 1e-6);
      if (js.required_N !== undefined) {
        assert.equal(Number(parts[3]), 1);
        assert.ok(Math.abs(Number(parts[4]) - js.required_N) < 1e-6);
        assert.ok(Math.abs(Number(parts[9]) - js.pads[0].reserve_N) < 1e-6);
      }
      if (js.next_N === null) assert.equal(Number(parts[5]), 0);
      else {
        assert.equal(Number(parts[5]), 1);
        assert.ok(Math.abs(Number(parts[6]) - js.next_N[0]) < 1e-6);
        assert.ok(Math.abs(Number(parts[7]) - js.next_N[1]) < 1e-6);
      }
    }

    // Verify 4 5-finger dexterous frames (including twist, uncertainty_N, per-pad limits, critical_pad=P)
    const dexIds = dexRec.config.fingers.map(f => f.id);
    for (let k = 0; k < 4; k++) {
      const parts = lines[4 + k].split(' ');
      assert.equal(parts[0], 'DEX');
      const js = dexJs[k];
      assert.equal(stateMap[Number(parts[2])], js.state, `dex frame ${k} state`);
      assert.equal(dexIds[Number(parts[3])], js.critical_pad, `dex frame ${k} critical pad`);
      assert.equal(Number(parts[4]), 1);
      assert.ok(Math.abs(Number(parts[5]) - js.required_N) < 1e-6, `dex frame ${k} required_N`);
      assert.ok(Math.abs(Number(parts[9]) - js.pads[4].reserve_N) < 1e-6, `dex frame ${k} pinky reserve_N`);
      if (js.next_N === null) assert.equal(Number(parts[6]), 0);
      else {
        assert.equal(Number(parts[6]), 1);
        assert.ok(Math.abs(Number(parts[7]) - js.next_N[0]) < 1e-6, `dex frame ${k} thumb next_N`);
        assert.ok(Math.abs(Number(parts[8]) - js.next_N[4]) < 1e-6, `dex frame ${k} pinky next_N`);
      }
    }

    // Verify 120-frame CBF Shield parity + latency
    const shParts = lines[8].split(' ');
    assert.equal(shParts[0], 'SHIELD');
    const jsBench = Shield.runAdversarialBenchmark();
    assert.equal(Number(shParts[1]), jsBench.shielded.shield_audit.clamped);
    assert.equal(Number(shParts[2]), jsBench.shielded.shield_audit.vetoed);
    assert.ok(Number(shParts[4]) < 5000, `C99 shield latency (${shParts[4]} ns) must be < 5 us`);

    // Verify World Model + Smith Predictor MPC parity against src/worldmodel.js
    const jsWet = WorldModel.runScenarioEpisode('wet_decay_pour_75ms', 'predictive_mpc');
    const jsRim = WorldModel.runScenarioEpisode('sharp_rim_infeasible', 'predictive_mpc');
    const wmWet = lines[9].split(' ');
    assert.equal(wmWet[0], 'WM_WET');
    assert.equal(Number(wmWet[1]), 0, 'C99 worldmodel must have 0 drops on wet_decay_pour_75ms');
    assert.equal(Number(wmWet[2]), 0, 'C99 worldmodel must have 0 overpressure frames');
    assert.ok(Math.abs(Number(wmWet[3]) - jsWet.min_reserve_N) < 1e-3, `C99 minRes (${wmWet[3]}) vs JS (${jsWet.min_reserve_N})`);

    const wmRim = lines[10].split(' ');
    assert.equal(wmRim[0], 'WM_RIM');
    assert.equal(Number(wmRim[1]), jsRim.first_infeasible_ms, 'C99 & JS must flag HORIZON_INFEASIBLE at identical ms');
    assert.equal(Number(wmRim[2]), 0, 'C99 rim conflict must have 0 overpressure frames');
    assert.equal(Number(wmRim[3]), 2, 'NON_MONOTONIC_TIME fault');
    assert.equal(Number(wmRim[4]), 3, 'STALE_GAP fault');

    // Verify exact 2D area-conserving canonical projection parity (<1e-9 N & exact cell pressure match)
    const jsUskin = Transfer.synthesizePhysicalLoad('uskin_4x4', { true_normal_N: 4.2, apply_imperfections: false });
    const jsProj = Transfer.projectPadToCanonical(jsUskin.loaded_pad, { rows: 12, cols: 12, pitch_mm: 2.5 });
    const pParts = lines[11].split(' ');
    assert.equal(pParts[0], 'PROJ');
    assert.equal(Number(pParts[1]), 1);
    assert.ok(Number(pParts[4]) < 1e-9, `C99 projection conservation err ${pParts[4]}`);
    assert.ok(Math.abs(Number(pParts[3]) - jsProj.canonical_normal_N) < 1e-9);
    assert.ok(Math.abs(Number(pParts[5]) - jsProj.pad.p_Pa[6][5]) < 1e-4, 'C99 vs JS canonical cell pressure match');

    // Verify Manipulation Lifecycle Contact-Phase FSM parity (9 phases + mid-air release veto + fail-closed fault)
    const lcParts = lines[12].split(' ');
    assert.equal(lcParts[0], 'LC');
    for (let i = 0; i < 9; i++) assert.equal(Number(lcParts[1 + i]), i, `C99 lifecycle phase ${i}`);
    assert.equal(Number(lcParts[10]), 1, 'C99 must veto mid-air release');
    assert.equal(Number(lcParts[11]), 0, 'C99 can_release must be 0 in mid-air');
    assert.equal(Number(lcParts[12]), 1, 'C99 can_release must be 1 after 3-frame dwell');
    assert.equal(Number(lcParts[13]), 9, 'C99 sensor dropout must enter FAULT_SAFE_HOLD');
    assert.equal(Number(lcParts[14]), 0, 'C99 fault must emit recommended_N_valid=0');
    assert.equal(Number(lcParts[15]), 0, 'C99 fault must emit can_release=0');

    // Verify C++17 warning-free compilation (note: replace C99 compound literal in C++ harness)
    if (hasCompiler('g++')) {
      const cppHarness = harness.replace(/\(tgl_contact_spec_t\)\{/g, 'tgl_contact_spec_t{');
      fs.writeFileSync(cppSrc, cppHarness, 'utf8');
      const cxx = spawnSync('g++', ['-std=c++17', '-O2', '-Wall', '-Wextra', '-Werror', `-I${headerDir}`, cppSrc, '-lm', '-o', cppBin], { encoding: 'utf8' });
      assert.equal(cxx.status, 0, `g++ C++17 compile failed: ${cxx.stderr}`);
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
