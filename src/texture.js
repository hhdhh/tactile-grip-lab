// Zero-dependency tactile micro-vibration & surface texture spectral analyzer.
// Computes Hann-windowed DFT power spectrum on rolling pressure/shear ripple windows.
// DISCLAIMER: Spectral surface signature only — NOT material identity or ground-truth slip.
'use strict';
const Texture = (() => {
  const DISCLAIMER = 'spectral_surface_signature_not_material_identity';

  /**
   * Compute one-sided Hann-windowed power spectrum of a real time-series (DC stripped).
   */
  function analyzeWindow(samples, sampleRateHz = 40) {
    if (!Array.isArray(samples) || samples.length < 8) {
      throw new Error('WINDOW_TOO_SHORT');
    }
    if (!Number.isFinite(sampleRateHz) || sampleRateHz <= 0) {
      throw new Error('INVALID_SAMPLE_RATE');
    }
    const N = samples.length;
    const mean = samples.reduce((s, v) => s + v, 0) / N;
    const ac = samples.map(v => v - mean);
    const rms = Math.sqrt(ac.reduce((s, v) => s + v * v, 0) / N);

    // Hann window reduces spectral leakage across non-integer bin frequencies.
    let winEnergy = 0;
    const windowed = ac.map((v, n) => {
      const w = 0.5 * (1 - Math.cos((2 * Math.PI * n) / (N - 1)));
      winEnergy += w * w;
      return v * w;
    });

    const half = Math.floor(N / 2);
    const bins = [];
    let totalPower = 0;
    let centroidNum = 0;
    let logPowerSum = 0;
    let highFreqPower = 0;
    let peakBin = { freq_Hz: 0, power: -1, mag_kPa: 0 };
    const nyquist = sampleRateHz / 2;
    const highCutoff = 0.50 * nyquist;

    for (let k = 1; k <= half; k++) {
      let re = 0, im = 0;
      const base = (-2 * Math.PI * k) / N;
      for (let n = 0; n < N; n++) {
        const ang = base * n;
        re += windowed[n] * Math.cos(ang);
        im += windowed[n] * Math.sin(ang);
      }
      const power = (re * re + im * im) / Math.max(1e-12, winEnergy * N);
      const mag = Math.sqrt(power);
      const freq = (k * sampleRateHz) / N;
      const bin = {
        freq_Hz: Number(freq.toFixed(2)),
        power: Number(power.toFixed(6)),
        mag_kPa: Number(mag.toFixed(4))
      };
      bins.push(bin);
      totalPower += power;
      centroidNum += freq * power;
      logPowerSum += Math.log(power + 1e-12);
      if (freq >= highCutoff) highFreqPower += power;
      if (power > peakBin.power) peakBin = bin;
    }

    const arithMean = totalPower / Math.max(1, bins.length);
    const geomMean = Math.exp(logPowerSum / Math.max(1, bins.length));
    const flatness = arithMean > 1e-10 ? Math.min(1, geomMean / arithMean) : 0;
    const centroid = totalPower > 1e-10 ? centroidNum / totalPower : 0;
    const highRatio = totalPower > 1e-10 ? highFreqPower / totalPower : 0;

    let signature = 'SMOOTH_STATIC';
    if (rms < 0.22) {
      signature = 'SMOOTH_STATIC';
    } else if (highRatio >= 0.62 && rms >= 0.32) {
      signature = 'MICRO_SLIP_CHATTER';
    } else if (flatness <= 0.28) {
      signature = 'PERIODIC_TEXTURE';
    } else {
      signature = 'BROADBAND_ROUGH';
    }

    return {
      ready: true,
      sample_rate_Hz: sampleRateHz,
      window_size: N,
      rms_ripple_kPa: Number(rms.toFixed(3)),
      dominant_freq_Hz: peakBin.freq_Hz,
      spectral_centroid_Hz: Number(centroid.toFixed(2)),
      spectral_flatness: Number(flatness.toFixed(3)),
      high_freq_ratio: Number(highRatio.toFixed(3)),
      signature,
      bins,
      disclaimer: DISCLAIMER
    };
  }

  /**
   * Deterministic synthetic tactile ripple generator for testing & UI visualization.
   */
  function synthesizeSignal(kind, count = 32, sampleRateHz = 40, baseKpa = 28) {
    const out = [];
    // Deterministic PRNG (Mulberry32) so tests & browser rendering are 100% reproducible.
    let seed = 0x51a7c3d9;
    const rand = () => {
      seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296 - 0.5;
    };

    for (let i = 0; i < count; i++) {
      const t = i / sampleRateHz;
      let ripple = 0;
      if (kind === 'smooth') {
        ripple = 0.06 * Math.sin(2 * Math.PI * 1.2 * t);
      } else if (kind === 'ribbed') {
        // Periodic corrugated surface ridge excitation at 6.25 Hz
        ripple = 2.4 * Math.sin(2 * Math.PI * 6.25 * t) + 0.35 * Math.sin(2 * Math.PI * 12.5 * t);
      } else if (kind === 'micro_slip') {
        // High-frequency stick-slip chatter bursts near Nyquist (9–18 Hz at 40 Hz fs)
        ripple = 1.9 * Math.sin(2 * Math.PI * 13.75 * t) + 1.4 * Math.sin(2 * Math.PI * 16.25 * t) + 1.8 * rand();
      } else if (kind === 'rough') {
        // Broadband low-to-mid stochastic roughness (sandpaper / fabric)
        ripple = 3.6 * rand() + 1.1 * Math.sin(2 * Math.PI * 3.5 * t) + 0.9 * Math.sin(2 * Math.PI * 5.0 * t);
      } else {
        throw new Error(`UNKNOWN_TEXTURE_KIND:${kind}`);
      }
      out.push(Number((baseKpa + ripple).toFixed(4)));
    }
    return out;
  }

  class TextureAnalyzer {
    constructor(opts = {}) {
      this.sampleRateHz = opts.sampleRateHz ?? 40;
      this.windowSize = opts.windowSize ?? 32;
      this.reset();
    }

    reset() {
      this.buf = [];
    }

    push(peakKpa) {
      this.buf.push(Number(peakKpa));
      if (this.buf.length > this.windowSize) this.buf.shift();
      if (this.buf.length < this.windowSize) {
        return {
          ready: false,
          samples: this.buf.length,
          window_size: this.windowSize,
          signature: 'WARMING_UP',
          rms_ripple_kPa: 0,
          dominant_freq_Hz: 0,
          spectral_centroid_Hz: 0,
          spectral_flatness: 0,
          high_freq_ratio: 0,
          bins: [],
          disclaimer: DISCLAIMER
        };
      }
      return analyzeWindow(this.buf, this.sampleRateHz);
    }
  }

  return { analyzeWindow, synthesizeSignal, TextureAnalyzer, DISCLAIMER };
})();
if (typeof module !== 'undefined') module.exports = Texture;
