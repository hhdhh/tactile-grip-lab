// Transient Thermal-Tactile Contact & Material Effusivity Estimator (Carslaw-Jaeger 2-Body Model).
// Infers candidate thermal effusivity brackets e = sqrt(k*rho*cp) from heated-fingertip contact
// temperature drop & surface heat flux, refuses to guess when |Delta T| is insufficient, and
// latches fail-closed HOT_SURFACE_HAZARD alerts for TactileSafetyShield integration.
// DISCLAIMER: Candidate thermal effusivity bracket only — not certified material ID or burn protection.
'use strict';
const Thermal = (() => {
  const DISCLAIMER = 'thermal_effusivity_candidate_bracket_not_certified_material_or_safety_proof';
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  // Nominal literature thermal effusivity values e = sqrt(k * rho * c_p) [W * s^(1/2) / (m^2 * K)]
  const MATERIALS = Object.freeze({
    aluminum: Object.freeze({
      id: 'aluminum',
      short: '金属铝块',
      bracket: 'HIGH_CONDUCTIVITY_METAL',
      effusivity: 24000,
      default_temp_C: 22.0,
      note: '极高导热与蓄热系数，指腹接触后瞬时降温最快、热流峰值最高'
    }),
    stainless_steel: Object.freeze({
      id: 'stainless_steel',
      short: '不锈钢件',
      bracket: 'MEDIUM_HIGH_METAL',
      effusivity: 7600,
      default_temp_C: 22.0,
      note: '中高热蓄积系数，降温速度显著快于玻璃但缓于铝/铜'
    }),
    soda_glass: Object.freeze({
      id: 'soda_glass',
      short: '钠钙玻璃杯',
      bracket: 'CERAMIC_GLASS',
      effusivity: 1500,
      default_temp_C: 22.0,
      note: '中等热蓄积系数，瞬态温降幅度介于金属与塑料/木材之间'
    }),
    hard_wood: Object.freeze({
      id: 'hard_wood',
      short: '硬木/聚合物',
      bracket: 'POLYMER_WOOD',
      effusivity: 520,
      default_temp_C: 22.0,
      note: '较低热蓄积系数，接触温降平缓，摸起来明显偏“温”'
    }),
    silicone_foam: Object.freeze({
      id: 'silicone_foam',
      short: '硅胶/泡棉绝热体',
      bracket: 'INSULATOR_FOAM',
      effusivity: 180,
      default_temp_C: 22.0,
      note: '极低热蓄积系数，几乎不从指腹吸热，热流迅速衰减'
    })
  });

  function listMaterials() {
    return Object.values(MATERIALS).map(m => ({ ...m }));
  }

  function getMaterial(id) {
    return MATERIALS[id] ? { ...MATERIALS[id] } : null;
  }

  function classifyEffusivity(eHat) {
    if (!Number.isFinite(eHat) || eHat <= 0) return 'INSUFFICIENT_DATA';
    if (eHat >= 12000) return 'HIGH_CONDUCTIVITY_METAL';
    if (eHat >= 3800) return 'MEDIUM_HIGH_METAL';
    if (eHat >= 900) return 'CERAMIC_GLASS';
    if (eHat >= 320) return 'POLYMER_WOOD';
    return 'INSULATOR_FOAM';
  }

  function contactRiseFactor(tSec, normalN) {
    const tau = 0.22 / Math.sqrt(Math.max(0.4, (normalN || 3.0) / 3.0));
    const rise = 1 - Math.exp(-Math.max(0, tSec) / tau);
    const heaterRecovery = 1 - 0.10 * (1 - Math.exp(-Math.max(0, tSec) / 4.0));
    return { tau, factor: rise * heaterRecovery, rise };
  }

  class ThermalContactEstimator {
    constructor(opts = {}) {
      this.cfg = {
        finger_effusivity: Number(opts.finger_effusivity ?? 620),
        finger_rest_temp_C: Number(opts.finger_rest_temp_C ?? 34.0),
        ambient_temp_C: Number(opts.ambient_temp_C ?? 22.0),
        min_delta_T_C: Number(opts.min_delta_T_C ?? 2.5),
        burn_temp_C: Number(opts.burn_temp_C ?? 46.0),
        reverse_flux_alarm_W_m2: Number(opts.reverse_flux_alarm_W_m2 ?? -1800)
      };
      this.reset();
    }

    reset() {
      this.contact_start_ms = null;
      this.log_e_ema = null;
      this.samples = 0;
      this.hazard_latched = false;
      this.hazard_reason = null;
      this.peak_temp_C = this.cfg.finger_rest_temp_C;
      this.min_temp_C = this.cfg.finger_rest_temp_C;
      this.peak_abs_flux_W_m2 = 0;
    }

    update(obs = {}) {
      const tMs = Number(obs.t_ms ?? 0);
      const tf = Number(obs.finger_temp_C ?? this.cfg.finger_rest_temp_C);
      const flux = Number(obs.heat_flux_W_m2 ?? 0);
      const normalN = Number(obs.normal_N ?? 3.5);
      const tAmb = Number(obs.ambient_temp_C ?? this.cfg.ambient_temp_C);
      const tRest = Number(obs.finger_rest_temp_C ?? this.cfg.finger_rest_temp_C);
      const inContact = obs.in_contact !== undefined ? Boolean(obs.in_contact) : normalN > 0.3;

      if (!Number.isFinite(tf) || !Number.isFinite(flux)) {
        this.hazard_latched = true;
        this.hazard_reason = 'NON_FINITE_THERMAL_SENSOR';
      } else {
        this.peak_temp_C = Math.max(this.peak_temp_C, tf);
        this.min_temp_C = Math.min(this.min_temp_C, tf);
        this.peak_abs_flux_W_m2 = Math.max(this.peak_abs_flux_W_m2, Math.abs(flux));
      }

      // Fail-closed thermal burn / hot-surface hazard check (latches until reset)
      if (!this.hazard_latched) {
        if (tf >= this.cfg.burn_temp_C) {
          this.hazard_latched = true;
          this.hazard_reason = 'OVER_TEMPERATURE_LIMIT';
        } else if (flux <= this.cfg.reverse_flux_alarm_W_m2 && tf > tRest + 3.0) {
          this.hazard_latched = true;
          this.hazard_reason = 'RAPID_HOT_SURFACE_HEATING';
        }
      }

      if (this.hazard_latched) {
        return {
          status: 'HOT_SURFACE_HAZARD',
          material_bracket: 'HOT_SURFACE_HAZARD',
          thermal_hazard: true,
          hazard_reason: this.hazard_reason,
          finger_temp_C: Number(tf.toFixed(2)),
          heat_flux_W_m2: Number(flux.toFixed(1)),
          effusivity_hat: null,
          effusivity_ci: null,
          confidence: 1.0,
          contact_duration_s: this.contact_start_ms === null ? 0 : Number(((tMs - this.contact_start_ms) / 1000).toFixed(2)),
          disclaimer: DISCLAIMER
        };
      }

      if (!inContact) {
        return {
          status: 'NO_CONTACT',
          material_bracket: 'NO_CONTACT',
          thermal_hazard: false,
          hazard_reason: null,
          finger_temp_C: Number(tf.toFixed(2)),
          heat_flux_W_m2: Number(flux.toFixed(1)),
          effusivity_hat: null,
          effusivity_ci: null,
          confidence: 0,
          contact_duration_s: 0,
          disclaimer: DISCLAIMER
        };
      }

      if (this.contact_start_ms === null) this.contact_start_ms = tMs;
      const dtSec = Math.max(0, (tMs - this.contact_start_ms) / 1000);
      const deltaT = tRest - tAmb;

      // Honest refusal when ambient/object temperature is too close to finger resting temperature
      const observedDrop = Math.abs(tRest - tf);
      if (Math.abs(deltaT) < this.cfg.min_delta_T_C || (dtSec >= 0.6 && observedDrop < 0.35 && Math.abs(flux) < 90)) {
        return {
          status: 'INSUFFICIENT_DELTA_T',
          material_bracket: 'INSUFFICIENT_DELTA_T',
          thermal_hazard: false,
          hazard_reason: null,
          finger_temp_C: Number(tf.toFixed(2)),
          heat_flux_W_m2: Number(flux.toFixed(1)),
          effusivity_hat: null,
          effusivity_ci: null,
          confidence: 0,
          contact_duration_s: Number(dtSec.toFixed(2)),
          disclaimer: DISCLAIMER
        };
      }

      const { factor, rise } = contactRiseFactor(dtSec, normalN);
      if (dtSec >= 0.25 && factor > 0.4) {
        const ef = this.cfg.finger_effusivity;
        // 1) Temperature-ratio inverse estimate
        const rawRatio = (tRest - tf) / (deltaT * factor);
        const rTemp = clamp(rawRatio, 0.04, 0.992);
        const eTemp = ef * (rTemp / (1 - rTemp));

        // 2) Surface heat-flux inverse estimate (secondary physical channel)
        let eCombined = eTemp;
        if (Math.abs(flux) > 30 && rise > 0.4) {
          const eEffQ = Math.abs(flux) * Math.sqrt(Math.PI * (dtSec + 0.08)) / (Math.abs(deltaT) * rise);
          if (eEffQ > 10 && eEffQ < ef * 0.995) {
            const eFlux = (ef * eEffQ) / Math.max(1e-3, ef - eEffQ);
            // Fuse in log space (temperature channel weighted 0.72, flux channel 0.28)
            eCombined = Math.exp(0.72 * Math.log(clamp(eTemp, 40, 60000)) + 0.28 * Math.log(clamp(eFlux, 40, 60000)));
          }
        }

        const logE = Math.log(clamp(eCombined, 40, 60000));
        this.samples += 1;
        this.log_e_ema = this.log_e_ema === null ? logE : (0.78 * this.log_e_ema + 0.22 * logE);
      }

      const ready = this.samples >= 6 && this.log_e_ema !== null;
      const eHat = this.log_e_ema !== null ? Math.exp(this.log_e_ema) : null;
      const conf = ready ? clamp(0.45 + 0.55 * (1 - Math.exp(-this.samples / 18)), 0, 0.96) : clamp(this.samples / 12, 0, 0.4);
      const bracket = ready ? classifyEffusivity(eHat) : 'SAMPLING_TRANSIENT';
      const relSpan = 0.35 - 0.18 * conf;

      return {
        status: ready ? 'IDENTIFIED_BRACKET' : 'SAMPLING_TRANSIENT',
        material_bracket: bracket,
        thermal_hazard: false,
        hazard_reason: null,
        finger_temp_C: Number(tf.toFixed(2)),
        heat_flux_W_m2: Number(flux.toFixed(1)),
        effusivity_hat: eHat !== null ? Math.round(eHat) : null,
        effusivity_ci: eHat !== null ? [Math.round(eHat * (1 - relSpan)), Math.round(eHat * (1 + relSpan))] : null,
        confidence: Number(conf.toFixed(2)),
        contact_duration_s: Number(dtSec.toFixed(2)),
        disclaimer: DISCLAIMER
      };
    }
  }

  class ThermalContactSimulator {
    constructor(opts = {}) {
      const scenario = opts.scenario || 'aluminum';
      const mat = MATERIALS[scenario] || MATERIALS.soda_glass;
      const isHot = scenario === 'hot_coffee_cup';
      const isEquil = scenario === 'body_temp_ambiguous';
      this.cfg = {
        scenario,
        material_id: isHot ? 'soda_glass' : isEquil ? 'soda_glass' : mat.id,
        true_effusivity: isHot ? 1500 : isEquil ? 1500 : mat.effusivity,
        expected_bracket: isHot ? 'HOT_SURFACE_HAZARD' : isEquil ? 'INSUFFICIENT_DELTA_T' : mat.bracket,
        object_temp_C: Number(opts.object_temp_C ?? (isHot ? 72.0 : isEquil ? 33.4 : mat.default_temp_C)),
        finger_rest_temp_C: Number(opts.finger_rest_temp_C ?? 34.0),
        finger_effusivity: Number(opts.finger_effusivity ?? 620),
        ambient_temp_C: Number(opts.ambient_temp_C ?? (isEquil ? 33.4 : 22.0)),
        normal_N: Number(opts.normal_N ?? 4.0),
        dt_ms: Number(opts.dt_ms ?? 25),
        contact_at_ms: Number(opts.contact_at_ms ?? 200)
      };
      this.estimator = new ThermalContactEstimator({
        finger_effusivity: this.cfg.finger_effusivity,
        finger_rest_temp_C: this.cfg.finger_rest_temp_C,
        ambient_temp_C: this.cfg.ambient_temp_C
      });
      this.reset();
    }

    reset() {
      this.t_ms = 0;
      this.stepIdx = 0;
      this.estimator.reset();
    }

    step() {
      const t = this.t_ms;
      const inContact = t >= this.cfg.contact_at_ms;
      const dtSec = inContact ? (t - this.cfg.contact_at_ms) / 1000 : 0;
      const ef = this.cfg.finger_effusivity;
      const eo = this.cfg.true_effusivity;
      const tRest = this.cfg.finger_rest_temp_C;
      const tObj = this.cfg.object_temp_C;

      let tf = tRest;
      let flux = 0;
      if (inContact) {
        const tEq = (ef * tRest + eo * tObj) / (ef + eo);
        const { factor, rise } = contactRiseFactor(dtSec, this.cfg.normal_N);
        // Deterministic tiny micro-noise (+/- 0.04 C) so repeated runs are 100% reproducible
        const noiseC = 0.04 * Math.sin(this.stepIdx * 1.73);
        tf = tRest - (tRest - tEq) * factor + noiseC;
        const eEff = (ef * eo) / (ef + eo);
        flux = (eEff * (tRest - tObj) / Math.sqrt(Math.PI * (dtSec + 0.08))) * rise;
      }

      const est = this.estimator.update({
        t_ms: t,
        finger_temp_C: tf,
        heat_flux_W_m2: flux,
        normal_N: inContact ? this.cfg.normal_N : 0,
        ambient_temp_C: this.cfg.ambient_temp_C,
        finger_rest_temp_C: tRest,
        in_contact: inContact
      });

      this.t_ms += this.cfg.dt_ms;
      this.stepIdx += 1;
      return {
        t_ms: t,
        scenario: this.cfg.scenario,
        in_contact: inContact,
        normal_N: inContact ? this.cfg.normal_N : 0,
        object_temp_C: tObj,
        true_effusivity: eo,
        expected_bracket: this.cfg.expected_bracket,
        estimate: est,
        disclaimer: DISCLAIMER
      };
    }

    run(steps = 90) {
      let last = null;
      for (let i = 0; i < steps; i++) last = this.step();
      return last;
    }
  }

  function runThermalBenchmark() {
    const scenarios = ['aluminum', 'stainless_steel', 'soda_glass', 'hard_wood', 'silicone_foam', 'hot_coffee_cup', 'body_temp_ambiguous'];
    const rows = scenarios.map(sc => {
      const sim = new ThermalContactSimulator({ scenario: sc });
      const finalSnap = sim.run(90);
      const passed = finalSnap.estimate.material_bracket === finalSnap.expected_bracket;
      return {
        scenario: sc,
        object_temp_C: finalSnap.object_temp_C,
        true_effusivity: finalSnap.true_effusivity,
        estimated_effusivity: finalSnap.estimate.effusivity_hat,
        finger_temp_C: finalSnap.estimate.finger_temp_C,
        expected_bracket: finalSnap.expected_bracket,
        predicted_bracket: finalSnap.estimate.material_bracket,
        thermal_hazard: finalSnap.estimate.thermal_hazard,
        passed
      };
    });
    const passedCount = rows.filter(r => r.passed).length;
    return {
      benchmark: 'Transient Thermal-Tactile Material Effusivity & Burn Hazard Benchmark',
      passed: passedCount,
      total: rows.length,
      accuracy_pct: Number(((passedCount / rows.length) * 100).toFixed(1)),
      scenarios: rows,
      disclaimer: DISCLAIMER
    };
  }

  return {
    MATERIALS,
    listMaterials,
    getMaterial,
    classifyEffusivity,
    ThermalContactEstimator,
    ThermalContactSimulator,
    runThermalBenchmark,
    DISCLAIMER
  };
})();

if (typeof module !== 'undefined') module.exports = Thermal;
