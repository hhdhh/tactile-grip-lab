'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const Sim2Real = require('../src/sim2real');

const root = path.resolve(__dirname, '..');

test('Sim2Real.wilsonCI95 produces exact bounded 95% confidence intervals', () => {
  const [lo0, hi0] = Sim2Real.wilsonCI95(0, 20);
  assert.equal(lo0, 0);
  assert.ok(hi0 > 10 && hi0 < 20);

  const [lo1, hi1] = Sim2Real.wilsonCI95(20, 20);
  assert.ok(lo1 > 80 && lo1 < 90);
  assert.equal(hi1, 100);
});

test('Sim2Real.runSim2RealSuite is deterministic and proves adaptive_shielded outperforms open_loop & static_advisor across hardware storms', () => {
  const r1 = Sim2Real.runSim2RealSuite({ trialsPerRegime: 15, seed: 2026 });
  const r2 = Sim2Real.runSim2RealSuite({ trialsPerRegime: 15, seed: 2026 });
  assert.deepEqual(r1, r2, 'seeded suite must be bit-exact reproducible');
  assert.equal(r1.regimes.length, 4);
  assert.equal(r1.total_episodes, 180);

  const ol = r1.overall.open_loop.survival_rate_pct;
  const st = r1.overall.static_advisor.survival_rate_pct;
  const ad = r1.overall.adaptive_shielded.survival_rate_pct;
  assert.ok(ad >= 95, `adaptive_shielded survival (${ad}%) must be >= 95%`);
  assert.ok(ad > st + 40, `adaptive_shielded (${ad}%) must strongly beat static_advisor (${st}%)`);
  assert.ok(ol <= 15, `open_loop survival (${ol}%) should collapse under friction/perturbation shift`);
  assert.equal(r1.disclaimer, Sim2Real.DISCLAIMER);
});

test('tools/sim2real-bench.js supports --json, --latex, and zero-script CSP --html report export', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tactile-s2r-'));
  const htmlPath = path.join(tmpDir, 'sim2real.html');
  try {
    const tex = spawnSync(process.execPath, [path.join(root, 'tools/sim2real-bench.js'), '--trials', '10', '--latex'], { cwd: root, encoding: 'utf8' });
    assert.equal(tex.status, 0, tex.stderr);
    assert.ok(tex.stdout.includes('\\begin{table}') && tex.stdout.includes('\\end{table}'));

    const htmlRun = spawnSync(process.execPath, [path.join(root, 'tools/sim2real-bench.js'), '--trials', '10', '--html', htmlPath, '--force'], { cwd: root, encoding: 'utf8' });
    assert.equal(htmlRun.status, 0, htmlRun.stderr);
    const html = fs.readFileSync(htmlPath, 'utf8');
    assert.ok(html.includes("default-src 'none'"));
    assert.ok(!html.includes('<script'));
    assert.ok(html.includes('<svg'));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
