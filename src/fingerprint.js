// Tactile Grip Lab | MIT | Resolution- & Orientation-Agnostic Physical Tactile Fingerprint & 2D PCA.
// Compares spatial pressure geometry across heterogeneous sensors (e.g. 4x4 uSkin vs 24x16 optical).
// Similarity describes contact geometry only — NEVER object material or identity proof.
'use strict';
const Fingerprint = (() => {
  const FEATURE_NAMES = [
    'compactness', 'peak_sharpness', 'elongation', 'asymmetry', 'physical_radius',
    'ring_inner', 'ring_mid', 'ring_outer', 'ring_skirt', 'edge_share'
  ];

  // Extract a 10-D rotation- and resolution-invariant physical contact vector from one v1 pad.
  function extractPad(pad) {
    const grid = pad.p_Pa, d = pad.pitch_mm, h = grid.length, w = grid[0].length;
    let sum = 0, sq = 0, peak = 0, cx = 0, cy = 0, activeN = 0, activeSum = 0, edge = 0;
    for (let r = 0; r < h; r++) for (let c = 0; c < w; c++) {
      const p = grid[r][c];
      if (p <= 0) continue;
      const x = (c + 0.5) * d, y = (r + 0.5) * d;
      sum += p; sq += p * p; if (p > peak) peak = p;
      cx += x * p; cy += y * p;
      if (p >= 1000) { activeN++; activeSum += p; }
      if (r === 0 || c === 0 || r === h - 1 || c === w - 1) edge += p;
    }
    const normal_N = sum * d * d * 1e-6;
    if (normal_N < 0.05 || peak <= 0) return null;
    cx /= sum; cy /= sum;

    // Second moments in physical mm^2 (including within-cell variance d^2 / 12) + core centroid.
    const cellVar = (d * d) / 12;
    let vxx = 0, vyy = 0, vxy = 0, coreSum = 0, coreX = 0, coreY = 0;
    for (let r = 0; r < h; r++) for (let c = 0; c < w; c++) {
      const p = grid[r][c];
      if (p <= 0) continue;
      const dx = (c + 0.5) * d - cx, dy = (r + 0.5) * d - cy;
      vxx += p * dx * dx; vyy += p * dy * dy; vxy += p * dx * dy;
      const u = p / peak, wc = p * u * u;
      coreSum += wc; coreX += (c + 0.5) * d * wc; coreY += (r + 0.5) * d * wc;
    }
    vxx = vxx / sum + cellVar; vyy = vyy / sum + cellVar; vxy /= sum;
    const trace = vxx + vyy;
    const disc = Math.hypot(vxx - vyy, 2 * vxy);
    const l1 = Math.max(1e-9, 0.5 * (trace + disc));
    const l2 = Math.max(1e-9, 0.5 * (trace - disc));
    const rRms = Math.sqrt(trace);
    const effectiveMm2 = (sum * sum / sq) * d * d;

    // Bilinear sampler in physical mm coordinates (eliminates coarse even-grid CoP aliasing).
    const sampleAt = (px, py) => {
      const fc = px / d - 0.5, fr = py / d - 0.5;
      const c0 = Math.floor(fc), r0 = Math.floor(fr);
      const tc = fc - c0, tr = fr - r0;
      const at = (rr, cc) => (rr >= 0 && rr < h && cc >= 0 && cc < w) ? grid[rr][cc] : 0;
      return (1 - tr) * ((1 - tc) * at(r0, c0) + tc * at(r0, c0 + 1)) +
        tr * ((1 - tc) * at(r0 + 1, c0) + tc * at(r0 + 1, c0 + 1));
    };

    // Canonical 9x9 odd-centered physical patch over [-2.2*rRms, +2.2*rRms] around CoP.
    const Np = 9, win = Math.max(6, 2.2 * rRms);
    const patch = Array.from({length: Np}, () => Array(Np).fill(0));
    const rings = [0, 0, 0, 0];
    let pSum = 0;
    for (let pr = 0; pr < Np; pr++) for (let pc = 0; pc < Np; pc++) {
      const rx = ((pc / (Np - 1)) * 2 - 1) * win;
      const ry = ((pr / (Np - 1)) * 2 - 1) * win;
      const val = sampleAt(cx + rx, cy + ry);
      patch[pr][pc] = val; pSum += val;
      const distNorm = Math.hypot(rx, ry) / Math.max(1e-6, rRms);
      if (distNorm < 0.6) rings[0] += val;
      else if (distNorm < 1.15) rings[1] += val;
      else if (distNorm < 1.7) rings[2] += val;
      else rings[3] += val;
    }
    if (pSum > 0) for (let pr = 0; pr < Np; pr++) for (let pc = 0; pc < Np; pc++) patch[pr][pc] /= pSum;
    const centerFill = Math.min(1, sampleAt(cx, cy) / Math.max(1e-6, peak));

    const meanActive = activeN > 0 ? activeSum / activeN : sum / (h * w);
    const asym = coreSum > 0 ? Math.hypot(coreX / coreSum - cx, coreY / coreSum - cy) / Math.max(1e-6, rRms) : 0;
    const rSum = Math.max(1e-9, pSum);
    const vector = [
      Math.min(1, Math.sqrt(effectiveMm2) / Math.max(1e-6, 4 * rRms)),
      Math.min(1, Math.log1p(peak / Math.max(1, meanActive)) / 3),
      (l1 - l2) / (l1 + l2),
      Math.min(1, asym),
      Math.min(1, rRms / 12),
      centerFill,
      rings[0] / rSum,
      rings[1] / rSum,
      rings[2] / rSum,
      (h >= 3 && w >= 3) ? edge / sum : 0
    ];

    return {id: pad.id, normal_N, r_rms_mm: rRms, vector, patch, shape: `${w}x${h}@${d}mm`};
  }

  function extractFrame(frame) {
    if (!Array.isArray(frame?.pads) || !frame.pads.length) return null;
    const active = frame.pads.map(extractPad).filter(Boolean);
    if (!active.length) return null;
    const totalN = active.reduce((s, p) => s + p.normal_N, 0);
    const vector = Array(FEATURE_NAMES.length).fill(0);
    for (const p of active) {
      const w = p.normal_N / totalN;
      for (let i = 0; i < vector.length; i++) vector[i] += w * p.vector[i];
    }
    return {
      vector,
      pads: active,
      sensor_sig: active.map(p => p.shape).join('+')
    };
  }

  function dist(a, b) {
    let s = 0;
    for (let i = 0; i < a.length; i++) { const d = a[i] - b[i]; s += d * d; }
    return Math.sqrt(s);
  }

  // Deterministic power-iteration top-2 PCA on a D x D symmetric covariance matrix.
  function top2Eig(cov, D) {
    const matVec = (M, v) => M.map(row => row.reduce((s, m, j) => s + m * v[j], 0));
    const dot = (a, b) => a.reduce((s, x, i) => s + x * b[i], 0);
    const norm = v => Math.hypot(...v);
    const power = (M, seedIdx) => {
      let v = Array.from({length: D}, (_, i) => i === seedIdx ? 1 : 0.13 * ((i + seedIdx) % 3 + 1));
      let n = norm(v); v = v.map(x => x / n);
      let eig = 0;
      for (let it = 0; it < 40; it++) {
        const w = matVec(M, v);
        n = norm(w);
        if (n < 1e-12) return {vec: v, val: 0};
        v = w.map(x => x / n);
        eig = dot(v, matVec(M, v));
      }
      // Deterministic sign flip: largest-magnitude entry positive.
      let maxIdx = 0;
      for (let i = 1; i < D; i++) if (Math.abs(v[i]) > Math.abs(v[maxIdx])) maxIdx = i;
      if (v[maxIdx] < 0) v = v.map(x => -x);
      return {vec: v, val: Math.max(0, eig)};
    };
    const e1 = power(cov, 0);
    const deflated = cov.map((row, i) => row.map((val, j) => val - e1.val * e1.vec[i] * e1.vec[j]));
    const e2 = power(deflated, 1);
    return [e1, e2];
  }

  class CrossSensorBank {
    #entries = new Map();
    get size() { return this.#entries.size; }
    list() { return [...this.#entries.values()].map(e => ({label: e.label, sensor: e.sensor, meta: {...e.meta}})); }
    learn(label, frame, meta = {}) {
      if (typeof label !== 'string' || !label.trim() || label.length > 48) throw new Error('LABEL');
      const key = label.trim();
      if (this.size >= 32 && !this.#entries.has(key)) throw new Error('FULL');
      const fp = extractFrame(frame);
      if (!fp) throw new Error('NO_CONTACT');
      this.#entries.set(key, {label: key, vector: [...fp.vector], sensor: fp.sensor_sig, meta: {...meta}});
      return {label: key, sensor: fp.sensor_sig};
    }
    match(frame) {
      if (!this.size) return {label: null, reason: 'EMPTY', cross_sensor: true};
      const fp = extractFrame(frame);
      if (!fp) return {label: null, reason: 'NO_CONTACT', cross_sensor: true};
      const scores = [...this.#entries.values()].map(e => ({
        label: e.label, sensor: e.sensor, distance: dist(e.vector, fp.vector)
      })).sort((a, b) => a.distance - b.distance);
      const [first, second] = scores;
      const base = {cross_sensor: true, sensor: fp.sensor_sig, note: 'spatial_imprint_similarity_not_object_identity'};
      if (first.distance > 0.42) return {...base, label: null, reason: 'DISTANT', distance: first.distance};
      if (second && second.distance - first.distance < 0.04)
        return {...base, label: null, reason: 'AMBIGUOUS', distance: first.distance, second_distance: second.distance};
      return {...base, label: first.label, matched_sensor: first.sensor, distance: first.distance,
        second_distance: second?.distance ?? null};
    }
    project2D(probeFrame = null) {
      const items = [...this.#entries.values()].map(e => ({...e, is_probe: false}));
      if (probeFrame) {
        const fp = extractFrame(probeFrame);
        if (fp) items.push({label: '当前帧', vector: fp.vector, sensor: fp.sensor_sig, meta: {}, is_probe: true});
      }
      if (!items.length) return {points: [], variance_explained: [0, 0]};
      const D = FEATURE_NAMES.length, N = items.length;
      const mean = Array(D).fill(0);
      for (const it of items) for (let i = 0; i < D; i++) mean[i] += it.vector[i] / N;
      const centered = items.map(it => it.vector.map((v, i) => v - mean[i]));
      const cov = Array.from({length: D}, (_, i) => Array.from({length: D}, (_, j) =>
        centered.reduce((s, row) => s + row[i] * row[j], 0) / Math.max(1, N - 1)));
      const trace = cov.reduce((s, row, i) => s + row[i], 0);
      const [e1, e2] = top2Eig(cov, D);
      const rawPts = centered.map(row => [
        row.reduce((s, x, i) => s + x * e1.vec[i], 0),
        row.reduce((s, x, i) => s + x * e2.vec[i], 0)
      ]);
      const span = Math.max(1e-6, ...rawPts.flat().map(Math.abs));
      return {
        points: items.map((it, idx) => ({
          label: it.label, sensor: it.sensor, is_probe: it.is_probe, meta: it.meta,
          x: Number((rawPts[idx][0] / span).toFixed(4)),
          y: Number((rawPts[idx][1] / span).toFixed(4))
        })),
        variance_explained: trace > 1e-12
          ? [Number((e1.val / trace).toFixed(3)), Number((e2.val / trace).toFixed(3))]
          : [0, 0]
      };
    }
  }

  return {FEATURE_NAMES, extractPad, extractFrame, CrossSensorBank};
})();
if (typeof module !== 'undefined') module.exports = Fingerprint;
