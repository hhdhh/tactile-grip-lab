// Deformable Linear Object (DLO / Cable / Wire) tactile orientation extraction,
// PD sliding-following guidance, and fail-closed snag/plug stop guard.
// Zero-dependency pure JS. Read-only perception & guidance hints — never commands actuators.
// DISCLAIMER: Research simulation & diagnostic heuristics only — not hardware-certified.
'use strict';
const Cable = (() => {
  const DISCLAIMER = 'read_only_dlo_cable_tactile_advisor_not_hardware_certified';
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  /**
   * Extract cable lateral offset, principal orientation (2D spatial moments / PCA),
   * effective ridge width, and linearity directly from a calibrated pressure grid.
   */
  function extractCablePose(pad) {
    const grid = pad?.p_Pa;
    const pitch = Number(pad?.pitch_mm ?? 1.5);
    if (!Array.isArray(grid) || !grid.length || !Array.isArray(grid[0])) {
      return { detected: false, offset_mm: 0, angle_deg: 0, width_mm: 0, linearity: 0, peak_kPa: 0, normal_N: 0 };
    }
    const H = grid.length, W = grid[0].length;
    const cellAreaM2 = (pitch * 1e-3) ** 2;
    let wSum = 0, sx = 0, sy = 0, peak = 0, totalN = 0;

    for (let r = 0; r < H; r++) {
      for (let c = 0; c < W; c++) {
        const p = Math.max(0, Number(grid[r][c] || 0));
        totalN += p * cellAreaM2;
        if (p > peak) peak = p;
        if (p >= 1500) {
          const x = (c + 0.5) * pitch;
          const y = (r + 0.5) * pitch;
          wSum += p;
          sx += p * x;
          sy += p * y;
        }
      }
    }

    if (wSum < 5000 || totalN < 0.08) {
      return {
        detected: false,
        offset_mm: 0,
        angle_deg: 0,
        width_mm: 0,
        linearity: 0,
        peak_kPa: Number((peak / 1000).toFixed(1)),
        normal_N: Number(totalN.toFixed(3))
      };
    }

    const cx = sx / wSum;
    const cy = sy / wSum;
    const midY = (H * pitch) / 2;
    let cxx = 0, cyy = 0, cxy = 0;
    for (let r = 0; r < H; r++) {
      for (let c = 0; c < W; c++) {
        const p = Math.max(0, Number(grid[r][c] || 0));
        if (p >= 1500) {
          const dx = (c + 0.5) * pitch - cx;
          const dy = (r + 0.5) * pitch - cy;
          cxx += p * dx * dx;
          cyy += p * dy * dy;
          cxy += p * dx * dy;
        }
      }
    }
    cxx /= wSum;
    cyy /= wSum;
    cxy /= wSum;

    const tr = cxx + cyy;
    const disc = Math.sqrt(Math.max(0, (cxx - cyy) ** 2 + 4 * cxy * cxy));
    const lam1 = (tr + disc) / 2;
    const lam2 = Math.max(0, (tr - disc) / 2);
    const angleRad = 0.5 * Math.atan2(2 * cxy, cxx - cyy);
    const angleDeg = angleRad * (180 / Math.PI);
    const widthMm = 4 * Math.sqrt(lam2);
    const linearity = lam1 > 1e-6 ? clamp(1 - Math.sqrt(lam2 / lam1), 0, 1) : 0;

    return {
      detected: true,
      offset_mm: Number((cy - midY).toFixed(2)),
      angle_deg: Number(angleDeg.toFixed(2)),
      width_mm: Number(widthMm.toFixed(2)),
      linearity: Number(linearity.toFixed(3)),
      centroid_mm: [Number(cx.toFixed(2)), Number(cy.toFixed(2))],
      peak_kPa: Number((peak / 1000).toFixed(1)),
      normal_N: Number(totalN.toFixed(3))
    };
  }

  /**
   * Synthesize a realistic 2D tactile pressure pad for a cable ridge (or connector plug bulge).
   */
  function synthesizeCablePad(opts = {}) {
    const H = opts.rows ?? 16;
    const W = opts.cols ?? 20;
    const pitch = opts.pitch_mm ?? 1.5;
    const offset = Number(opts.offset_mm ?? 0);
    const angleRad = (Number(opts.angle_deg ?? 0) * Math.PI) / 180;
    const radiusMm = Number(opts.radius_mm ?? 1.45);
    const normalN = Math.max(0, Number(opts.normal_N ?? 2.8));
    const plugFactor = clamp(Number(opts.plug_factor ?? 0), 0, 1);

    const cx = (W * pitch) / 2;
    const cy = (H * pitch) / 2 + offset;
    const cosA = Math.cos(angleRad), sinA = Math.sin(angleRad);
    const raw = [];
    let rawSum = 0;

    for (let r = 0; r < H; r++) {
      const row = [];
      for (let c = 0; c < W; c++) {
        const dx = (c + 0.5) * pitch - cx;
        const dy = (r + 0.5) * pitch - cy;
        // Perpendicular distance to cable centerline
        const dPerp = -dx * sinA + dy * cosA;
        const dAlong = dx * cosA + dy * sinA;
        const effRad = radiusMm * (1 + 2.4 * plugFactor);
        let val = Math.exp(-0.5 * (dPerp / effRad) ** 2);
        // Gentle pad-edge roll-off along cable axis
        val *= Math.exp(-0.5 * (dAlong / (W * pitch * 0.44)) ** 2);
        // Plug / knot isotropic bulge
        if (plugFactor > 0.05) {
          const r2 = dx * dx + dy * dy;
          val = (1 - plugFactor) * val + plugFactor * Math.exp(-0.5 * r2 / (4.4 * 4.4));
        }
        row.push(val);
        rawSum += val;
      }
      raw.push(row);
    }

    const cellAreaM2 = (pitch * 1e-3) ** 2;
    const scale = rawSum > 1e-9 && normalN > 0 ? normalN / (rawSum * cellAreaM2) : 0;
    const p_Pa = raw.map(row => row.map(v => Number((v * scale).toFixed(1))));
    return { id: opts.id || 'L', status: 'ok', pitch_mm: pitch, p_Pa };
  }

  /**
   * Evaluate cable sliding state and produce read-only steering & fail-closed halt hints.
   */
  function evaluateCableSlide(pose, obs = {}, cfg = {}) {
    const maxTension = Number(cfg.max_tension_N ?? 4.5);
    const targetGrip = Number(cfg.target_grip_N ?? 2.8);
    const padHalfH = Number(cfg.pad_half_h_mm ?? 11.0);
    const plugWidth = Number(cfg.plug_width_mm ?? 10.2);

    const tension = Math.max(0, Number(obs.tension_N ?? 0));
    let state = 'CENTERED_SLIDE';
    let stop_sliding = false;

    if (!pose || !pose.detected || Math.abs(pose.offset_mm) >= padHalfH * 0.90) {
      state = 'LOST_CABLE';
      stop_sliding = true;
    } else if (tension >= maxTension) {
      state = 'SNAG_STOP';
      stop_sliding = true;
    } else if (pose.width_mm >= plugWidth && pose.linearity <= 0.55) {
      state = 'PLUG_REACHED';
      stop_sliding = true;
    } else if (Math.abs(pose.offset_mm) >= 2.2 || Math.abs(pose.angle_deg) >= 12.0) {
      state = 'DRIFT_STEER';
    }

    const steer_y_mm = stop_sliding ? 0 : clamp(pose.offset_mm * 0.55, -4.0, 4.0);
    const steer_pitch_deg = stop_sliding ? 0 : clamp(pose.angle_deg * 0.60, -20, 20);
    const recommended_grip_N = stop_sliding ? null : Number(clamp(targetGrip + tension * 0.12, 1.8, 4.5).toFixed(2));

    return {
      state,
      stop_sliding,
      tension_N: Number(tension.toFixed(2)),
      max_tension_N: maxTension,
      pose,
      hints: {
        steer_y_mm: Number(steer_y_mm.toFixed(2)),
        steer_pitch_deg: Number(steer_pitch_deg.toFixed(2)),
        recommended_grip_N
      },
      disclaimer: DISCLAIMER
    };
  }

  /**
   * Closed-loop DLO cable-following research simulator.
   * Scenarios: 's_curve_routing' | 'knot_snag_guard' | 'plug_endpoint_detect'
   * Modes:     'tactile_pd_follow' | 'blind_straight_pull'
   */
  class CableFollowSimulator {
    constructor(opts = {}) {
      this.cfg = {
        scenario: opts.scenario ?? 's_curve_routing',
        mode: opts.mode ?? 'tactile_pd_follow',
        target_length_mm: opts.target_length_mm ?? 135,
        slide_speed_mm_s: opts.slide_speed_mm_s ?? 42,
        snag_at_mm: opts.snag_at_mm ?? 68,
        plug_at_mm: opts.plug_at_mm ?? 84,
        max_tension_N: opts.max_tension_N ?? 4.5,
        dt_ms: opts.dt_ms ?? 25
      };
      this.reset();
    }

    reset(override = null) {
      if (override) this.cfg = { ...this.cfg, ...override };
      this.t_ms = 0;
      this.s_mm = 0;
      this.grip_y_mm = 0;
      this.grip_pitch_deg = 0;
      this.grip_N = 2.8;
      this.tension_N = 0.85;
      this.max_tension_N = 0.85;
      this.max_abs_offset_mm = 0;
      this.lost = false;
      this.snag_protected = false;
      this.cable_damaged = false;
      this.plug_detected = false;
      this.completed = false;
    }

    cablePath(s) {
      if (this.cfg.scenario === 's_curve_routing') {
        const y = 18.0 * Math.sin(s / 24.0);
        const dyds = (18.0 / 24.0) * Math.cos(s / 24.0);
        return { y_mm: y, angle_deg: Math.atan(dyds) * (180 / Math.PI) };
      }
      const y = 5.5 * Math.sin(s / 28.0);
      const dyds = (5.5 / 28.0) * Math.cos(s / 28.0);
      return { y_mm: y, angle_deg: Math.atan(dyds) * (180 / Math.PI) };
    }

    step() {
      const c = this.cfg;
      const dt = c.dt_ms / 1000;
      this.t_ms += c.dt_ms;

      const pathPt = this.cablePath(this.s_mm);
      const relOffset = pathPt.y_mm - this.grip_y_mm;
      const relAngle = clamp(pathPt.angle_deg - this.grip_pitch_deg, -55, 55);

      const inPlug = c.scenario === 'plug_endpoint_detect' && this.s_mm >= c.plug_at_mm;
      const plugFactor = inPlug ? clamp((this.s_mm - c.plug_at_mm + 4) / 8, 0.75, 1.0) : 0;
      const inSnag = c.scenario === 'knot_snag_guard' && this.s_mm >= c.snag_at_mm;

      const pad = synthesizeCablePad({
        offset_mm: relOffset,
        angle_deg: relAngle,
        normal_N: Math.abs(relOffset) >= 12.5 ? 0 : this.grip_N,
        plug_factor: plugFactor
      });
      const pose = extractCablePose(pad);

      if (inSnag) {
        const penetration = Math.max(0.4, this.s_mm - c.snag_at_mm + 1.0);
        this.tension_N = Math.min(18.0, 1.1 + penetration * 4.2);
      } else if (Math.abs(relOffset) >= 12.5) {
        this.tension_N = 0.05;
      } else {
        this.tension_N = 0.85 + Math.abs(relAngle) * 0.025 + Math.abs(relOffset) * 0.05 + plugFactor * 1.4;
      }
      this.max_tension_N = Math.max(this.max_tension_N, this.tension_N);
      if (pose.detected) this.max_abs_offset_mm = Math.max(this.max_abs_offset_mm, Math.abs(pose.offset_mm));

      const evalOut = evaluateCableSlide(pose, { tension_N: this.tension_N, normal_N: this.grip_N }, { max_tension_N: c.max_tension_N });

      if (evalOut.state === 'LOST_CABLE') this.lost = true;
      if (evalOut.state === 'PLUG_REACHED' && c.mode === 'tactile_pd_follow') this.plug_detected = true;
      if (evalOut.state === 'SNAG_STOP' && c.mode === 'tactile_pd_follow') this.snag_protected = true;
      if (this.tension_N >= 9.5) this.cable_damaged = true;

      const halted = this.completed || (c.mode === 'tactile_pd_follow' && evalOut.stop_sliding) || this.lost;
      if (!halted) {
        if (c.mode === 'tactile_pd_follow') {
          this.grip_y_mm += evalOut.hints.steer_y_mm * 0.55;
          this.grip_pitch_deg += evalOut.hints.steer_pitch_deg * 0.55;
          if (evalOut.hints.recommended_grip_N !== null) this.grip_N = evalOut.hints.recommended_grip_N;
          this.s_mm = Math.min(c.target_length_mm, this.s_mm + c.slide_speed_mm_s * dt);
        } else {
          // Blind straight pull ignores tactile cable offset, orientation, and snag tension!
          const adv = inSnag ? c.slide_speed_mm_s * 0.14 : c.slide_speed_mm_s;
          this.s_mm = Math.min(c.target_length_mm, this.s_mm + adv * dt);
        }
        if (this.s_mm >= c.target_length_mm - 0.5 && !this.lost && !this.cable_damaged) {
          this.completed = true;
        }
      }

      return {
        t_ms: this.t_ms,
        scenario: c.scenario,
        mode: c.mode,
        s_mm: Number(this.s_mm.toFixed(1)),
        target_length_mm: c.target_length_mm,
        grip_y_mm: Number(this.grip_y_mm.toFixed(2)),
        cable_y_mm: Number(pathPt.y_mm.toFixed(2)),
        grip_pitch_deg: Number(this.grip_pitch_deg.toFixed(1)),
        grip_N: Number(this.grip_N.toFixed(2)),
        max_tension_N: Number(this.max_tension_N.toFixed(2)),
        max_abs_offset_mm: Number(this.max_abs_offset_mm.toFixed(2)),
        lost: this.lost,
        snag_protected: this.snag_protected,
        cable_damaged: this.cable_damaged,
        plug_detected: this.plug_detected,
        completed: this.completed,
        pad,
        eval: evalOut
      };
    }

    run(steps = 140) {
      let last;
      for (let i = 0; i < steps; i++) last = this.step();
      return last;
    }
  }

  return {
    extractCablePose,
    synthesizeCablePad,
    evaluateCableSlide,
    CableFollowSimulator,
    DISCLAIMER
  };
})();

if (typeof module !== 'undefined') module.exports = Cable;
