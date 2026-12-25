// Tactile precision peg-in-hole assembly monitor (Whitney jamming & wedging guard).
// Zero-dependency pure JS. Read-only force/moment diagnosis & compliant guidance hints.
// DISCLAIMER: Research simulation & diagnostic heuristics only — never commands actuators.
'use strict';
const Assembly = (() => {
  const DISCLAIMER = 'read_only_assembly_jamming_wedging_advisor_not_hardware_certified';
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  /**
   * Evaluate peg-in-hole contact state, Whitney jamming ratio, geometric wedging lock,
   * and read-only compliant alignment hints from measured tactile wrench + depth.
   */
  function evaluateInsertion(obs = {}, geom = {}) {
    const r = Number(geom.peg_radius_mm ?? 6.0);
    const clearance = Number(geom.clearance_mm ?? 0.25);
    const chamfer = Number(geom.chamfer_mm ?? 1.8);
    const targetDepth = Number(geom.target_depth_mm ?? 18.0);
    const mu = Number(geom.mu ?? 0.28);
    const maxAxial = Number(geom.max_axial_N ?? 12.0);

    const depth = Math.max(0, Number(obs.depth_mm ?? 0));
    const fz = Math.max(0, Number(obs.axial_force_N ?? 0));
    const fx = Number(obs.lateral_force_N ?? 0);
    const moment = Number(obs.moment_Nmm ?? 0);
    const tiltDeg = Number(obs.tilt_deg ?? 0);

    const inBore = depth > chamfer;
    const twoPointAngleDeg = inBore
      ? Math.max(0.7, Math.atan(clearance / Math.max(0.5, depth - chamfer)) * (180 / Math.PI))
      : 90;
    // Whitney wedging zone: shallow bore depth where two-point friction cones overlap.
    const wedgeDepthLimit = 2 * r * mu * 2.4;
    const inTwoPoint = inBore && Math.abs(tiltDeg) >= twoPointAngleDeg;

    // Normalized Whitney jamming ratio J (>= 1.0 indicates quasi-static jamming boundary).
    const denom = Math.max(0.5, fz);
    const jam_ratio = inBore
      ? (Math.abs(moment) / (r * denom)) * mu + (Math.abs(fx) / denom) * mu * (1 + (depth - chamfer) / (2 * r))
      : 0;

    let phase = 'APPROACH';
    let stop_insertion = false;
    let lateral_nudge_mm = 0;
    let angular_nudge_deg = 0;

    if (depth >= targetDepth - 0.2 && fz <= maxAxial) {
      phase = 'SEATED';
      stop_insertion = true;
    } else if (inTwoPoint && (depth - chamfer) <= wedgeDepthLimit && (fz >= 7.5 || Math.abs(moment) >= 30)) {
      phase = 'WEDGING_LOCK';
      stop_insertion = true;
      angular_nudge_deg = -Math.sign(moment || tiltDeg || 1) * Math.min(2.5, Math.abs(tiltDeg) * 0.5 + 0.6);
    } else if (inBore && (jam_ratio >= 0.85 || fz >= maxAxial)) {
      phase = 'JAMMING_RISK';
      stop_insertion = true;
      angular_nudge_deg = -Math.sign(moment || tiltDeg || 1) * Math.min(1.8, Math.abs(tiltDeg) * 0.4 + 0.4);
      lateral_nudge_mm = -Math.sign(fx || 0) * Math.min(0.6, Math.abs(fx) * 0.08);
    } else if (depth > 0 && depth <= chamfer && Math.abs(fx) >= 0.45) {
      phase = 'CHAMFER_ALIGN';
      lateral_nudge_mm = -Math.sign(fx) * Math.min(1.2, Math.abs(fx) * 0.18);
      if (Math.abs(moment) >= 6) angular_nudge_deg = -Math.sign(moment) * Math.min(1.5, Math.abs(moment) * 0.05);
    } else if (inBore) {
      phase = 'SMOOTH_INSERTION';
      if (Math.abs(moment) >= 5) angular_nudge_deg = -Math.sign(moment) * Math.min(1.0, Math.abs(moment) * 0.04);
    } else if (depth > 0) {
      phase = 'CHAMFER_ALIGN';
    }

    return {
      phase,
      stop_insertion,
      depth_mm: Number(depth.toFixed(2)),
      target_depth_mm: targetDepth,
      axial_force_N: Number(fz.toFixed(2)),
      lateral_force_N: Number(fx.toFixed(2)),
      moment_Nmm: Number(moment.toFixed(2)),
      tilt_deg: Number(tiltDeg.toFixed(2)),
      two_point_contact: inTwoPoint,
      two_point_angle_deg: Number(twoPointAngleDeg.toFixed(2)),
      jam_ratio: Number(jam_ratio.toFixed(3)),
      hints: {
        lateral_nudge_mm: Number(lateral_nudge_mm.toFixed(3)),
        angular_nudge_deg: Number(angular_nudge_deg.toFixed(3))
      },
      disclaimer: DISCLAIMER
    };
  }

  /**
   * Closed-loop research simulator comparing blind position push vs tactile compliant search.
   */
  class InsertionSimulator {
    constructor(opts = {}) {
      this.cfg = {
        mode: opts.mode ?? 'tactile_compliant_search', // 'tactile_compliant_search' | 'blind_position_push'
        init_lat_err_mm: opts.init_lat_err_mm ?? 1.2,
        init_tilt_deg: opts.init_tilt_deg ?? 4.4,
        peg_radius_mm: opts.peg_radius_mm ?? 6.0,
        clearance_mm: opts.clearance_mm ?? 0.25,
        chamfer_mm: opts.chamfer_mm ?? 1.8,
        target_depth_mm: opts.target_depth_mm ?? 18.0,
        mu: opts.mu ?? 0.28,
        dt_ms: opts.dt_ms ?? 25
      };
      this.reset();
    }

    reset(override = null) {
      if (override) this.cfg = { ...this.cfg, ...override };
      this.t_ms = 0;
      this.depth_mm = 0.1;
      this.lat_err_mm = this.cfg.init_lat_err_mm;
      this.tilt_deg = this.cfg.init_tilt_deg;
      this.axial_N = 0.6;
      this.lateral_N = 0;
      this.moment_Nmm = 0;
      this.wedged = false;
      this.seated = false;
      this.max_axial_N = 0;
    }

    step() {
      const c = this.cfg;
      const dt = c.dt_ms / 1000;
      const inBore = this.depth_mm > c.chamfer_mm;

      // Physical contact wrench model from current geometric misalignment
      if (!inBore) {
        const edgeErr = Math.max(0, Math.abs(this.lat_err_mm) - c.clearance_mm);
        this.lateral_N = Math.sign(this.lat_err_mm) * edgeErr * 4.5;
        this.axial_N = 1.2 + edgeErr * 3.8;
        this.moment_Nmm = this.tilt_deg * 3.2 + this.lateral_N * 4.0;
      } else {
        const twoPtDeg = Math.max(0.7, Math.atan(c.clearance_mm / Math.max(0.5, this.depth_mm - c.chamfer_mm)) * (180 / Math.PI));
        const excessTilt = Math.max(0, Math.abs(this.tilt_deg) - twoPtDeg);
        const boreLat = Math.max(0, Math.abs(this.lat_err_mm) - c.clearance_mm);
        this.moment_Nmm = Math.sign(this.tilt_deg || 1) * (excessTilt * 18.0 + boreLat * 9.0);
        this.lateral_N = Math.sign(this.lat_err_mm) * (boreLat * 5.0 + excessTilt * 2.1);
        const baseDrag = 1.6 + 0.08 * this.depth_mm;
        const bindForce = excessTilt > 0.2 ? (excessTilt * 6.5 + (this.wedged ? 12.0 : 0)) : 0;
        this.axial_N = baseDrag + bindForce;
      }

      const evalOut = evaluateInsertion({
        depth_mm: this.depth_mm,
        axial_force_N: this.axial_N,
        lateral_force_N: this.lateral_N,
        moment_Nmm: this.moment_Nmm,
        tilt_deg: this.tilt_deg
      }, c);

      this.max_axial_N = Math.max(this.max_axial_N, this.axial_N);
      if (evalOut.phase === 'WEDGING_LOCK') this.wedged = true;
      if (evalOut.phase === 'SEATED') this.seated = true;

      if (!this.seated) {
        if (c.mode === 'blind_position_push') {
          if (!this.wedged) {
            this.depth_mm = Math.min(c.target_depth_mm, this.depth_mm + 9.5 * dt);
            // Chamfer partially pushes peg laterally, but blind controller never fixes tilt!
            if (this.depth_mm <= c.chamfer_mm) this.lat_err_mm *= 0.92;
          } else {
            // Blind push keeps ramping axial force while geometrically locked!
            this.axial_N = Math.min(28.0, this.axial_N + 1.8);
            this.max_axial_N = Math.max(this.max_axial_N, this.axial_N);
          }
        } else {
          // Tactile compliant search applies lateral & angular compliance before/during advance.
          this.lat_err_mm += evalOut.hints.lateral_nudge_mm * 0.42;
          this.tilt_deg += evalOut.hints.angular_nudge_deg * 0.48;
          if (!evalOut.stop_insertion) {
            const vDown = evalOut.phase === 'CHAMFER_ALIGN' ? 3.5 : 10.5;
            this.depth_mm = Math.min(c.target_depth_mm, this.depth_mm + vDown * dt);
          }
        }
      }

      this.t_ms += c.dt_ms;
      return {
        t_ms: this.t_ms,
        mode: c.mode,
        lat_err_mm: Number(this.lat_err_mm.toFixed(3)),
        max_axial_N: Number(this.max_axial_N.toFixed(2)),
        wedged: this.wedged,
        seated: this.seated,
        eval: evalOut
      };
    }
  }

  return { evaluateInsertion, InsertionSimulator, DISCLAIMER };
})();
if (typeof module !== 'undefined') module.exports = Assembly;
