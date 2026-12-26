'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Transfer = require('../src/transfer');
const { formatMarkdown, formatLatex, buildHtmlReport } = require('../tools/transfer-bench');

test('projectPadToCanonical conserves total normal force to <1e-9 N across arbitrary resolutions', () => {
  for (const id of ['optical_16x24', 'uskin_4x4', 'sparse_3x3_gain']) {
    const synth = Transfer.synthesizePhysicalLoad(id, { true_normal_N: 4.2, apply_imperfections: false });
    const proj = Transfer.projectPadToCanonical(synth.loaded_pad, { rows: 12, cols: 12, pitch_mm: 2.5 });
    assert.ok(proj.force_conservation_error_N < 1e-9, `${id} force conservation error ${proj.force_conservation_error_N}`);
    assert.ok(Math.abs(proj.canonical_normal_N - 4.2) < 1e-9);
    assert.ok(proj.cop_shift_mm < 1.5, `${id} CoP shift ${proj.cop_shift_mm} mm`);
  }
});

test('OnlineRecalibrator removes baseline drift & gain aging, refuses zeroing under contact, and fails closed on extreme gain fault', () => {
  const synth = Transfer.synthesizePhysicalLoad('fsr_6x8_aged', { true_normal_N: 4.2 });
  const recal = new Transfer.OnlineRecalibrator();

  // Must refuse zeroing when a loaded contact pad is mistakenly passed as unloaded!
  const badZero = recal.observeUnloaded(synth.loaded_pad);
  assert.equal(badZero.accepted, false);
  assert.equal(badZero.reject_reason, 'CONTACT_DETECTED_REFUSE_ZERO');

  // Proper unloaded + reference-load recalibration
  const okZero = recal.observeUnloaded(synth.unloaded_pad);
  assert.equal(okZero.accepted, true);
  const ref = Transfer.synthesizePhysicalLoad('fsr_6x8_aged', { true_normal_N: 3.0 });
  const snap = recal.observeReferenceLoad(ref.loaded_pad, 3.0);
  assert.equal(snap.status, 'ELASTOMER_AGING_WARN');
  assert.ok(Math.abs(snap.gain_factor - (1 / 0.82)) < 0.01);

  const comp = recal.apply(synth.loaded_pad);
  assert.equal(comp.valid, true);
  assert.ok(Math.abs(Transfer.padSummary(comp.pad).normal_N - 4.2) < 1e-6);

  // Extreme gain shift (broken hardware: 5x discrepancy) -> fail-closed RECALIBRATION_FAULT
  const broken = recal.observeReferenceLoad(ref.loaded_pad, 15.0);
  assert.equal(broken.status, 'RECALIBRATION_FAULT');
  assert.equal(broken.fault, 'GAIN_OUT_OF_SAFE_BOUNDS');
  const blocked = recal.apply(synth.loaded_pad);
  assert.equal(blocked.valid, false);
  assert.equal(blocked.pad, null);
});

test('Cross-sensor transfer benchmark achieves 100% agreement across 4 heterogeneous sensors and emits zero-script SVG & LaTeX', () => {
  const rep = Transfer.runTransferBenchmark();
  assert.equal(rep.total_sensors, 4);
  assert.equal(rep.summary.physical_canonical_transfer.agreement_pct, 100);
  assert.ok(rep.summary.physical_canonical_transfer.mean_force_mae_N < 1e-4);
  assert.ok(rep.summary.naive_transfer.agreement_pct < 100);
  assert.ok(rep.summary.naive_transfer.mean_force_mae_N > 0.5);
  assert.equal(rep.disclaimer, Transfer.DISCLAIMER);

  const md = formatMarkdown(rep);
  assert.ok(md.includes('Canonical + Recalibrator'));
  const tex = formatLatex(rep);
  assert.ok(tex.includes('\\begin{table}') && tex.includes('Canonical + Recal'));
  const html = buildHtmlReport(rep);
  assert.ok(html.includes("default-src 'none'") && !html.includes('<script') && html.includes('<svg'));
});
