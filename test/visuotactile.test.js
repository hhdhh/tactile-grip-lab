'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Lab = require('../src/lab');
const VisuoTactile = require('../src/visuotactile');

test('VisuoTactile fusion hands off authority during camera occlusion and cuts pose error > 5x', () => {
  const sim = new VisuoTactile.OcclusionSimulator({ mode: 'occlusion_blackout' });
  let visSum = 0, fusSum = 0, occCount = 0, maxTacW = 0;
  for (let i = 0; i < 110; i++) {
    const s = sim.step();
    if (s.vision.occluded) {
      occCount++;
      visSum += s.vision_err_mm;
      fusSum += s.fused_err_mm;
      maxTacW = Math.max(maxTacW, s.fused.tactile_weight);
      assert.equal(s.fused.status, 'TACTILE_DOMINANT_OCCLUDED');
    }
  }
  assert.ok(occCount > 30);
  const visMae = visSum / occCount, fusMae = fusSum / occCount;
  assert.ok(maxTacW > 0.98, `expected tactile dominance during occlusion, got ${maxTacW}`);
  assert.ok(fusMae < 1.0 && visMae > fusMae * 5, `expected fused MAE (${fusMae.toFixed(2)}) << vision MAE (${visMae.toFixed(2)})`);
});

test('VisuoTactile detects Mahalanobis VISION_TACTILE_CONFLICT and down-weights stale camera outlier', () => {
  const sim = new VisuoTactile.OcclusionSimulator({ mode: 'stale_vision_conflict' });
  let conflicts = 0, maxFusedErr = 0;
  for (let i = 0; i < 80; i++) {
    const s = sim.step();
    if (s.fused.conflict) {
      conflicts++;
      maxFusedErr = Math.max(maxFusedErr, s.fused_err_mm);
      assert.equal(s.fused.status, 'VISION_TACTILE_CONFLICT');
      assert.ok(s.fused.mahalanobis_d > 3.0);
    }
  }
  assert.ok(conflicts > 20, 'must detect stale camera conflict');
  assert.ok(maxFusedErr < 1.5, `robust gating must keep fused error low despite stale camera, got ${maxFusedErr}`);
});

test('extractTactilePose reads CoP from real Lab frames and fuse fails closed when both modalities are absent', () => {
  const cfg = { model: 'pinch', mu: 0.6, load_N: 2.943, factor: 1.4, limit_N: 8, limit_Pa: 120000, rate_N_s: 2 };
  const frame = Lab.frame(cfg, 0, 4.0);
  const pose = VisuoTactile.extractTactilePose(frame, null);
  assert.equal(pose.has_contact, true);
  assert.ok(Number.isFinite(pose.z_mm) && pose.sigma_z_mm < 1.5);

  const none = VisuoTactile.fuse(null, { has_contact: false });
  assert.equal(none.status, 'NO_OBSERVATION');
  assert.equal(none.z_mm, null);
  assert.equal(none.disclaimer, VisuoTactile.DISCLAIMER);
});
