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

  const out = Semantic.tokenizeStep({
    ...run.steps[3],
    bimanual: bSnap,
    texture: tex,
    health: { status: 'HEALTHY', health_score: 98 },
    visuotactile: { status: 'TACTILE_DOMINANT_OCCLUDED', tactile_weight: 0.99 },
    assembly: { phase: 'SEATED', jam_ratio: 0.24 },
    estimator: { status: 'LOW_FRICTION_ALERT', mu_safe: 0.18 },
    cable: { state: 'SNAG_STOP', tension_N: 4.8 },
    shield: { status: 'VETOED', reasons: ['BUCKLING_LATCHED'] },
    thermal: { material_bracket: 'CERAMIC_GLASS', effusivity_hat: 1500, finger_temp_C: 25.9 },
    exploration: { next_best_touch: { angle_deg: 180 }, uncertainty_reduction_pct: 91.6 },
    worldmodel: { status: 'PREDICTIVE_SLIP_IMMINENT', tts_ms: 85 },
    transfer: { status: 'ELASTOMER_AGING_WARN', gain_factor: 1.22 },
    lifecycle: { phase: 'LIFT_HOLD', can_release: false, veto_event: 'PREMATURE_RELEASE_BLOCKED' }
  });
  assert.ok(out.tokens.includes('<STATE:BLOCK>'));
  assert.ok(out.tokens.includes('<RISK:HALT_ADVICE>'));
  assert.ok(out.tokens.includes('<HANDOVER:HANDOVER_ABORT_HOLD>'));
  assert.ok(out.tokens.some(t => t.startsWith('<TEX:PERIODIC_TEXTURE')));
  assert.ok(out.tokens.includes('<HEALTH:HEALTHY_98>'));
  assert.ok(out.tokens.includes('<VT:TACTILE_DOMINANT_OCCLUDED_W99>'));
  assert.ok(out.tokens.includes('<ASM:SEATED_J0.24>'));
  assert.ok(out.tokens.includes('<EST_MU:0.18_LOW_FRICTION_ALERT>'));
  assert.ok(out.tokens.includes('<CABLE:SNAG_STOP_T4.8N>'));
  assert.ok(out.tokens.includes('<SHIELD:VETOED>'));
  assert.ok(out.tokens.includes('<THERM:CERAMIC_GLASS_E1500>'));
  assert.ok(out.tokens.includes('<EXPLORE:NBV_180deg_U92%>'));
  assert.ok(out.tokens.includes('<PRED:PREDICTIVE_SLIP_IMMINENT_TTS85ms>'));
  assert.ok(out.tokens.includes('<XFER:ELASTOMER_AGING_WARN_G1.22>'));
  assert.ok(out.tokens.includes('<PHASE:LIFT_HOLD_REL_LOCK>'));
  assert.ok(out.tokens.includes('<VETO:PREMATURE_RELEASE_BLOCKED>'));
  assert.ok(out.summary_zh.includes('空建议不代表松手') && out.summary_zh.includes('线缆随动') && out.summary_zh.includes('安全护盾 VETOED') && out.summary_zh.includes('热触觉 CERAMIC_GLASS') && out.summary_zh.includes('主动触探建议 180°') && out.summary_zh.includes('短视界预测 PREDICTIVE_SLIP_IMMINENT') && out.summary_zh.includes('跨传感器再标定 ELASTOMER_AGING_WARN') && out.summary_zh.includes('全周期相态 LIFT_HOLD'));
  assert.ok(out.summary_en.includes('null advice never means release') && out.summary_en.includes('cable=SNAG_STOP') && out.summary_en.includes('shield=VETOED') && out.summary_en.includes('thermal=CERAMIC_GLASS') && out.summary_en.includes('explore_nbv=180deg') && out.summary_en.includes('worldmodel=PREDICTIVE_SLIP_IMMINENT(tts=85ms)') && out.summary_en.includes('transfer=ELASTOMER_AGING_WARN(gain=1.22)') && out.summary_en.includes('lifecycle=LIFT_HOLD(can_release=false,veto=PREMATURE_RELEASE_BLOCKED)'));
  assert.equal(out.disclaimer, Semantic.DISCLAIMER);
});
