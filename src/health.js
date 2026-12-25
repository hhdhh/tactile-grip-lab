// Tactile array self-diagnostics, unloaded thermal/creep drift detection,
// and conservative neighbor-only spatial inpainting (diagnostic estimate only).
// Zero-dependency pure JS. Never mutates raw sensor grids or masks severe faults.
'use strict';
const Health = ((grip) => {
  const DISCLAIMER = 'diagnostic_health_estimate_never_replaces_hardware_recalibration';
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  function neighbors4(grid, r, c) {
    const H = grid.length, W = grid[0].length, out = [];
    if (r > 0) out.push([r - 1, c, grid[r - 1][c]]);
    if (r + 1 < H) out.push([r + 1, c, grid[r + 1][c]]);
    if (c > 0) out.push([r, c - 1, grid[r][c - 1]]);
    if (c + 1 < W) out.push([r, c + 1, grid[r][c + 1]]);
    return out;
  }

  /**
   * Detect spatial hot-spike and dead-hole taxels on one pressure grid,
   * optionally merged with temporal stuck-cell coordinates.
   */
  function analyzePad(pad, opts = {}) {
    const p_Pa = pad.p_Pa;
    const H = p_Pa.length, W = p_Pa[0].length, total = H * W;
    const satPa = opts.sat_Pa ?? 115000;
    const maxFaultyRatio = opts.max_faulty_ratio ?? 0.15;
    const driftWarnPa = opts.drift_warn_Pa ?? 2500;
    const extraStuck = opts.stuck_cells || [];

    const faultMap = new Map();
    const mark = (r, c, kind) => {
      const k = `${r},${c}`;
      if (!faultMap.has(k)) faultMap.set(k, { r, c, kind, raw_Pa: p_Pa[r][c] });
    };

    for (const [r, c] of extraStuck) {
      if (r >= 0 && r < H && c >= 0 && c < W) mark(r, c, 'STUCK_CONSTANT');
    }

    for (let r = 0; r < H; r++) {
      for (let c = 0; c < W; c++) {
        const v = p_Pa[r][c];
        const nb = neighbors4(p_Pa, r, c);
        const nbVals = nb.map(x => x[2]);
        const nbMean = nbVals.reduce((s, x) => s + x, 0) / nbVals.length;
        const activeNb = nbVals.filter(x => x >= 8000).length;

        if (v >= satPa || (v >= 45000 && v > nbMean * 3.0 + 30000)) {
          mark(r, c, 'SATURATED_HOT');
        } else if (v <= 150 && activeNb >= 3 && nbMean >= 10000) {
          mark(r, c, 'DEAD_HOLE');
        }
      }
    }

    // Estimate unloaded edge baseline drift using the quietest 25% border taxels.
    const border = [];
    for (let c = 0; c < W; c++) { border.push(p_Pa[0][c], p_Pa[H - 1][c]); }
    for (let r = 1; r < H - 1; r++) { border.push(p_Pa[r][0], p_Pa[r][W - 1]); }
    border.sort((a, b) => a - b);
    const qCount = Math.max(1, Math.floor(border.length * 0.25));
    const baselinePa = border.slice(0, qCount).reduce((s, v) => s + v, 0) / qCount;
    const recalibration_needed = baselinePa >= driftWarnPa;

    const faults = [...faultMap.values()];
    const faulty_ratio = faults.length / total;
    const repair_allowed = faulty_ratio <= maxFaultyRatio;

    const rawFeat = grip.features(pad);
    let repaired_p_Pa = null;
    let repairedFeat = null;
    let repaired_count = 0;

    if (repair_allowed) {
      repaired_p_Pa = p_Pa.map(row => row.slice());
      for (const f of faults) {
        const goodNb = neighbors4(p_Pa, f.r, f.c).filter(([nr, nc]) => !faultMap.has(`${nr},${nc}`));
        if (goodNb.length >= 2) {
          const avg = goodNb.reduce((s, x) => s + x[2], 0) / goodNb.length;
          repaired_p_Pa[f.r][f.c] = avg;
          repaired_count++;
        }
      }
      // Subtract estimated uniform baseline drift only in the diagnostic copy if drift detected
      if (recalibration_needed) {
        repaired_p_Pa = repaired_p_Pa.map(row => row.map(v => Math.max(0, v - baselinePa)));
      }
      repairedFeat = grip.features({ ...pad, p_Pa: repaired_p_Pa });
    }

    let cop_error_mm = null;
    let force_error_N = null;
    if (repairedFeat) {
      force_error_N = Number((rawFeat.normal_N - repairedFeat.normal_N).toFixed(3));
      if (rawFeat.cop_mm && repairedFeat.cop_mm) {
        cop_error_mm = Number(Math.hypot(
          rawFeat.cop_mm[0] - repairedFeat.cop_mm[0],
          rawFeat.cop_mm[1] - repairedFeat.cop_mm[1]
        ).toFixed(3));
      } else {
        cop_error_mm = 0;
      }
    }

    const driftPenalty = recalibration_needed ? Math.min(25, (baselinePa / driftWarnPa) * 10) : 0;
    const faultPenalty = Math.min(80, faulty_ratio * 380);
    const health_score = Math.round(clamp(100 - faultPenalty - driftPenalty, 0, 100));

    const status = !repair_allowed ? 'DEGRADED_OBSERVE_ONLY'
      : faults.length > 0 || recalibration_needed ? 'REPAIRABLE_WITH_WARNINGS'
        : 'HEALTHY';

    return {
      id: pad.id,
      status,
      health_score,
      rows: H,
      cols: W,
      fault_count: faults.length,
      faulty_ratio: Number(faulty_ratio.toFixed(4)),
      faults,
      baseline_drift_Pa: Number(baselinePa.toFixed(1)),
      recalibration_needed,
      repair_allowed,
      repaired_count,
      raw_normal_N: Number(rawFeat.normal_N.toFixed(3)),
      repaired_normal_N: repairedFeat ? Number(repairedFeat.normal_N.toFixed(3)) : null,
      force_error_N,
      cop_error_mm,
      raw_peak_kPa: Number((rawFeat.peak_Pa / 1000).toFixed(1)),
      repaired_peak_kPa: repairedFeat ? Number((repairedFeat.peak_Pa / 1000).toFixed(1)) : null,
      repaired_p_Pa,
      disclaimer: DISCLAIMER
    };
  }

  /**
   * Stateful temporal monitor that also catches STUCK_CONSTANT non-zero taxels across frames.
   */
  class TaxelHealthMonitor {
    constructor(opts = {}) {
      this.opts = opts;
      this.window = opts.stuck_window ?? 6;
      this.reset();
    }

    reset() {
      this.buffers = new Map();
    }

    step(frame) {
      const padReports = frame.pads.map(pad => {
        const H = pad.p_Pa.length, W = pad.p_Pa[0].length;
        let buf = this.buffers.get(pad.id);
        if (!buf || buf.H !== H || buf.W !== W) {
          buf = { H, W, frames: [] };
          this.buffers.set(pad.id, buf);
        }
        buf.frames.push(pad.p_Pa.map(r => r.slice()));
        if (buf.frames.length > this.window) buf.frames.shift();

        const stuck_cells = [];
        if (buf.frames.length >= this.window) {
          // Check if overall pad is dynamic before flagging constant cells.
          let padChanging = false;
          const firstSum = buf.frames[0].flat().reduce((s, v) => s + v, 0);
          for (let k = 1; k < buf.frames.length; k++) {
            const curSum = buf.frames[k].flat().reduce((s, v) => s + v, 0);
            if (Math.abs(curSum - firstSum) > 4000) { padChanging = true; break; }
          }
          if (padChanging) {
            for (let r = 0; r < H; r++) {
              for (let c = 0; c < W; c++) {
                let mn = Infinity, mx = -Infinity;
                for (let k = 0; k < buf.frames.length; k++) {
                  const v = buf.frames[k][r][c];
                  if (v < mn) mn = v;
                  if (v > mx) mx = v;
                }
                if (mn >= 6000 && mx - mn < 1e-3) stuck_cells.push([r, c]);
              }
            }
          }
        }
        return analyzePad(pad, { ...this.opts, stuck_cells });
      });

      const minScore = Math.min(...padReports.map(p => p.health_score));
      const degraded = padReports.some(p => p.status === 'DEGRADED_OBSERVE_ONLY');
      const warn = padReports.some(p => p.status === 'REPAIRABLE_WITH_WARNINGS');
      return {
        t_ms: frame.t_ms,
        overall_status: degraded ? 'DEGRADED_OBSERVE_ONLY' : warn ? 'REPAIRABLE_WITH_WARNINGS' : 'HEALTHY',
        min_health_score: minScore,
        pads: padReports,
        disclaimer: DISCLAIMER
      };
    }
  }

  /**
   * Pure helper for testing & UI: inject hot spikes, dead holes, and thermal baseline drift
   * onto a cloned pad without mutating the source pad.
   */
  function injectFaults(pad, { hotCells = [], deadCells = [], driftPa = 0, stuckCells = [] } = {}) {
    const H = pad.p_Pa.length, W = pad.p_Pa[0].length;
    const grid = pad.p_Pa.map(row => row.map(v => v + driftPa));
    for (const [r, c, val] of hotCells) {
      if (r >= 0 && r < H && c >= 0 && c < W) grid[r][c] = val ?? 132000;
    }
    for (const [r, c] of deadCells) {
      if (r >= 0 && r < H && c >= 0 && c < W) grid[r][c] = 0;
    }
    for (const [r, c, val] of stuckCells) {
      if (r >= 0 && r < H && c >= 0 && c < W) grid[r][c] = val ?? 34000;
    }
    return { ...pad, p_Pa: grid };
  }

  return { analyzePad, TaxelHealthMonitor, injectFaults, DISCLAIMER };
})(typeof module !== 'undefined' ? require('./grip') : Grip);
if (typeof module !== 'undefined') module.exports = Health;
