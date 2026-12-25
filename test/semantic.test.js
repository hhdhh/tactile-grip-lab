'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Pipeline = require('../src/pipeline');
const Semantic = require('../src/semantic');
const Bimanual = require('../src/bimanual');
const Texture = require('../src/texture');

const root = path.resolve(__dirname, '..');

test('Semantic.tokenizeStep produces grounded VLA tokens and bilingual summaries with safety disclaimers', () => {
  const rec = JSON.parse(fs.readFileSync(path.join(root, 'examples/dexterous.json'), 'utf8'));
  const run = Pipeline.runRecording(rec);
  const biman = new Bimanual.HandoverSimulator({ mode: 'receiver_slip_abort' });
  let bSnap;
  for (let i = 0; i < 70; i++) bSnap = biman.step();
  const tex = Texture.analyzeWindow(Texture.synthesizeSignal('ribbed', 32, 40), 40);

  const out = Semantic.tokenizeStep({ ...run.steps[3], bimanual: bSnap, texture: tex });
  assert.ok(out.tokens.includes('<STATE:BLOCK>'));
  assert.ok(out.tokens.includes('<RISK:HALT_ADVICE>'));
  assert.ok(out.tokens.includes('<HANDOVER:HANDOVER_ABORT_HOLD>'));
  assert.ok(out.tokens.some(t => t.startsWith('<TEX:PERIODIC_TEXTURE')));
  assert.ok(out.summary_zh.includes('空建议不代表松手'));
  assert.ok(out.summary_en.includes('null advice never means release'));
  assert.equal(out.disclaimer, Semantic.DISCLAIMER);
});
