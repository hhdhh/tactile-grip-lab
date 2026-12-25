'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Compliance = require('../src/compliance');

test('ComplianceAnalyzer classifies soft strawberry vs stiff aluminum can and eggshell (with & without displacement)', () => {
  // 1. Strawberry (soft compliant) — even WITHOUT compression_mm encoder!
  const softOnly = new Compliance.ComplianceAnalyzer();
  let lastSoft;
  for (let i = 0; i < 14; i++) {
    const comp = 0.4 + i * 0.28;
    const { frame } = Compliance.simulateTouchFrame('strawberry', i * 25, comp);
    lastSoft = softOnly.step(frame, null); // no compression_mm!
  }
  assert.equal(lastSoft.stiffness_N_mm, null, 'must never fabricate stiffness without displacement');
  assert.equal(lastSoft.material_class, 'SOFT_COMPLIANT');
  assert.ok(lastSoft.suggested_limit_Pa <= 42000, `soft object should tighten limit_Pa, got ${lastSoft.suggested_limit_Pa}`);

  // 2. Eggshell (high pressure slope brittle point-contact) — pure tactile
  const egg = new Compliance.ComplianceAnalyzer();
  let lastEgg;
  for (let i = 0; i < 8; i++) {
    const comp = 0.15 + i * 0.08; // before buckling at 0.90 mm
    const { frame } = Compliance.simulateTouchFrame('eggshell', i * 25, comp);
    lastEgg = egg.step(frame, null);
  }
  assert.equal(lastEgg.material_class, 'THIN_SHELL_OR_BRITTLE');
  assert.ok(lastEgg.pressure_slope_kPa_N >= 19.0, `expected high pressure slope, got ${lastEgg.pressure_slope_kPa_N}`);

  // 3. Aluminum can (stiff elastic) — with compression_mm
  const can = new Compliance.ComplianceAnalyzer();
  let lastCan;
  for (let i = 0; i < 12; i++) {
    const comp = 0.15 + i * 0.08;
    const { frame } = Compliance.simulateTouchFrame('aluminum_can', i * 25, comp);
    lastCan = can.step(frame, null, { compression_mm: comp });
  }
  assert.equal(lastCan.material_class, 'STIFF_ELASTIC');
  assert.ok(lastCan.stiffness_N_mm > 5.0 && lastCan.stiffness_N_mm < 7.0, `expected ~6 N/mm, got ${lastCan.stiffness_N_mm}`);
  assert.equal(lastCan.buckling_latched, false);
  assert.equal(lastCan.disclaimer, Compliance.DISCLAIMER);
});

test('ComplianceAnalyzer catches paper-cup buckling with encoder and latches stop_closing', () => {
  const analyzer = new Compliance.ComplianceAnalyzer({ base_limit_Pa: 120000, base_limit_N: 8.0 });
  let preBuckle = null, postBuckle = null;
  for (let i = 0; i < 24; i++) {
    const comp = 0.4 + i * 0.16; // crosses buckle_mm = 2.8 at i=16
    const { frame, ground_truth } = Compliance.simulateTouchFrame('paper_cup', i * 25, comp);
    const out = analyzer.step(frame, null, { compression_mm: comp });
    if (!ground_truth.buckled) preBuckle = out;
    else if (!postBuckle && out.buckling_latched) postBuckle = out;
  }
  assert.equal(preBuckle.buckling_latched, false);
  assert.ok(postBuckle !== null, 'must detect paper cup buckling');
  assert.equal(postBuckle.material_class, 'YIELD_OR_BUCKLING_CANDIDATE');
  assert.equal(postBuckle.stop_closing, true);
  assert.ok(['NEGATIVE_STIFFNESS_DIP', 'STIFFNESS_COLLAPSE', 'AREA_SURGE_PRESSURE_DROP'].includes(postBuckle.buckling_reason));
  assert.ok(postBuckle.suggested_limit_N < 8.0, 'buckling must strictly tighten suggested_limit_N');
});

test('ComplianceAnalyzer catches paper-cup buckling WITHOUT displacement encoder via area-surge + pressure-drop', () => {
  const analyzer = new Compliance.ComplianceAnalyzer();
  let detected = null;
  for (let i = 0; i < 24; i++) {
    const comp = 0.4 + i * 0.18;
    const { frame } = Compliance.simulateTouchFrame('paper_cup', i * 25, comp);
    const out = analyzer.step(frame, null); // purely tactile!
    if (out.buckling_latched && !detected) detected = out;
  }
  assert.ok(detected !== null, 'encoder-free detector must catch crease/buckling surge');
  assert.equal(detected.buckling_reason, 'AREA_SURGE_PRESSURE_DROP');
  assert.equal(detected.stop_closing, true);
});

test('unknown object archetype is rejected cleanly', () => {
  assert.throws(() => Compliance.getObject('glass_vase'), /UNKNOWN_OBJECT/);
  assert.equal(Compliance.listObjects().length, 4);
});
