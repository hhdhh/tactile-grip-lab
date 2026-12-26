// Cross-Sensor Physical Domain Transfer & Online Baseline-Drift / Sensitivity Recalibration.
// Zero dependencies. Performs exact 2D box-integral (area-overlap) conservative remapping
// between heterogeneous tactile arrays (preserving total normal force to <1e-9 N when
// contained) and fail-closed online zero-drift / elastomer-aging gain compensation.
// DISCLAIMER: Read-only software recalibration & domain-transfer module — not hardware-certified.
'use strict';

const Transfer = (() => {
  const DISCLAIMER = 'cross_sensor_physical_transfer_and_recalibration_software_module_not_hardware_certified';

  const SENSOR_ARCHETYPES = Object.freeze({
    optical_16x24: {
      id: 'optical_16x24',
      label: 'Optical High-Res (16x24 @ 1.2mm)',
      rows: 24, cols: 16, pitch_mm: 1.2,
      baseline_drift_Pa: 0, gain_scale: 1.0
    },
    uskin_4x4: {
      id: 'uskin_4x4',
      label: 'Magnetic uSkin (4x4 @ 4.7mm)',
      rows: 4, cols: 4, pitch_mm: 4.7,
      baseline_drift_Pa: 0, gain_scale: 1.0
    },
    fsr_6x8_aged: {
      id: 'fsr_6x8_aged',
      label: 'Aged FSR Pad (6x8 @ 3.0mm, Drift+Aging)',
      rows: 8, cols: 6, pitch_mm: 3.0,
      baseline_drift_Pa: 3200, gain_scale: 0.82
    },
    sparse_3x3_gain: {
      id: 'sparse_3x3_gain',
      label: 'Coarse Skin (3x3 @ 6.0mm, +22% Gain Err)',
      rows: 3, cols: 3, pitch_mm: 6.0,
      baseline_drift_Pa: 1800, gain_scale: 1.22
    }
  });

  function round(v, d = 4) {
    if (!Number.isFinite(v)) return null;
    const f = 10 ** d;
    return Math.round(v * f) / f;
  }

  function padSummary(pad) {
    const rows = pad.p_Pa.length;
    const cols = pad.p_Pa[0].length;
    const d = pad.pitch_mm;
    const cellArea = d * d * 1e-6;
    const W = cols * d;
    const H = rows * d;
    let forceN = 0, peakPa = 0, mx = 0, my = 0;
    for (let r = 0; r < rows; r++) {
      const cy = -H / 2 + (r + 0.5) * d;
      for (let c = 0; c < cols; c++) {
        const p = pad.p_Pa[r][c];
        if (!Number.isFinite(p) || p < 0) throw new Error('INVALID_PRESSURE_CELL');
        const f = p * cellArea;
        forceN += f;
        mx += cxCoord(c, d, W) * f;
        my += cy * f;
        if (p > peakPa) peakPa = p;
      }
    }
    return {
      normal_N: forceN,
      peak_Pa: peakPa,
      cop_mm: forceN > 1e-9 ? [mx / forceN, my / forceN] : [0, 0]
    };
  }

  function cxCoord(c, d, W) {
    return -W / 2 + (c + 0.5) * d;
  }

  /**
   * Exact 2D area-overlap (box-integral) conservative remapping onto a canonical
   * physical millimeter grid. Strictly conserves total normal force whenever the
   * source physical footprint lies inside the canonical window.
   */
  function projectPadToCanonical(pad, targetSpec = {}) {
    if (!pad || !Array.isArray(pad.p_Pa) || !pad.p_Pa.length || !Array.isArray(pad.p_Pa[0])) {
      throw new Error('INVALID_SOURCE_PAD');
    }
    const sRows = pad.p_Pa.length;
    const sCols = pad.p_Pa[0].length;
    const ds = Number(pad.pitch_mm);
    if (!Number.isFinite(ds) || ds <= 0) throw new Error('INVALID_SOURCE_PITCH');

    const tRows = Math.max(1, Math.trunc(Number(targetSpec.rows ?? 12)));
    const tCols = Math.max(1, Math.trunc(Number(targetSpec.cols ?? 12)));
    const dt = Number(targetSpec.pitch_mm ?? 2.5);
    if (!Number.isFinite(dt) || dt <= 0) throw new Error('INVALID_TARGET_PITCH');

    const Ws = sCols * ds, Hs = sRows * ds;
    const Wt = tCols * dt, Ht = tRows * dt;
    const forceGrid = Array.from({ length: tRows }, () => new Array(tCols).fill(0));

    for (let r = 0; r < sRows; r++) {
      const sy0 = -Hs / 2 + r * ds;
      const sy1 = sy0 + ds;
      const trStart = Math.max(0, Math.floor((sy0 + Ht / 2) / dt));
      const trEnd = Math.min(tRows - 1, Math.floor((sy1 + Ht / 2 - 1e-12) / dt));
      for (let c = 0; c < sCols; c++) {
        const p = pad.p_Pa[r][c];
        if (!Number.isFinite(p) || p < 0) throw new Error('INVALID_PRESSURE_CELL');
        if (p === 0) continue;
        const sx0 = -Ws / 2 + c * ds;
        const sx1 = sx0 + ds;
        const tcStart = Math.max(0, Math.floor((sx0 + Wt / 2) / dt));
        const tcEnd = Math.min(tCols - 1, Math.floor((sx1 + Wt / 2 - 1e-12) / dt));
        for (let tr = trStart; tr <= trEnd; tr++) {
          const ty0 = -Ht / 2 + tr * dt;
          const ty1 = ty0 + dt;
          const ovY = Math.max(0, Math.min(sy1, ty1) - Math.max(sy0, ty0));
          if (ovY <= 0) continue;
          for (let tc = tcStart; tc <= tcEnd; tc++) {
            const tx0 = -Wt / 2 + tc * dt;
            const tx1 = tx0 + dt;
            const ovX = Math.max(0, Math.min(sx1, tx1) - Math.max(sx0, tx0));
            if (ovX <= 0) continue;
            forceGrid[tr][tc] += p * (ovX * ovY * 1e-6);
          }
        }
      }
    }

    const tCellArea = dt * dt * 1e-6;
    const p_Pa = forceGrid.map(row => row.map(f => f / tCellArea));
    const canonicalPad = {
      id: pad.id || 'canonical',
      pitch_mm: dt,
      status: pad.status || 'ok',
      p_Pa,
      ...(pad.shear_N !== undefined ? { shear_N: pad.shear_N } : {}),
      ...(pad.twist_Nmm !== undefined ? { twist_Nmm: pad.twist_Nmm } : {})
    };

    const srcStats = padSummary(pad);
    const dstStats = padSummary(canonicalPad);
    const forceErr = Math.abs(dstStats.normal_N - srcStats.normal_N);
    const copShift = Math.hypot(
      dstStats.cop_mm[0] - srcStats.cop_mm[0],
      dstStats.cop_mm[1] - srcStats.cop_mm[1]
    );

    return {
      pad: canonicalPad,
      source_normal_N: srcStats.normal_N,
      canonical_normal_N: dstStats.normal_N,
      force_conservation_error_N: forceErr,
      coverage_ratio: srcStats.normal_N > 1e-9 ? dstStats.normal_N / srcStats.normal_N : 1.0,
      source_cop_mm: srcStats.cop_mm.map(v => round(v, 3)),
      canonical_cop_mm: dstStats.cop_mm.map(v => round(v, 3)),
      cop_shift_mm: round(copShift, 4),
      source_peak_kPa: round(srcStats.peak_Pa / 1000, 2),
      canonical_peak_kPa: round(dstStats.peak_Pa / 1000, 2),
      disclaimer: DISCLAIMER
    };
  }

  class OnlineRecalibrator {
    constructor(opts = {}) {
      this.gain_min = Number(opts.gain_min ?? 0.55);
      this.gain_max = Number(opts.gain_max ?? 1.85);
      this.max_unloaded_Pa = Number(opts.max_unloaded_Pa ?? 12000);
      this.max_unloaded_std_Pa = Number(opts.max_unloaded_std_Pa ?? 2500);
      this.drift_warn_Pa = Number(opts.drift_warn_Pa ?? 2500);
      this.aging_warn_ratio = Number(opts.aging_warn_ratio ?? 0.12);
      this.ema_alpha = Number(opts.ema_alpha ?? 0.5);
      this.reset();
    }

    reset() {
      this.baseline_Pa = null;
      this.gain_factor = 1.0;
      this.unloaded_samples = 0;
      this.ref_samples = 0;
      this.fault = null;
    }

    observeUnloaded(pad) {
      if (!pad || !Array.isArray(pad.p_Pa) || !pad.p_Pa.length) {
        this.fault = 'INVALID_UNLOADED_PAD';
        return this.snapshot();
      }
      const flat = pad.p_Pa.flat();
      if (!flat.every(v => Number.isFinite(v) && v >= 0)) {
        this.fault = 'NON_FINITE_UNLOADED_CELL';
        return this.snapshot();
      }
      const mean = flat.reduce((a, b) => a + b, 0) / flat.length;
      const variance = flat.reduce((a, b) => a + (b - mean) ** 2, 0) / flat.length;
      const std = Math.sqrt(variance);
      const peak = Math.max(...flat);

      // Refuse zeroing if localized contact load is present!
      if (peak > this.max_unloaded_Pa || std > this.max_unloaded_std_Pa) {
        return { ...this.snapshot(), accepted: false, reject_reason: 'CONTACT_DETECTED_REFUSE_ZERO' };
      }

      if (!this.baseline_Pa || this.baseline_Pa.length !== pad.p_Pa.length || this.baseline_Pa[0].length !== pad.p_Pa[0].length) {
        this.baseline_Pa = pad.p_Pa.map(row => row.slice());
      } else {
        const a = this.ema_alpha;
        for (let r = 0; r < pad.p_Pa.length; r++) {
          for (let c = 0; c < pad.p_Pa[0].length; c++) {
            this.baseline_Pa[r][c] = (1 - a) * this.baseline_Pa[r][c] + a * pad.p_Pa[r][c];
          }
        }
      }
      this.unloaded_samples += 1;
      return { ...this.snapshot(), accepted: true, reject_reason: null };
    }

    observeReferenceLoad(pad, referenceNormalN) {
      const refN = Number(referenceNormalN);
      if (!Number.isFinite(refN) || refN < 0.1) {
        this.fault = 'INVALID_REFERENCE_LOAD';
        return this.snapshot();
      }
      const sub = this._subtractBaseline(pad);
      const measuredN = padSummary(sub).normal_N;
      if (!Number.isFinite(measuredN) || measuredN < 0.05) {
        this.fault = 'ZERO_SIGNAL_UNDER_LOAD';
        return this.snapshot();
      }
      const rawGain = refN / measuredN;
      // Fail-closed: extreme gain drift indicates hardware failure, not elastomer aging
      if (rawGain < this.gain_min || rawGain > this.gain_max) {
        this.fault = 'GAIN_OUT_OF_SAFE_BOUNDS';
        return this.snapshot();
      }
      this.gain_factor = this.ref_samples === 0
        ? rawGain
        : (0.4 * this.gain_factor + 0.6 * rawGain);
      this.ref_samples += 1;
      this.fault = null;
      return this.snapshot();
    }

    _subtractBaseline(pad) {
      const p_Pa = pad.p_Pa.map((row, r) => row.map((v, c) => {
        const b = this.baseline_Pa?.[r]?.[c] ?? 0;
        return Math.max(0, v - b);
      }));
      return { ...pad, p_Pa };
    }

    apply(pad) {
      if (this.fault) {
        return { valid: false, status: 'RECALIBRATION_FAULT', fault: this.fault, pad: null, disclaimer: DISCLAIMER };
      }
      const sub = this._subtractBaseline(pad);
      const p_Pa = sub.p_Pa.map(row => row.map(v => v * this.gain_factor));
      const snap = this.snapshot();
      return {
        valid: true,
        status: snap.status,
        fault: null,
        gain_factor: snap.gain_factor,
        max_baseline_Pa: snap.max_baseline_Pa,
        pad: { ...pad, p_Pa },
        disclaimer: DISCLAIMER
      };
    }

    snapshot() {
      const maxBase = this.baseline_Pa ? Math.max(...this.baseline_Pa.flat()) : 0;
      const gainDev = Math.abs(this.gain_factor - 1.0);
      let status = 'NOMINAL';
      if (this.fault) status = 'RECALIBRATION_FAULT';
      else if (gainDev > this.aging_warn_ratio || maxBase > this.drift_warn_Pa) status = 'ELASTOMER_AGING_WARN';
      else if (this.unloaded_samples > 0 || this.ref_samples > 0) status = 'DRIFT_COMPENSATED';
      return {
        status,
        fault: this.fault,
        gain_factor: round(this.gain_factor, 4),
        gain_deviation_pct: round(gainDev * 100, 1),
        max_baseline_Pa: round(maxBase, 1),
        unloaded_samples: this.unloaded_samples,
        ref_samples: this.ref_samples,
        disclaimer: DISCLAIMER
      };
    }
  }

  function synthesizePhysicalLoad(archetypeId, opts = {}) {
    const arch = SENSOR_ARCHETYPES[archetypeId];
    if (!arch) throw new Error(`Unknown sensor archetype: ${archetypeId}`);
    const trueNormalN = Number(opts.true_normal_N ?? 4.2);
    const copX = Number(opts.cop_x_mm ?? 1.8);
    const copY = Number(opts.cop_y_mm ?? -1.2);
    const sigma = Number(opts.sigma_mm ?? 4.2);
    const applyImperfections = opts.apply_imperfections !== false;

    const { rows, cols, pitch_mm: d } = arch;
    const W = cols * d, H = rows * d;
    const cellArea = d * d * 1e-6;
    const weights = Array.from({ length: rows }, (_, r) => {
      const y = -H / 2 + (r + 0.5) * d;
      return Array.from({ length: cols }, (_, c) => {
        const x = -W / 2 + (c + 0.5) * d;
        return Math.exp(-(((x - copX) ** 2 + (y - copY) ** 2) / (2 * sigma * sigma)));
      });
    });
    const wSum = weights.flat().reduce((a, b) => a + b, 0);
    const scale = trueNormalN / Math.max(1e-12, wSum * cellArea);
    const drift = applyImperfections ? arch.baseline_drift_Pa : 0;
    const gain = applyImperfections ? arch.gain_scale : 1.0;

    const p_Pa = weights.map(row => row.map(w => Math.max(0, (w * scale) * gain + drift)));
    const unloaded_p_Pa = Array.from({ length: rows }, () => new Array(cols).fill(drift));
    return {
      archetype: arch,
      loaded_pad: { id: arch.id, pitch_mm: d, status: 'ok', p_Pa, shear_N: [0.0, trueNormalN * 0.35] },
      unloaded_pad: { id: arch.id, pitch_mm: d, status: 'ok', p_Pa: unloaded_p_Pa }
    };
  }

  function runTransferBenchmark() {
    const canonicalSpec = { rows: 12, cols: 12, pitch_mm: 2.5 };
    const trueNormalN = 4.2;
    const trueRequiredN = 3.6;
    const sensors = [];

    for (const id of Object.keys(SENSOR_ARCHETYPES)) {
      const synth = synthesizePhysicalLoad(id, { true_normal_N: trueNormalN, cop_x_mm: 1.8, cop_y_mm: -1.2 });
      const rawStats = padSummary(synth.loaded_pad);
      const naiveErrN = Math.abs(rawStats.normal_N - trueNormalN);
      const naiveDecisionOk = rawStats.normal_N >= trueRequiredN && naiveErrN < 0.25;

      // Online zero-drift + reference-load recalibration + exact 2D box-integral canonical projection
      const recal = new OnlineRecalibrator();
      recal.observeUnloaded(synth.unloaded_pad);
      const refSynth = synthesizePhysicalLoad(id, { true_normal_N: 3.0, cop_x_mm: 0, cop_y_mm: 0 });
      recal.observeReferenceLoad(refSynth.loaded_pad, 3.0);
      const comp = recal.apply(synth.loaded_pad);
      const proj = projectPadToCanonical(comp.pad, canonicalSpec);
      const xferErrN = Math.abs(proj.canonical_normal_N - trueNormalN);
      const xferDecisionOk = proj.canonical_normal_N >= trueRequiredN && xferErrN < 0.05;

      sensors.push({
        id,
        label: synth.archetype.label,
        grid: `${synth.archetype.cols}x${synth.archetype.rows} @ ${synth.archetype.pitch_mm}mm`,
        drift_Pa: synth.archetype.baseline_drift_Pa,
        gain_scale: synth.archetype.gain_scale,
        recal_status: comp.status,
        recal_gain_hat: comp.gain_factor,
        naive: {
          measured_N: round(rawStats.normal_N, 3),
          force_err_N: round(naiveErrN, 3),
          decision_ok: naiveDecisionOk
        },
        canonical_transfer: {
          measured_N: round(proj.canonical_normal_N, 4),
          force_err_N: round(xferErrN, 6),
          conservation_err_N: Number(proj.force_conservation_error_N.toExponential(2)),
          cop_shift_mm: proj.cop_shift_mm,
          decision_ok: xferDecisionOk
        }
      });
    }

    const naivePass = sensors.filter(s => s.naive.decision_ok).length;
    const xferPass = sensors.filter(s => s.canonical_transfer.decision_ok).length;
    const naiveMae = sensors.reduce((a, s) => a + s.naive.force_err_N, 0) / sensors.length;
    const xferMae = sensors.reduce((a, s) => a + s.canonical_transfer.force_err_N, 0) / sensors.length;

    return {
      canonical_grid: `${canonicalSpec.cols}x${canonicalSpec.rows} @ ${canonicalSpec.pitch_mm}mm`,
      true_normal_N: trueNormalN,
      total_sensors: sensors.length,
      summary: {
        naive_transfer: {
          passed: naivePass,
          total: sensors.length,
          agreement_pct: round(100 * naivePass / sensors.length, 1),
          mean_force_mae_N: round(naiveMae, 3)
        },
        physical_canonical_transfer: {
          passed: xferPass,
          total: sensors.length,
          agreement_pct: round(100 * xferPass / sensors.length, 1),
          mean_force_mae_N: round(xferMae, 6)
        }
      },
      sensors,
      disclaimer: DISCLAIMER
    };
  }

  return {
    SENSOR_ARCHETYPES,
    DISCLAIMER,
    padSummary,
    projectPadToCanonical,
    OnlineRecalibrator,
    synthesizePhysicalLoad,
    runTransferBenchmark
  };
})();

if (typeof module !== 'undefined') module.exports = Transfer;
