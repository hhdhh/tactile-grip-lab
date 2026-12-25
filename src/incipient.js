// Tactile Grip Lab | MIT | Core-vs-Edge Hertzian Peeling & Incipient-Slip Candidate Detector.
// Computes differential edge-vs-core motion to reject rigid whole-pad shifts and normal-load steps.
// Outputs candidate indicators only — NEVER ground-truth slip classification.
'use strict';
const Incipient = (() => {
  function splitCoreEdge(pad) {
    const grid = pad.p_Pa, d = pad.pitch_mm, h = grid.length, w = grid[0].length;
    let peak = 0, total = 0;
    for (let r = 0; r < h; r++) for (let c = 0; c < w; c++) {
      const p = grid[r][c];
      if (p > peak) peak = p;
      total += p;
    }
    const normal_N = total * d * d * 1e-6;
    if (peak < 2000 || normal_N < 0.05) {
      return {active: false, normal_N, peak_Pa: peak, core_cop: null, edge_cop: null, edge_ratio: null};
    }
    let cSum = 0, cx = 0, cy = 0, eSum = 0, ex = 0, ey = 0;
    for (let r = 0; r < h; r++) for (let c = 0; c < w; c++) {
      const p = grid[r][c];
      if (p <= 0) continue;
      const x = (c + 0.5) * d, y = (r + 0.5) * d;
      const u = p / peak;
      // Smooth quadratic core/periphery weights eliminate discrete threshold-jumping jitter
      // under sub-pixel rigid translation while preserving sensitivity to peripheral peeling.
      const wc = p * u * u;
      const we = p * (1 - u) * (1 - u);
      cSum += wc; cx += x * wc; cy += y * wc;
      eSum += we; ex += x * we; ey += y * we;
    }
    return {
      active: cSum > 0 && eSum > 0,
      normal_N,
      peak_Pa: peak,
      core_cop: cSum > 0 ? [cx / cSum, cy / cSum] : null,
      edge_cop: eSum > 0 ? [ex / eSum, ey / eSum] : null,
      edge_ratio: (cSum + eSum) > 0 ? eSum / (cSum + eSum) : null
    };
  }

  class IncipientDetector {
    constructor(opts = {}) {
      this.peelThreshold = opts.peel_speed_mm_s ?? 4.0;
      this.coreDriftThreshold = opts.core_speed_mm_s ?? 8.0;
      this.minDwellFrames = opts.dwell_frames ?? 2;
      this.maxNormalStep = opts.max_normal_step_ratio ?? 0.08;
      this.prev = new Map();
    }
    reset() { this.prev.clear(); }
    step(frame, result = null) {
      const t = frame.t_ms;
      const padsOut = [];
      let peakScore = 0, peakPad = null, stage = 'STABLE';

      for (let i = 0; i < frame.pads.length; i++) {
        const pad = frame.pads[i];
        const info = result?.pads?.[i];
        const cur = splitCoreEdge(pad);
        const stamp = pad.t_ms ?? t;
        const pPrev = this.prev.get(pad.id);
        const dt = pPrev ? (stamp - pPrev.stamp) / 1000 : 0;

        let peelSpeed = 0, coreSpeed = 0, unloadRate = 0, score = 0;
        let peelVec = [0, 0], padStage = 'STABLE', streak = 0, suppressed = null;

        if (cur.active && pPrev?.active && dt > 1e-4 && dt <= 0.15) {
          const dN = Math.abs(cur.normal_N - pPrev.normal_N) / Math.max(pPrev.normal_N, 0.1);
          const cDx = cur.core_cop[0] - pPrev.core_cop[0], cDy = cur.core_cop[1] - pPrev.core_cop[1];
          const eDx = cur.edge_cop[0] - pPrev.edge_cop[0], eDy = cur.edge_cop[1] - pPrev.edge_cop[1];
          // Differential edge-vs-core velocity cancels rigid whole-pad translation.
          const pDx = eDx - cDx, pDy = eDy - cDy;
          coreSpeed = Math.hypot(cDx, cDy) / dt;
          peelSpeed = Math.hypot(pDx, pDy) / dt;
          peelVec = [pDx / dt, pDy / dt];
          unloadRate = Math.max(0, (pPrev.edge_ratio - cur.edge_ratio) / dt);

          if (dN > this.maxNormalStep) {
            suppressed = 'NORMAL_LOAD_CHANGE';
          } else {
            const aligned = !pPrev.peelVec || (pDx * pPrev.peelVec[0] + pDy * pPrev.peelVec[1] >= 0);
            const peeling = peelSpeed >= this.peelThreshold;
            const migrating = coreSpeed >= this.coreDriftThreshold;
            if (peeling || migrating) {
              streak = aligned ? (pPrev.streak || 0) + 1 : 1;
            }
            const util = Number.isFinite(info?.utilization) ? info.utilization : null;
            const utilWeight = util === null ? 0.75 : Math.min(1.25, 0.4 + util);
            const rawScore = Math.min(1, (0.65 * (peelSpeed / (this.peelThreshold * 2.5)) +
              0.25 * (unloadRate / 1.5) + 0.15 * (coreSpeed / (this.coreDriftThreshold * 2))) * utilWeight);
            if (streak >= this.minDwellFrames) {
              score = Math.min(1, rawScore);
              if (migrating && score >= 0.45) padStage = 'MIGRATING';
              else if (peeling && score >= 0.25) padStage = 'PRE_SLIP_CANDIDATE';
            } else {
              score = rawScore * 0.25; // single-frame pulse damped until temporally confirmed
            }
          }
        }

        this.prev.set(pad.id, {...cur, stamp, streak, peelVec: peelSpeed >= this.peelThreshold ? peelVec : null});
        if (score > peakScore) { peakScore = score; peakPad = pad.id; }
        if (padStage === 'MIGRATING') stage = 'MIGRATING';
        else if (padStage === 'PRE_SLIP_CANDIDATE' && stage === 'STABLE') stage = 'PRE_SLIP_CANDIDATE';

        padsOut.push({
          id: pad.id,
          stage: padStage,
          score: Number(score.toFixed(3)),
          peel_speed_mm_s: Number(peelSpeed.toFixed(2)),
          core_speed_mm_s: Number(coreSpeed.toFixed(2)),
          edge_unload_rate: Number(unloadRate.toFixed(3)),
          edge_ratio: cur.edge_ratio === null ? null : Number(cur.edge_ratio.toFixed(3)),
          shear_unverified: !Number.isFinite(info?.utilization),
          suppressed
        });
      }

      return {
        stage,
        score: Number(peakScore.toFixed(3)),
        peak_pad: peakPad,
        pads: padsOut,
        note: 'candidate_only_not_ground_truth_slip'
      };
    }
  }

  return {IncipientDetector, splitCoreEdge};
})();
if (typeof module !== 'undefined') module.exports = Incipient;
