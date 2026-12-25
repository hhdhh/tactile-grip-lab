// Active compliance identification & structural buckling / crush-onset guard.
// Zero-dependency pure JS. Works with pure tactile arrays (area-force growth law)
// and optionally fuses jaw compression_mm for apparent stiffness k_eff (N/mm).
// DISCLAIMER: Research heuristic only — NOT material fracture or food/glass safety certification.
'use strict';
const Compliance = ((grip) => {
  const DISCLAIMER = 'compliance_heuristic_not_material_fracture_certification';
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  const OBJECTS = Object.freeze({
    paper_cup: Object.freeze({
      id: 'paper_cup',
      name: '薄壁纸杯（屈曲演示）',
      short: '纸杯',
      k_N_mm: 1.65,
      buckle_mm: 2.8,
      buckle_drop_N_mm: 1.25,
      base_sig_x: 2.1,
      base_sig_y: 3.1,
      area_growth: 0.28,
      safe_Pa: 55000,
      max_comp_mm: 2.4,
      note: '弹性段呈中等刚度，压缩超过约 2.8 mm 时杯壁发生失稳屈曲：法向力反降、接触面突然展宽并出现双折痕峰。'
    }),
    strawberry: Object.freeze({
      id: 'strawberry',
      name: '熟透草莓（高柔顺防压伤）',
      short: '草莓',
      k_N_mm: 0.42,
      buckle_mm: null,
      buckle_drop_N_mm: 0,
      base_sig_x: 2.5,
      base_sig_y: 3.3,
      area_growth: 0.72,
      safe_Pa: 38000,
      max_comp_mm: 4.5,
      note: '典型粘弹性柔顺体：接触面积随受力快速包裹展宽（ΔA/ΔN 高），峰压斜率低，但峰压超过约 38 kPa 易造成表皮压伤。'
    }),
    eggshell: Object.freeze({
      id: 'eggshell',
      name: '空蛋壳（高刚度点接触脆壳）',
      short: '蛋壳',
      k_N_mm: 4.2,
      buckle_mm: 0.90,
      buckle_drop_N_mm: 2.6,
      base_sig_x: 1.15,
      base_sig_y: 1.55,
      area_growth: 0.08,
      safe_Pa: 85000,
      max_comp_mm: 0.75,
      note: '高壳体刚度、极小 Hertz 接触斑（峰压斜率极高），超过临界压缩易发生脆性微裂失稳。'
    }),
    aluminum_can: Object.freeze({
      id: 'aluminum_can',
      name: '刚性金属罐（高刚度弹性参考）',
      short: '金属罐',
      k_N_mm: 6.0,
      buckle_mm: null,
      buckle_drop_N_mm: 0,
      base_sig_x: 2.0,
      base_sig_y: 3.2,
      area_growth: 0.14,
      safe_Pa: 120000,
      max_comp_mm: 2.0,
      note: '高刚度弹性参考物体：在常规夹持范围内力-位移线性增长，无屈曲软化现象。'
    })
  });

  function getObject(id) {
    if (typeof id !== 'string' || !Object.hasOwn(OBJECTS, id)) {
      throw new Error(`UNKNOWN_OBJECT:${id}`);
    }
    return OBJECTS[id];
  }

  function listObjects() {
    return Object.values(OBJECTS);
  }

  /**
   * Generate a physically motivated tactile frame for a pinch grasp squeezing an object archetype
   * at a given total single-side compression depth `compression_mm`.
   */
  function simulateTouchFrame(objectId, t_ms, compression_mm, opts = {}) {
    const obj = getObject(objectId);
    const comp = Math.max(0.05, Number(compression_mm));
    const load_N = opts.load_N ?? 1.8;
    const d = 1.25;
    const rows = 24, cols = 16;

    let buckled = false;
    let excess = 0;
    let normal_N;
    if (obj.buckle_mm !== null && comp > obj.buckle_mm) {
      buckled = true;
      excess = comp - obj.buckle_mm;
      const nPeak = obj.k_N_mm * obj.buckle_mm;
      normal_N = Math.max(0.6, nPeak - obj.buckle_drop_N_mm * excess + 0.18 * excess * excess);
    } else {
      normal_N = Math.max(0.25, obj.k_N_mm * comp);
    }
    normal_N = Math.min(8.0, normal_N);

    // Contact width grows with compliance and surges sharply if wall creases/buckles.
    const growth = 1 + obj.area_growth * Math.pow(comp, 0.85) + (buckled ? 0.55 * Math.min(1.5, excess) : 0);
    const sigX = clamp(obj.base_sig_x * growth, 0.9, 5.2);
    const sigY = clamp(obj.base_sig_y * growth, 1.3, 6.8);
    // Paper cup buckling splits contact into two vertical crease ridges!
    const ridgeSep = buckled && objectId === 'paper_cup' ? 2.4 * Math.min(1.4, excess + 0.35) : 0;

    const pads = ['L', 'R'].map((id, i) => {
      const opp = i === 1;
      const cx = 7.5 + (opp ? 0.3 : -0.3);
      const cy = 11.5;
      let sum = 0;
      const grid = Array.from({ length: rows }, (_, r) => Array.from({ length: cols }, (_, c) => {
        const dx = c - cx;
        const dy = r - cy;
        let v;
        if (ridgeSep > 0) {
          v = Math.exp(-0.5 * (((dx - ridgeSep) / (sigX * 0.72)) ** 2 + (dy / (sigY * 1.15)) ** 2))
            + Math.exp(-0.5 * (((dx + ridgeSep) / (sigX * 0.72)) ** 2 + (dy / (sigY * 1.15)) ** 2));
        } else {
          v = Math.exp(-0.5 * ((dx / sigX) ** 2 + (dy / sigY) ** 2));
        }
        sum += v;
        return v;
      }));
      const scale = normal_N * 1e6 / (sum * d * d);
      const p_Pa = grid.map(row => row.map(v => v * scale));
      const shear_N = opts.normalOnly ? null : [0, load_N / 2];
      return { id, pitch_mm: d, status: 'ok', p_Pa, shear_N };
    });

    return {
      frame: { t_ms, phase: opts.supported ? 'supported' : 'free', slip: false, load_N, pads },
      ground_truth: {
        object_id: obj.id,
        compression_mm: Number(comp.toFixed(3)),
        normal_N: Number(normal_N.toFixed(3)),
        buckled,
        over_bruise_Pa: false
      }
    };
  }

  function linearSlope(xs, ys) {
    const n = xs.length;
    if (n < 2) return null;
    let mx = 0, my = 0;
    for (let i = 0; i < n; i++) { mx += xs[i]; my += ys[i]; }
    mx /= n; my /= n;
    let num = 0, den = 0;
    for (let i = 0; i < n; i++) {
      const dx = xs[i] - mx;
      num += dx * (ys[i] - my);
      den += dx * dx;
    }
    return den > 1e-9 ? num / den : null;
  }

  class ComplianceAnalyzer {
    constructor(opts = {}) {
      this.maxHistory = opts.maxHistory ?? 32;
      this.baseLimitPa = opts.base_limit_Pa ?? 120000;
      this.baseLimitN = opts.base_limit_N ?? 8.0;
      this.reset();
    }

    reset() {
      this.history = [];
      this.peakElasticStiffness = null;
      this.peakForceBeforeBuckle = 0;
      this.bucklingLatched = false;
      this.bucklingReason = null;
      this.bucklingAtMs = null;
      this.bucklingCompressionMm = null;
    }

    /**
     * Step with a tactile frame + Advisor/features result + optional jaw compression_mm.
     */
    step(frame, result, opts = {}) {
      const pads = result?.pads ?? frame.pads.map(p => grip.features(p));
      const meanN = pads.reduce((s, p) => s + p.normal_N, 0) / pads.length;
      const meanArea = pads.reduce((s, p) => s + p.area_mm2, 0) / pads.length;
      const maxPeakPa = Math.max(...pads.map(p => p.peak_Pa));
      const comp = Number.isFinite(opts.compression_mm) ? Number(opts.compression_mm) : null;

      const sample = { t_ms: frame.t_ms, normal_N: meanN, area_mm2: meanArea, peak_Pa: maxPeakPa, compression_mm: comp };
      const prev = this.history.at(-1) || null;
      this.history.push(sample);
      if (this.history.length > this.maxHistory) this.history.shift();

      // 1. Apparent stiffness k_eff (N/mm) when displacement is available.
      const compPts = this.history.filter(h => h.compression_mm !== null);
      let stiffness_N_mm = null;
      let instantStiffness = null;
      if (compPts.length >= 2) {
        const dSpan = Math.max(...compPts.map(h => h.compression_mm)) - Math.min(...compPts.map(h => h.compression_mm));
        if (dSpan >= 0.12) {
          // Use early/recent monotonic window to estimate nominal stiffness before buckling.
          const win = compPts.slice(-6);
          const wSpan = Math.max(...win.map(h => h.compression_mm)) - Math.min(...win.map(h => h.compression_mm));
          const slope = wSpan >= 0.08
            ? linearSlope(win.map(h => h.compression_mm), win.map(h => h.normal_N))
            : linearSlope(compPts.map(h => h.compression_mm), compPts.map(h => h.normal_N));
          if (slope !== null) {
            stiffness_N_mm = slope;
            if (!this.bucklingLatched && slope > 0.05) {
              this.peakElasticStiffness = this.peakElasticStiffness === null
                ? slope
                : Math.max(this.peakElasticStiffness, slope);
            }
          }
        }
        if (prev && prev.compression_mm !== null && comp !== null) {
          const dd = comp - prev.compression_mm;
          const dN = meanN - prev.normal_N;
          if (dd > 0.04) {
            instantStiffness = dN / dd;
            if (!this.bucklingLatched && dN < -0.05) {
              this.bucklingLatched = true;
              this.bucklingReason = 'NEGATIVE_STIFFNESS_DIP';
              this.bucklingAtMs = frame.t_ms;
              this.bucklingCompressionMm = comp;
            } else if (!this.bucklingLatched && this.peakElasticStiffness !== null &&
              this.peakElasticStiffness >= 0.8 && instantStiffness < 0.15 * this.peakElasticStiffness && comp > 0.4) {
              this.bucklingLatched = true;
              this.bucklingReason = 'STIFFNESS_COLLAPSE';
              this.bucklingAtMs = frame.t_ms;
              this.bucklingCompressionMm = comp;
            }
          }
        }
      }

      // 2. Pure-tactile area-force compliance (mm²/N) & pressure slope (kPa/N).
      let area_compliance_mm2_N = null;
      let pressure_slope_kPa_N = null;
      if (this.history.length >= 2) {
        const nMin = Math.min(...this.history.map(h => h.normal_N));
        const nMax = Math.max(...this.history.map(h => h.normal_N));
        if (nMax - nMin >= 0.25) {
          area_compliance_mm2_N = linearSlope(
            this.history.map(h => h.normal_N),
            this.history.map(h => h.area_mm2)
          );
          pressure_slope_kPa_N = linearSlope(
            this.history.map(h => h.normal_N),
            this.history.map(h => h.peak_Pa / 1000)
          );
        }
      }

      // 3. Encoder-free pure-tactile buckling detector (area surge + simultaneous peak pressure drop).
      if (!this.bucklingLatched && prev) {
        const dArea = meanArea - prev.area_mm2;
        const dPeakKpa = (maxPeakPa - prev.peak_Pa) / 1000;
        const dN = meanN - prev.normal_N;
        if (dArea >= 16 && dPeakKpa <= -2.0 && dN <= 0.02) {
          this.bucklingLatched = true;
          this.bucklingReason = 'AREA_SURGE_PRESSURE_DROP';
          this.bucklingAtMs = frame.t_ms;
          this.bucklingCompressionMm = comp;
        }
      }

      if (!this.bucklingLatched) {
        this.peakForceBeforeBuckle = Math.max(this.peakForceBeforeBuckle, meanN);
      }

      // 4. Material / structural regime classification.
      let material_class = 'INSUFFICIENT_DATA';
      if (this.bucklingLatched) {
        material_class = 'YIELD_OR_BUCKLING_CANDIDATE';
      } else if (stiffness_N_mm !== null || (area_compliance_mm2_N !== null && pressure_slope_kPa_N !== null)) {
        const isSoftByStiff = stiffness_N_mm !== null && stiffness_N_mm < 0.85;
        const isSoftByTactile = area_compliance_mm2_N !== null && area_compliance_mm2_N >= 55 && (pressure_slope_kPa_N ?? 99) <= 10.5;
        const isBrittleByTactile = pressure_slope_kPa_N !== null && pressure_slope_kPa_N >= 19.0;
        if (isSoftByStiff || isSoftByTactile) {
          material_class = 'SOFT_COMPLIANT';
        } else if (isBrittleByTactile) {
          material_class = 'THIN_SHELL_OR_BRITTLE';
        } else {
          material_class = 'STIFF_ELASTIC';
        }
      }

      // 5. Read-only strictly-tightening protective envelope (never relaxes base limits).
      let suggested_limit_Pa = this.baseLimitPa;
      let suggested_limit_N = this.baseLimitN;
      let stop_closing = false;
      if (material_class === 'SOFT_COMPLIANT') {
        suggested_limit_Pa = Math.min(this.baseLimitPa, 42000);
        suggested_limit_N = Math.min(this.baseLimitN, 4.5);
        if (maxPeakPa >= 36000) stop_closing = true;
      } else if (material_class === 'THIN_SHELL_OR_BRITTLE') {
        suggested_limit_Pa = Math.min(this.baseLimitPa, 80000);
        suggested_limit_N = Math.min(this.baseLimitN, 3.2);
        if (maxPeakPa >= 72000) stop_closing = true;
      } else if (material_class === 'YIELD_OR_BUCKLING_CANDIDATE') {
        stop_closing = true;
        suggested_limit_Pa = Math.min(this.baseLimitPa, Math.max(20000, maxPeakPa));
        suggested_limit_N = Math.min(this.baseLimitN, Math.max(0.8, this.peakForceBeforeBuckle * 0.85));
      }

      return {
        t_ms: frame.t_ms,
        material_class,
        stiffness_N_mm: stiffness_N_mm === null ? null : Number(stiffness_N_mm.toFixed(3)),
        instant_stiffness_N_mm: instantStiffness === null ? null : Number(instantStiffness.toFixed(3)),
        area_compliance_mm2_N: area_compliance_mm2_N === null ? null : Number(area_compliance_mm2_N.toFixed(2)),
        pressure_slope_kPa_N: pressure_slope_kPa_N === null ? null : Number(pressure_slope_kPa_N.toFixed(2)),
        mean_normal_N: Number(meanN.toFixed(3)),
        mean_area_mm2: Number(meanArea.toFixed(1)),
        max_peak_kPa: Number((maxPeakPa / 1000).toFixed(2)),
        compression_mm: comp === null ? null : Number(comp.toFixed(3)),
        buckling_latched: this.bucklingLatched,
        buckling_reason: this.bucklingReason,
        buckling_at_ms: this.bucklingAtMs,
        stop_closing,
        suggested_limit_Pa: Math.round(suggested_limit_Pa),
        suggested_limit_N: Number(suggested_limit_N.toFixed(2)),
        disclaimer: DISCLAIMER
      };
    }
  }

  return { OBJECTS, getObject, listObjects, simulateTouchFrame, ComplianceAnalyzer, DISCLAIMER };
})(typeof module !== 'undefined' ? require('./grip') : Grip);
if (typeof module !== 'undefined') module.exports = Compliance;
