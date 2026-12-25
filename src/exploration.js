// Active Tactile Exploration, Circular GP Surface Reconstruction & Information-Gain Next-Best-Touch (NBV).
// Reconstructs unknown 2D/3D radial contours in blind/occluded environments via exact 36-bin
// periodic Gaussian-Process Kalman updates, prioritizes high-uncertainty / high-curvature sectors,
// respects fragile/edge keep-out sectors, and recommends safe antipodal grasp axes (read-only).
// DISCLAIMER: Read-only active tactile perception research engine — never drives actuators.
'use strict';
const Exploration = (() => {
  const DISCLAIMER = 'read_only_active_tactile_exploration_nbv_not_hardware_certified';
  const N_BINS = 36; // 10-degree angular resolution
  const BIN_DEG = 360 / N_BINS;

  const angDiffDeg = (a, b) => {
    let d = ((a - b + 540) % 360) - 180;
    return Math.abs(d);
  };

  function createRng(seed = 2026) {
    let a = (Math.trunc(Number(seed)) + 0x6D2B79F5) >>> 0;
    return () => {
      a = (a + 0x6D2B79F5) >>> 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  const SHAPES = Object.freeze({
    cylinder_cup: Object.freeze({
      id: 'cylinder_cup',
      short: '圆柱玻璃杯',
      radiusAtDeg: () => 35.0,
      fragile_sectors: [],
      note: '轴对称圆柱体（R=35 mm），任意对向夹角均稳定'
    }),
    elliptic_bottle: Object.freeze({
      id: 'elliptic_bottle',
      short: '扁椭洗发水瓶',
      radiusAtDeg: deg => {
        const th = (deg * Math.PI) / 180;
        const a = 45.0, b = 25.0;
        return (a * b) / Math.hypot(b * Math.cos(th), a * Math.sin(th));
      },
      fragile_sectors: [],
      note: '长短轴比 1.8:1，主动触探应发现短轴（90°/270°，宽 50 mm）作为最佳对向抓握面'
    }),
    rounded_box: Object.freeze({
      id: 'rounded_box',
      short: '圆角方盒',
      radiusAtDeg: deg => {
        const th = (deg * Math.PI) / 180;
        const a = 38.0, b = 29.0;
        return Math.pow(Math.pow(Math.abs(Math.cos(th)) / a, 4) + Math.pow(Math.abs(Math.sin(th)) / b, 4), -0.25);
      },
      fragile_sectors: [],
      note: '四棱角曲率集中，应避开尖角、选择平坦宽面进行抓握'
    }),
    mug_with_handle: Object.freeze({
      id: 'mug_with_handle',
      short: '带把手马克杯',
      radiusAtDeg: deg => {
        const d = angDiffDeg(deg, 60);
        return 35.0 + 18.0 * Math.exp(-0.5 * (d / 16) ** 2);
      },
      fragile_sectors: [5, 6, 7], // 50..70 deg protruding handle zone
      note: '60° 处存在局部突出把手（+18 mm），信息增益触探可精准定位并规划避开把手的安全抓握轴'
    })
  });

  function listShapes() {
    return Object.values(SHAPES).map(s => ({ id: s.id, short: s.short, note: s.note }));
  }

  function getShape(id) {
    return SHAPES[id] || null;
  }

  function sampleTrueContour(shapeId) {
    const sh = SHAPES[shapeId] || SHAPES.mug_with_handle;
    return Array.from({ length: N_BINS }, (_, i) => Number(sh.radiusAtDeg(i * BIN_DEG).toFixed(3)));
  }

  class TactileShapeBelief {
    constructor(opts = {}) {
      this.priorMean = Number(opts.prior_mean_mm ?? 36.0);
      this.priorStd = Number(opts.prior_std_mm ?? 14.0);
      this.lengthscaleRad = Number(opts.lengthscale_rad ?? 0.55);
      this.obsStd = Number(opts.obs_std_mm ?? 0.65);
      this.reset();
    }

    reset() {
      this.mean = new Array(N_BINS).fill(this.priorMean);
      const s2 = this.priorStd * this.priorStd;
      const l2 = this.lengthscaleRad * this.lengthscaleRad;
      this.cov = Array.from({ length: N_BINS }, (_, i) =>
        Array.from({ length: N_BINS }, (_, j) => {
          const dRad = (angDiffDeg(i * BIN_DEG, j * BIN_DEG) * Math.PI) / 180;
          const sinHalf = Math.sin(dRad / 2);
          return s2 * Math.exp((-2 * sinHalf * sinHalf) / l2) + (i === j ? 1e-4 : 0);
        })
      );
      this.visited = new Set();
      this.keepOut = new Set();
      this.touches = [];
      this.initialMeanStd = this.meanPosteriorStd();
    }

    meanPosteriorStd() {
      let s = 0;
      for (let i = 0; i < N_BINS; i++) s += Math.sqrt(Math.max(1e-6, this.cov[i][i]));
      return s / N_BINS;
    }

    observe(binIdx, radiusMm, opts = {}) {
      const idx = ((Math.trunc(binIdx) % N_BINS) + N_BINS) % N_BINS;
      if (!Number.isFinite(radiusMm) || radiusMm <= 0) return this.snapshot();
      const obsVar = Math.pow(Number(opts.obs_std_mm ?? this.obsStd), 2);
      const S = this.cov;
      const denom = S[idx][idx] + obsVar;
      const k = new Array(N_BINS);
      for (let i = 0; i < N_BINS; i++) k[i] = S[i][idx] / denom;
      const innov = radiusMm - this.mean[idx];
      for (let i = 0; i < N_BINS; i++) this.mean[i] += k[i] * innov;

      const rowIdx = S[idx].slice();
      for (let i = 0; i < N_BINS; i++) {
        const ki = k[i];
        for (let j = 0; j < N_BINS; j++) S[i][j] -= ki * rowIdx[j];
        if (S[i][i] < 1e-4) S[i][i] = 1e-4;
      }

      this.visited.add(idx);
      if (opts.high_pressure_or_edge === true || Number(opts.peak_Pa ?? 0) > 105000) {
        this.keepOut.add(idx);
      }
      this.touches.push({
        bin: idx,
        angle_deg: idx * BIN_DEG,
        radius_mm: Number(radiusMm.toFixed(2)),
        keep_out: this.keepOut.has(idx)
      });
      return this.snapshot();
    }

    selectNextTouch(curBin = 0) {
      let bestBin = 0;
      let bestScore = -Infinity;
      for (let i = 0; i < N_BINS; i++) {
        const std = Math.sqrt(Math.max(1e-6, this.cov[i][i]));
        const prev = this.mean[(i - 1 + N_BINS) % N_BINS];
        const next = this.mean[(i + 1) % N_BINS];
        const curv = Math.abs(next - 2 * this.mean[i] + prev);
        const travelDeg = angDiffDeg(i * BIN_DEG, curBin * BIN_DEG);
        // Information-gain acquisition: posterior uncertainty amplified by local curvature surprise
        const visitedPenalty = this.visited.has(i) ? 0.25 : 1.0;
        const score = visitedPenalty * std * (1 + 0.35 * Math.min(4.0, curv)) - 0.002 * travelDeg;
        if (score > bestScore) {
          bestScore = score;
          bestBin = i;
        }
      }
      return {
        bin: bestBin,
        angle_deg: bestBin * BIN_DEG,
        expected_std_mm: Number(Math.sqrt(Math.max(1e-6, this.cov[bestBin][bestBin])).toFixed(2)),
        acquisition_score: Number(bestScore.toFixed(3))
      };
    }

    recommendAntipodalGrasp() {
      let best = null;
      for (let i = 0; i < N_BINS / 2; i++) {
        const j = i + N_BINS / 2;
        if (this.keepOut.has(i) || this.keepOut.has(j)) continue;
        // Also avoid immediate neighbors of keepOut sectors when alternatives exist
        const nearKeepOut = this.keepOut.has((i + 1) % N_BINS) || this.keepOut.has((i - 1 + N_BINS) % N_BINS)
          || this.keepOut.has((j + 1) % N_BINS) || this.keepOut.has((j - 1 + N_BINS) % N_BINS);
        const width = this.mean[i] + this.mean[j];
        const stdSum = Math.sqrt(Math.max(1e-6, this.cov[i][i])) + Math.sqrt(Math.max(1e-6, this.cov[j][j]));
        const curvI = Math.abs(this.mean[(i + 1) % N_BINS] - 2 * this.mean[i] + this.mean[(i - 1 + N_BINS) % N_BINS]);
        const curvJ = Math.abs(this.mean[(j + 1) % N_BINS] - 2 * this.mean[j] + this.mean[(j - 1 + N_BINS) % N_BINS]);
        // Prefer compact span, flat low-curvature opposing surfaces, and high certainty
        const cost = width * 0.45 + (curvI + curvJ) * 3.5 + stdSum * 2.2 + (nearKeepOut ? 18 : 0);
        if (!best || cost < best.cost) {
          best = {
            axis_deg: [i * BIN_DEG, j * BIN_DEG],
            estimated_span_mm: Number(width.toFixed(1)),
            uncertainty_mm: Number((stdSum / 2).toFixed(2)),
            curvature_sum: Number((curvI + curvJ).toFixed(2)),
            cost: Number(cost.toFixed(2))
          };
        }
      }
      return best;
    }

    evaluateAgainst(trueContour) {
      let sq = 0, maxErr = 0;
      for (let i = 0; i < N_BINS; i++) {
        const e = Math.abs(this.mean[i] - trueContour[i]);
        sq += e * e;
        if (e > maxErr) maxErr = e;
      }
      const rmse = Math.sqrt(sq / N_BINS);
      const curStd = this.meanPosteriorStd();
      const uncReduction = Math.max(0, (1 - curStd / Math.max(1e-6, this.initialMeanStd)) * 100);
      return {
        rmse_mm: Number(rmse.toFixed(2)),
        max_error_mm: Number(maxErr.toFixed(2)),
        mean_std_mm: Number(curStd.toFixed(2)),
        uncertainty_reduction_pct: Number(uncReduction.toFixed(1))
      };
    }

    snapshot() {
      const curStd = this.meanPosteriorStd();
      return {
        touches_count: this.touches.length,
        mean_mm: this.mean.map(v => Number(v.toFixed(2))),
        std_mm: this.cov.map((row, i) => Number(Math.sqrt(Math.max(1e-6, row[i])).toFixed(2))),
        keep_out_bins: [...this.keepOut],
        uncertainty_reduction_pct: Number((Math.max(0, 1 - curStd / Math.max(1e-6, this.initialMeanStd)) * 100).toFixed(1)),
        next_best_touch: this.selectNextTouch(this.touches.length ? this.touches[this.touches.length - 1].bin : 0),
        recommended_grasp: this.recommendAntipodalGrasp(),
        disclaimer: DISCLAIMER
      };
    }
  }

  function runExplorationEpisode(shapeId, strategy, opts = {}) {
    const touches = Number(opts.touches ?? 12);
    const seed = Number(opts.seed ?? 2026);
    const rng = createRng(seed);
    const sh = SHAPES[shapeId] || SHAPES.mug_with_handle;
    const trueContour = sampleTrueContour(sh.id);
    const belief = new TactileShapeBelief();
    let curBin = 0;

    for (let step = 0; step < touches; step++) {
      let targetBin;
      if (strategy === 'gp_nbv_active') {
        targetBin = step === 0 ? 0 : belief.selectNextTouch(curBin).bin;
      } else if (strategy === 'sequential_arc') {
        targetBin = step % N_BINS;
      } else {
        // random_probe
        targetBin = Math.floor(rng() * N_BINS);
      }
      curBin = targetBin;
      // Deterministic tiny measurement noise (+/- 0.45 mm)
      const noise = (rng() * 2 - 1) * 0.45;
      const rObs = trueContour[targetBin] + noise;
      const isFragile = sh.fragile_sectors.includes(targetBin);
      belief.observe(targetBin, rObs, { high_pressure_or_edge: isFragile });
    }

    const metrics = belief.evaluateAgainst(trueContour);
    const snap = belief.snapshot();
    return {
      shape: sh.id,
      shape_zh: sh.short,
      strategy,
      touches,
      true_contour_mm: trueContour,
      mean_mm: snap.mean_mm,
      std_mm: snap.std_mm,
      touch_history: belief.touches,
      recommended_grasp: snap.recommended_grasp,
      ...metrics,
      disclaimer: DISCLAIMER
    };
  }

  function runExplorationBenchmark(opts = {}) {
    const touches = Number(opts.touches ?? 12);
    const seed = Number(opts.seed ?? 2026);
    const shapeIds = Object.keys(SHAPES);
    const strategies = ['sequential_arc', 'random_probe', 'gp_nbv_active'];
    const shapesOut = shapeIds.map((shId, idx) => {
      const byStrat = {};
      for (const st of strategies) {
        byStrat[st] = runExplorationEpisode(shId, st, { touches, seed: seed + idx * 101 });
      }
      return {
        id: shId,
        short: SHAPES[shId].short,
        results: byStrat
      };
    });

    const summary = {};
    for (const st of strategies) {
      const rmses = shapesOut.map(s => s.results[st].rmse_mm);
      const reds = shapesOut.map(s => s.results[st].uncertainty_reduction_pct);
      summary[st] = {
        mean_rmse_mm: Number((rmses.reduce((a, b) => a + b, 0) / rmses.length).toFixed(2)),
        mean_uncertainty_reduction_pct: Number((reds.reduce((a, b) => a + b, 0) / reds.length).toFixed(1))
      };
    }

    return {
      benchmark: 'Active Tactile Exploration & Circular GP Surface Reconstruction Benchmark',
      touches_budget: touches,
      seed,
      shapes: shapesOut,
      summary,
      disclaimer: DISCLAIMER
    };
  }

  return {
    N_BINS,
    BIN_DEG,
    SHAPES,
    listShapes,
    getShape,
    sampleTrueContour,
    TactileShapeBelief,
    runExplorationEpisode,
    runExplorationBenchmark,
    DISCLAIMER
  };
})();

if (typeof module !== 'undefined') module.exports = Exploration;
