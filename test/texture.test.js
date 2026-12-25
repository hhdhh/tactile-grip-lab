'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Texture = require('../src/texture');

test('Texture spectral analyzer separates smooth static, periodic ribbed texture, broadband rough and micro-slip chatter', () => {
  const smooth = Texture.analyzeWindow(Texture.synthesizeSignal('smooth', 32, 40), 40);
  const ribbed = Texture.analyzeWindow(Texture.synthesizeSignal('ribbed', 32, 40), 40);
  const slip = Texture.analyzeWindow(Texture.synthesizeSignal('micro_slip', 32, 40), 40);
  const rough = Texture.analyzeWindow(Texture.synthesizeSignal('rough', 32, 40), 40);

  assert.equal(smooth.signature, 'SMOOTH_STATIC');
  assert.equal(ribbed.signature, 'PERIODIC_TEXTURE');
  assert.ok(Math.abs(ribbed.dominant_freq_Hz - 6.25) < 1.5, `expected ~6.25 Hz dominant pitch, got ${ribbed.dominant_freq_Hz}`);
  assert.ok(ribbed.spectral_flatness < 0.25);

  assert.equal(slip.signature, 'MICRO_SLIP_CHATTER');
  assert.ok(slip.high_freq_ratio > 0.5, `expected high freq energy > 0.5, got ${slip.high_freq_ratio}`);

  assert.equal(rough.signature, 'BROADBAND_ROUGH');
  assert.ok(rough.spectral_flatness > ribbed.spectral_flatness);
  assert.equal(rough.disclaimer, Texture.DISCLAIMER);
});

test('TextureAnalyzer warms up cleanly and outputs rolling spectrum once window fills', () => {
  const ta = new Texture.TextureAnalyzer({ sampleRateHz: 40, windowSize: 16 });
  const sig = Texture.synthesizeSignal('ribbed', 20, 40);
  const early = ta.push(sig[0]);
  assert.equal(early.ready, false);
  assert.equal(early.signature, 'WARMING_UP');
  let last;
  for (let i = 1; i < sig.length; i++) last = ta.push(sig[i]);
  assert.equal(last.ready, true);
  assert.equal(last.signature, 'PERIODIC_TEXTURE');
  assert.equal(last.bins.length, 8);
});
