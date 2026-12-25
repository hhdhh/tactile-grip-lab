'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const Grip = require('../src/grip');
const Shield = require('../src/shield');

const root = path.resolve(__dirname, '..');
const headerDir = path.join(root, 'bridges');

function hasCompiler(bin) {
  const r = spawnSync(bin, ['--version'], { encoding: 'utf8' });
  return r.status === 0;
}

test('C99/C++17 single-header bridges/tactile_grip_core.h compiles warning-free (-Werror) and achieves <1e-6 numerical parity with JS kernels', (t) => {
  if (!hasCompiler('gcc')) {
    t.skip('gcc not installed in environment');
    return;
  }

  const rec = JSON.parse(fs.readFileSync(path.join(root, 'examples/pinch.json'), 'utf8'));
  const adv = new Grip.Advisor(rec.config);
  const jsResults = rec.frames.map(f => adv.step(f, f.t_ms));

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tgl-c-parity-'));
  try {
    // Emit C99 parity + benchmark harness
    const cSrc = path.join(tmpDir, 'parity.c');
    const cBin = path.join(tmpDir, 'parity_c');
    const cppSrc = path.join(tmpDir, 'parity.cpp');
    const cppBin = path.join(tmpDir, 'parity_cpp');

    const harness = `
#include <stdio.h>
#include <time.h>
#include "tactile_grip_core.h"

int main(void) {
  tgl_pinch_config_t cfg = { ${rec.config.load_N}, ${rec.config.mu}, ${rec.config.factor}, ${rec.config.limit_N}, ${rec.config.limit_Pa}, ${rec.config.rate_N_s}, 0.0 };
  double grids[4][2][9] = {
    ${rec.frames.map(f => `{ { ${f.pads[0].p_Pa.flat().join(',')} }, { ${f.pads[1].p_Pa.flat().join(',')} } }`).join(',\n    ')}
  };
  double shears[4][2][2] = {
    ${rec.frames.map(f => `{ { ${f.pads[0].shear_N.join(',')} }, { ${f.pads[1].shear_N.join(',')} } }`).join(',\n    ')}
  };
  double dts[4] = { ${rec.frames.map((f, k) => (k === 0 ? 0 : (f.t_ms - rec.frames[k - 1].t_ms) / 1000)).join(', ')} };
  int supported[4] = { ${rec.frames.map(f => (f.phase === 'supported' ? 1 : 0)).join(', ')} };
  int slips[4] = { ${rec.frames.map(f => (f.slip ? 1 : 0)).join(', ')} };
  for (int k = 0; k < 4; k++) {
    tgl_pad_input_t pads[2];
    for (int i = 0; i < 2; i++) {
      pads[i].status_ok = 1;
      pads[i].rows = 3;
      pads[i].cols = 3;
      pads[i].pitch_mm = ${rec.frames[0].pads[0].pitch_mm};
      pads[i].p_Pa = grids[k][i];
      pads[i].has_shear = 1;
      pads[i].shear_x_N = shears[k][i][0];
      pads[i].shear_y_N = shears[k][i][1];
    }
    tgl_pinch_result_t res;
    tgl_pinch_step(&cfg, pads, supported[k], slips[k], dts[k], &res);
    printf("PINCH %d %d %d %.9f %d %.9f %.9f %.9f %.9f\\n",
      k, (int)res.state, res.has_required_N, res.required_N, res.next_N_valid,
      res.next_N[0], res.next_N[1], res.pads[0].normal_N, res.pads[0].reserve_N);
  }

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

  /* Measure C99 micro-benchmark throughput (200000 shield calls, portable C99 clock()) */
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

    for (let k = 0; k < 4; k++) {
      const parts = lines[k].split(' ');
      const cState = stateMap[Number(parts[2])];
      const cHasReq = Number(parts[3]);
      const cReq = Number(parts[4]);
      const cNextValid = Number(parts[5]);
      const cNext0 = Number(parts[6]);
      const cNext1 = Number(parts[7]);
      const cNorm0 = Number(parts[8]);
      const cRes0 = Number(parts[9]);

      const js = jsResults[k];
      assert.equal(cState, js.state, `frame ${k} state mismatch`);
      assert.ok(Math.abs(cNorm0 - js.pads[0].normal_N) < 1e-6, `frame ${k} normal_N parity`);
      if (js.required_N !== undefined) {
        assert.equal(cHasReq, 1);
        assert.ok(Math.abs(cReq - js.required_N) < 1e-6, `frame ${k} required_N parity`);
        assert.ok(Math.abs(cRes0 - js.pads[0].reserve_N) < 1e-6, `frame ${k} reserve_N parity`);
      } else {
        assert.equal(cHasReq, 0);
      }
      if (js.next_N === null) {
        assert.equal(cNextValid, 0, `frame ${k} null next_N must map to next_N_valid=0`);
      } else {
        assert.equal(cNextValid, 1);
        assert.ok(Math.abs(cNext0 - js.next_N[0]) < 1e-6, `frame ${k} next_N[0] parity`);
        assert.ok(Math.abs(cNext1 - js.next_N[1]) < 1e-6, `frame ${k} next_N[1] parity`);
      }
    }

    const shParts = lines[4].split(' ');
    const jsBench = Shield.runAdversarialBenchmark();
    assert.equal(Number(shParts[1]), jsBench.shielded.shield_audit.clamped, 'C99 shield clamped count must match JS');
    assert.equal(Number(shParts[2]), jsBench.shielded.shield_audit.vetoed, 'C99 shield vetoed count must match JS');
    assert.ok(Number(shParts[4]) < 5000, `C99 shield latency (${shParts[4]} ns) must be < 5 us`);

    // Also verify clean C++17 header compilation when g++ is available
    if (hasCompiler('g++')) {
      fs.writeFileSync(cppSrc, harness, 'utf8');
      const cxx = spawnSync('g++', ['-std=c++17', '-O2', '-Wall', '-Wextra', '-Werror', `-I${headerDir}`, cppSrc, '-lm', '-o', cppBin], { encoding: 'utf8' });
      assert.equal(cxx.status, 0, `g++ C++17 compile failed: ${cxx.stderr}`);
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
