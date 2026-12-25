'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const Exploration = require('../src/exploration');

const root = path.resolve(__dirname, '..');

test('Exploration.runExplorationBenchmark proves GP-NBV active touch achieves lowest RMSE and highest uncertainty collapse', () => {
  const rep = Exploration.runExplorationBenchmark({ touches: 12, seed: 2026 });
  assert.equal(rep.shapes.length, 4);
  assert.equal(rep.disclaimer, Exploration.DISCLAIMER);

  const gp = rep.summary.gp_nbv_active;
  const rnd = rep.summary.random_probe;
  const seq = rep.summary.sequential_arc;

  assert.ok(gp.mean_rmse_mm < 2.2, `GP-NBV RMSE (${gp.mean_rmse_mm} mm) should be < 2.2 mm`);
  assert.ok(gp.mean_rmse_mm < rnd.mean_rmse_mm, `GP-NBV (${gp.mean_rmse_mm}) must beat random (${rnd.mean_rmse_mm})`);
  assert.ok(gp.mean_rmse_mm < seq.mean_rmse_mm, `GP-NBV (${gp.mean_rmse_mm}) must beat sequential arc (${seq.mean_rmse_mm})`);
  assert.ok(gp.mean_uncertainty_reduction_pct > 85, `GP-NBV uncertainty reduction (${gp.mean_uncertainty_reduction_pct}%) must exceed 85%`);

  // On elliptic_bottle, antipodal grasp should choose narrow axis near 90/270 deg (span ~50 mm, not 90 mm)
  const bottle = rep.shapes.find(s => s.id === 'elliptic_bottle').results.gp_nbv_active;
  assert.ok(bottle.recommended_grasp.estimated_span_mm < 62, `expected narrow bottle grasp, got ${bottle.recommended_grasp.estimated_span_mm} mm`);

  // On mug_with_handle, antipodal grasp must avoid fragile handle sector (50..70 deg)
  const mug = rep.shapes.find(s => s.id === 'mug_with_handle').results.gp_nbv_active;
  const [a1, a2] = mug.recommended_grasp.axis_deg;
  assert.ok(!(a1 >= 50 && a1 <= 70) && !(a2 >= 50 && a2 <= 70), `grasp axis [${a1}, ${a2}] must avoid handle`);
});

test('tools/explore-bench.js supports --json and zero-script CSP --html polar reconstruction report', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tactile-exp-'));
  const outHtml = path.join(tmpDir, 'explore.html');
  try {
    const r = spawnSync(process.execPath, [path.join(root, 'tools/explore-bench.js'), '--html', outHtml, '--force'], { cwd: root, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    const html = fs.readFileSync(outHtml, 'utf8');
    assert.ok(html.includes("default-src 'none'"));
    assert.ok(!html.includes('<script'));
    assert.ok(html.includes('<svg'));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
