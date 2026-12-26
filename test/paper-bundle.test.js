'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { generatePaperBundle, DISCLAIMER } = require('../tools/paper-bundle');

test('paper-bundle exports 7 zero-script CSP SVG reports, consolidated LaTeX tables, and SHA-256 manifest', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tactile-paper-'));
  try {
    const res = generatePaperBundle(dir, { force: true, trials: 10, seed: 2026 });
    assert.equal(res.manifest.engines_count, 28);
    assert.equal(res.manifest.summary.arena_challenges, 13);
    assert.equal(res.manifest.summary.arena_top_score, 100);
    assert.equal(res.manifest.summary.shield_compliance_pct, 100);
    assert.equal(res.manifest.summary.worldmodel_mpc_pass_pct, 100);
    assert.equal(res.manifest.summary.transfer_agreement_pct, 100);
    assert.equal(res.manifest.summary.lifecycle_fsm_pass_pct, 100);
    assert.equal(res.manifest.disclaimer, DISCLAIMER);

    for (const htmlFile of ['showcase.html', 'benchmark-report.html', 'sim2real-report.html', 'explore-report.html', 'worldmodel-report.html', 'transfer-report.html', 'lifecycle-report.html']) {
      const content = fs.readFileSync(path.join(dir, htmlFile), 'utf8');
      assert.ok(content.includes("default-src 'none'"), `${htmlFile} missing strict CSP`);
      assert.ok(!content.includes('<script'), `${htmlFile} must be zero-script`);
      assert.ok(content.includes('<svg'), `${htmlFile} missing inline SVG`);
      assert.equal(res.manifest.artifacts[htmlFile].sha256.length, 64);
    }

    const tex = fs.readFileSync(path.join(dir, 'tables.tex'), 'utf8');
    assert.ok(tex.includes('Policy Arena') && tex.includes('Shielded VLA') && tex.includes('GP-NBV Active') && tex.includes('Predictive MPC') && tex.includes('Canonical + Recal') && tex.includes('Tactile Lifecycle FSM'));
    assert.ok(fs.existsSync(path.join(dir, 'manifest.json')));

    // Refuse overwrite without --force
    assert.throws(() => generatePaperBundle(dir, { force: false }), /Refusing to overwrite/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
