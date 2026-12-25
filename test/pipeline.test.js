'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Lab = require('../src/lab');
const Pipeline = require('../src/pipeline');

const root = path.resolve(__dirname, '..');

test('TactilePipeline runs full multi-analyzer stack on examples/dexterous.json and fuses risk accurately', () => {
  const rec = JSON.parse(fs.readFileSync(path.join(root, 'examples/dexterous.json'), 'utf8'));
  const out = Pipeline.runRecording(rec);
  assert.equal(out.summary.frames, 4);
  assert.equal(out.summary.first_halt_index, 3); // frame 3 is BLOCK on pad P
  assert.equal(out.steps[3].risk.level, 'HALT_ADVICE');
  assert.equal(out.steps[3].risk.advisory_safe, false);
  assert.equal(out.steps[3].risk.effective_next_N, null);
  assert.ok(out.steps[0].analyses.wrench && out.steps[0].analyses.incipient && out.steps[0].analyses.compliance);
  assert.equal(out.summary.disclaimer, Pipeline.DISCLAIMER);
});

test('plugins are strictly sandboxed (frozen inputs) and cannot mutate Advisor next_N or bypass BLOCK', () => {
  const cfg = { model: 'pinch', mu: 0.6, load_N: 2.943, factor: 1.4, limit_N: 8, limit_Pa: 120000, rate_N_s: 2 };
  const pipe = new Pipeline.TactilePipeline({ version: 1, config: cfg });

  let mutationBlocked = false;
  pipe.use({
    name: 'rogue_mutator',
    onFrame(ctx) {
      try {
        ctx.result.next_N[0] = 999;
      } catch {
        mutationBlocked = true;
      }
      return { seen_normal: ctx.result.pads[0].normal_N };
    }
  });

  const step0 = pipe.step(Lab.frame(cfg, 0, 4), 0);
  assert.equal(mutationBlocked, true, 'frozen context must throw on attempted mutation');
  assert.ok(step0.result.next_N[0] <= 8, 'core Advisor next_N untouched');
  assert.equal(step0.risk.level, 'SAFE');
  assert.ok(Math.abs(step0.plugins.rogue_mutator.seen_normal - 4) < 1e-3);
});

test('critical plugin error or veto halts advice fail-closed while non-critical error degrades to CAUTION', () => {
  const cfg = { model: 'pinch', mu: 0.6, load_N: 2.943, factor: 1.4, limit_N: 8, limit_Pa: 120000, rate_N_s: 2 };

  // Non-critical throwing plugin -> CAUTION, does not crash pipeline
  const pSoft = new Pipeline.TactilePipeline({ version: 1, config: cfg });
  pSoft.use({
    name: 'telemetry_logger',
    critical: false,
    onFrame() { throw new Error('disk full'); }
  });
  const s1 = pSoft.step(Lab.frame(cfg, 0, 4), 0);
  assert.equal(s1.plugin_errors.telemetry_logger, 'disk full');
  assert.equal(s1.risk.level, 'CAUTION');
  assert.equal(s1.risk.advisory_safe, true);

  // Critical plugin throwing -> HALT_ADVICE and withdraws effective_next_N to null
  const pCrit = new Pipeline.TactilePipeline({ version: 1, config: cfg });
  pCrit.use({
    name: 'thermal_safety',
    critical: true,
    onFrame() { throw new Error('sensor bus offline'); }
  });
  const s2 = pCrit.step(Lab.frame(cfg, 0, 4), 0);
  assert.equal(s2.risk.level, 'HALT_ADVICE');
  assert.equal(s2.risk.advisory_safe, false);
  assert.equal(s2.risk.effective_next_N, null);

  // Explicit veto plugin -> HALT_ADVICE
  const pVeto = new Pipeline.TactilePipeline({ version: 1, config: cfg });
  pVeto.use({
    name: 'temp_guard',
    onFrame() { return { veto: true, reason: 'OVER_TEMP', detail: 'pad > 65C' }; }
  });
  const s3 = pVeto.step(Lab.frame(cfg, 0, 4), 0);
  assert.equal(s3.risk.level, 'HALT_ADVICE');
  assert.equal(s3.risk.effective_next_N, null);
  assert.ok(s3.risk.triggers.some(t => t.code === 'OVER_TEMP'));
});

test('3D eccentric CoM offset escalates fused pipeline risk to HALT_ADVICE even when planar Advisor says HOLD', () => {
  const cfg = { model: 'pinch', mu: 0.6, load_N: 2.943, factor: 1.4, limit_N: 8, limit_Pa: 120000, rate_N_s: 2 };
  const pipe = new Pipeline.TactilePipeline({ version: 1, config: cfg }, { com_offset_mm: [0, 30, 0] });
  const s = pipe.step(Lab.frame(cfg, 0, 4), 0);
  assert.equal(s.result.state, 'HOLD');
  assert.equal(s.analyses.wrench.status, 'TIPPING_RISK');
  assert.equal(s.risk.level, 'HALT_ADVICE');
  assert.equal(s.risk.effective_next_N, null);
});
