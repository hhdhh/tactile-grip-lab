// Visuo-tactile cross-modal information-form fusion & occlusion-resilient pose estimator.
// Combines noisy/occluded camera pose estimates with sub-millimeter tactile contact geometry,
// computes explicit modality trust weights, and flags Mahalanobis cross-modal conflicts.
// Zero-dependency pure JS. Research estimator only — not hardware certified.
'use strict';
const VisuoTactile = ((grip) => {
  const DISCLAIMER = 'visuo_tactile_research_estimator_not_hardware_certified';
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  /**
   * Extract local vertical contact offset (mm) and tilt (deg) directly from tactile pads.
   */
  function extractTactilePose(frame, result, opts = {}) {
    const pads = result?.pads ?? frame.pads.map(p => grip.features(p));
    const active = pads.filter(p => p.normal_N >= 0.25 && Array.isArray(p.cop_mm));
    if (!active.length) {
      return {
        has_contact: false,
        z_mm: null,
        tilt_deg: null,
        sigma_z_mm: Infinity,
        sigma_tilt_deg: Infinity,
        total_normal_N: 0
      };
    }

    const zs = active.map(p => (p.rows * p.pitch_mm) / 2 - p.cop_mm[1]);
    const meanZ = zs.reduce((s, v) => s + v, 0) / zs.length;
    const totalN = active.reduce((s, p) => s + p.normal_N, 0);

    let tiltDeg = 0;
    const gripWidth = opts.grip_width_mm ?? 70;
    if (active.length >= 2) {
      tiltDeg = Math.atan2(zs[1] - zs[0], gripWidth) * (180 / Math.PI);
    }

    // Sub-millimeter precision improves smoothly with contact normal force & grid pitch.
    const meanPitch = active.reduce((s, p) => s + p.pitch_mm, 0) / active.length;
    const forceFactor = clamp(2.0 / Math.max(0.4, totalN), 0.7, 2.2);
    const sigmaZ = Number((0.45 * meanPitch * forceFactor).toFixed(3));
    const sigmaTilt = Number((1.2 * forceFactor).toFixed(3));

    return {
      has_contact: true,
      z_mm: Number(meanZ.toFixed(3)),
      tilt_deg: Number(tiltDeg.toFixed(3)),
      sigma_z_mm: sigmaZ,
      sigma_tilt_deg: sigmaTilt,
      total_normal_N: Number(totalN.toFixed(3))
    };
  }

  /**
   * Information-form precision-weighted fusion with robust Mahalanobis conflict gating.
   */
  function fuse(vision, tactile, opts = {}) {
    const conflictThresh = opts.conflict_mahalanobis ?? 3.0;
    const visAvail = Boolean(vision && Number.isFinite(vision.z_mm) && !vision.blackout);
    const visOccluded = Boolean(vision?.occluded);
    const tacAvail = Boolean(tactile && tactile.has_contact && Number.isFinite(tactile.z_mm));

    if (!visAvail && !tacAvail) {
      return {
        status: 'NO_OBSERVATION',
        z_mm: null,
        tilt_deg: null,
        sigma_z_mm: null,
        sigma_tilt_deg: null,
        vision_weight: 0,
        tactile_weight: 0,
        mahalanobis_d: null,
        conflict: false,
        disclaimer: DISCLAIMER
      };
    }

    const baseVisSigZ = visAvail
      ? Math.max(0.2, Number(vision.sigma_z_mm ?? 3.0)) * (visOccluded ? 8.0 : 1.0)
      : Infinity;
    const baseVisSigT = visAvail
      ? Math.max(0.5, Number(vision.sigma_tilt_deg ?? 4.0)) * (visOccluded ? 6.0 : 1.0)
      : Infinity;

    const tacSigZ = tacAvail ? Math.max(0.15, Number(tactile.sigma_z_mm ?? 0.6)) : Infinity;
    const tacSigT = tacAvail ? Math.max(0.3, Number(tactile.sigma_tilt_deg ?? 1.5)) : Infinity;

    let mahalanobis_d = null;
    let conflict = false;
    let visInflation = 1.0;

    if (visAvail && tacAvail && !visOccluded) {
      const diffZ = Math.abs(vision.z_mm - tactile.z_mm);
      const combSig = Math.hypot(baseVisSigZ, tacSigZ);
      mahalanobis_d = Number((diffZ / Math.max(1e-6, combSig)).toFixed(2));
      if (mahalanobis_d > conflictThresh) {
        conflict = true;
        // Robustly down-weight stale/outlier vision when firm tactile contact disagrees.
        visInflation = 1 + Math.pow(mahalanobis_d / 1.5, 2);
      }
    }

    const lamVZ = visAvail ? 1 / ((baseVisSigZ * visInflation) ** 2) : 0;
    const lamTZ = tacAvail ? 1 / (tacSigZ ** 2) : 0;
    const lamSumZ = lamVZ + lamTZ;

    const lamVT = visAvail ? 1 / ((baseVisSigT * visInflation) ** 2) : 0;
    const lamTT = tacAvail ? 1 / (tacSigT ** 2) : 0;
    const lamSumT = lamVT + lamTT;

    const zPost = (lamVZ * (vision?.z_mm ?? 0) + lamTZ * (tactile?.z_mm ?? 0)) / lamSumZ;
    const tPost = (lamVT * (vision?.tilt_deg ?? 0) + lamTT * (tactile?.tilt_deg ?? 0)) / lamSumT;
    const sigPostZ = Math.sqrt(1 / lamSumZ);
    const sigPostT = Math.sqrt(1 / lamSumT);

    const status = conflict ? 'VISION_TACTILE_CONFLICT'
      : visOccluded && tacAvail ? 'TACTILE_DOMINANT_OCCLUDED'
        : !tacAvail ? 'VISION_ONLY_APPROACH'
          : !visAvail ? 'TACTILE_ONLY'
            : 'FUSED_NOMINAL';

    return {
      status,
      z_mm: Number(zPost.toFixed(3)),
      tilt_deg: Number(tPost.toFixed(3)),
      sigma_z_mm: Number(sigPostZ.toFixed(3)),
      sigma_tilt_deg: Number(sigPostT.toFixed(3)),
      vision_weight: Number((lamVZ / lamSumZ).toFixed(3)),
      tactile_weight: Number((lamTZ / lamSumZ).toFixed(3)),
      mahalanobis_d,
      conflict,
      disclaimer: DISCLAIMER
    };
  }

  /**
   * Deterministic research simulator comparing vision-only vs visuo-tactile fusion
   * under camera occlusion blackout and stale vision hallucination.
   */
  class OcclusionSimulator {
    constructor(opts = {}) {
      this.cfg = {
        mode: opts.mode ?? 'occlusion_blackout', // 'occlusion_blackout' | 'stale_vision_conflict' | 'clear_dual_modal'
        dt_ms: opts.dt_ms ?? 25
      };
      this.reset();
    }

    reset(override = null) {
      if (override) this.cfg = { ...this.cfg, ...override };
      this.t_ms = 0;
      this.stepIdx = 0;
      this.seed = 0x2468ace1;
    }

    _noise() {
      this.seed = (this.seed + 0x6D2B79F5) | 0;
      let t = Math.imul(this.seed ^ (this.seed >>> 15), 1 | this.seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return (((t ^ (t >>> 14)) >>> 0) / 4294967296 - 0.5) * 2;
    }

    step() {
      const c = this.cfg;
      const t_s = this.t_ms / 1000;
      // Ground-truth object vertical shift & tilt during in-hand adjustment
      const zTrue = 4.5 * Math.sin(1.4 * t_s);
      const tiltTrue = 8.0 * Math.sin(1.1 * t_s);
      const inContact = t_s >= 0.35;

      const occluded = c.mode === 'occlusion_blackout' && t_s >= 0.8 && t_s <= 2.4;
      const staleConflict = c.mode === 'stale_vision_conflict' && t_s >= 0.9;

      const visNoise = this._noise();
      const visZ = occluded
        ? zTrue + 14.0 * Math.sin(2.5 * t_s) + 4.5 * visNoise
        : staleConflict
          ? -10.5 + 0.8 * visNoise // Camera frozen on wrong pre-shift position!
          : zTrue + 1.8 * visNoise;
      const visTilt = occluded ? tiltTrue + 16.0 * visNoise : staleConflict ? -12.0 : tiltTrue + 2.2 * visNoise;

      const vision = {
        z_mm: Number(visZ.toFixed(3)),
        tilt_deg: Number(visTilt.toFixed(3)),
        sigma_z_mm: 2.2,
        sigma_tilt_deg: 3.0,
        occluded
      };
      const tactile = inContact
        ? {
          has_contact: true,
          z_mm: Number((zTrue + 0.35 * this._noise()).toFixed(3)),
          tilt_deg: Number((tiltTrue + 0.7 * this._noise()).toFixed(3)),
          sigma_z_mm: 0.55,
          sigma_tilt_deg: 1.2,
          total_normal_N: 4.0
        }
        : { has_contact: false, z_mm: null, tilt_deg: null, sigma_z_mm: Infinity, sigma_tilt_deg: Infinity, total_normal_N: 0 };

      const fused = fuse(vision, tactile);
      const visionErr = Math.abs(vision.z_mm - zTrue);
      const fusedErr = fused.z_mm !== null ? Math.abs(fused.z_mm - zTrue) : null;

      const out = {
        t_ms: this.t_ms,
        ground_truth: { z_mm: Number(zTrue.toFixed(3)), tilt_deg: Number(tiltTrue.toFixed(3)) },
        vision,
        tactile,
        fused,
        vision_err_mm: Number(visionErr.toFixed(3)),
        fused_err_mm: fusedErr === null ? null : Number(fusedErr.toFixed(3))
      };
      this.t_ms += c.dt_ms;
      this.stepIdx++;
      return out;
    }
  }

  return { extractTactilePose, fuse, OcclusionSimulator, DISCLAIMER };
})(typeof module !== 'undefined' ? require('./grip') : Grip);
if (typeof module !== 'undefined') module.exports = VisuoTactile;
