// Composable read-only tactile analysis pipeline with sandboxed plugin hooks
// and multi-source risk fusion. Preserves all Advisor safety invariants:
// plugins can never mutate core frames/decisions or bypass BLOCK/FAULT vetoes.
'use strict';
const Pipeline = ((lab, wrench, incipient, compliance, hand) => {
  const DISCLAIMER = 'read_only_research_pipeline_not_actuator_controller';

  function deepFreeze(obj) {
    if (obj === null || typeof obj !== 'object' || Object.isFrozen(obj)) return obj;
    Object.freeze(obj);
    for (const k of Object.keys(obj)) deepFreeze(obj[k]);
    return obj;
  }

  function summarizeRisk({ result, analyses, plugins, pluginErrors, criticalNames }) {
    const triggers = [];
    let severity = 0; // 0=SAFE, 1=CAUTION, 2=INTERVENE, 3=HALT_ADVICE
    const add = (sev, source, code, detail) => {
      if (sev > severity) severity = sev;
      triggers.push({ source, code, severity: ['SAFE', 'CAUTION', 'INTERVENE', 'HALT_ADVICE'][sev], detail });
    };

    if (!result || result.state === 'FAULT') {
      add(3, 'advisor', result?.reason || 'FAULT', 'Core advisor faulted');
    } else if (result.state === 'BLOCK') {
      add(3, 'advisor', result.reason || 'BLOCK', 'Core advisor vetoed force adjustment');
    } else if (result.state === 'RAISE') {
      add(2, 'advisor', 'RAISE', 'Normal force below target safety factor');
    } else if (result.state === 'OBSERVE') {
      add(1, 'advisor', result.reason || 'OBSERVE', 'Observe-only mode without closed-loop shear budget');
    } else if (result.state === 'TRIM') {
      add(1, 'advisor', 'TRIM', 'Supported gradual force trim');
    }

    const w = analyses.wrench;
    if (w) {
      if (w.status === 'SLIP_RISK' || w.status === 'TIPPING_RISK') {
        add(3, 'wrench', w.status, `3D wrench risk (torque=${w.torque_residual_mag_Nmm} N·mm)`);
      } else if (w.status === 'FORCE_IMBALANCE') {
        add(2, 'wrench', w.status, '3D net force imbalance');
      } else if (w.status === 'MARGINAL') {
        add(1, 'wrench', w.status, 'Approaching conservative 8-sided friction cone');
      }
    }

    const inc = analyses.incipient;
    if (inc) {
      if (inc.stage === 'MIGRATING') {
        add(3, 'incipient', 'MIGRATING', `Persistent contact core migration on ${inc.peak_pad || 'pad'}`);
      } else if (inc.stage === 'PRE_SLIP_CANDIDATE') {
        add(2, 'incipient', 'PRE_SLIP_CANDIDATE', `Edge peeling candidate on ${inc.peak_pad || 'pad'} (not ground-truth slip)`);
      }
    }

    const comp = analyses.compliance;
    if (comp) {
      if (comp.buckling_latched) {
        add(3, 'compliance', comp.buckling_reason || 'BUCKLING', 'Structural buckling / crush onset candidate');
      } else if (comp.stop_closing) {
        add(2, 'compliance', 'SOFT_STOP_CLOSING', 'Approaching soft/fragile object envelope');
      } else if (comp.material_class === 'SOFT_COMPLIANT' || comp.material_class === 'THIN_SHELL_OR_BRITTLE') {
        add(1, 'compliance', comp.material_class, 'Compliant or brittle object detected');
      }
    }

    const h = analyses.hand;
    if (h && Array.isArray(h.tendon_conflicts) && h.tendon_conflicts.length) {
      const cf = h.tendon_conflicts[0];
      add(3, 'hand', 'TENDON_CONFLICT', `${cf.actuator_name}: ${cf.raise_pad} vs ${cf.limiting_pad}`);
    }

    for (const [name, err] of Object.entries(pluginErrors)) {
      const isCrit = criticalNames.has(name);
      add(isCrit ? 3 : 1, `plugin:${name}`, 'PLUGIN_ERROR', err);
    }
    for (const [name, out] of Object.entries(plugins)) {
      if (out && typeof out === 'object') {
        if (out.veto === true) {
          add(3, `plugin:${name}`, String(out.reason || 'PLUGIN_VETO'), String(out.detail || 'Plugin vetoed advice'));
        } else if (out.warn === true) {
          add(1, `plugin:${name}`, String(out.reason || 'PLUGIN_WARN'), String(out.detail || 'Plugin warning'));
        }
      }
    }

    const levels = ['SAFE', 'CAUTION', 'INTERVENE', 'HALT_ADVICE'];
    const level = levels[severity];
    const advisory_safe = severity < 3 && Array.isArray(result?.next_N);
    // Never invent or mutate force targets; only withdraw to null when halted.
    const effective_next_N = advisory_safe ? result.next_N.slice() : null;
    return { level, advisory_safe, effective_next_N, triggers, disclaimer: DISCLAIMER };
  }

  class TactilePipeline {
    constructor(header, opts = {}) {
      if (!header || typeof header !== 'object' || !header.config) {
        throw new Error('PIPELINE_HEADER');
      }
      this.header = structuredClone(header);
      delete this.header.frames;
      this.opts = opts;
      this.enabled = {
        wrench: opts.analyzers?.wrench !== false,
        incipient: opts.analyzers?.incipient !== false,
        compliance: opts.analyzers?.compliance !== false,
        hand: opts.analyzers?.hand !== false
      };
      const hp = opts.hand_profile ?? header.hand_profile ?? null;
      this.handProfile = (typeof hp === 'string' && hand && Object.hasOwn(hand.PROFILES, hp)) ? hp : null;
      this.plugins = [];
      this.criticalNames = new Set();
      this.reset();
    }

    use(plugin) {
      if (!plugin || typeof plugin !== 'object' || typeof plugin.name !== 'string' || !plugin.name.trim()) {
        throw new Error('PLUGIN_NAME');
      }
      if (typeof plugin.onFrame !== 'function') {
        throw new Error('PLUGIN_ONFRAME');
      }
      const name = plugin.name.trim();
      if (this.plugins.some(p => p.name === name)) {
        throw new Error(`DUPLICATE_PLUGIN:${name}`);
      }
      const entry = {
        name,
        critical: !!plugin.critical,
        onInit: typeof plugin.onInit === 'function' ? plugin.onInit : null,
        onFrame: plugin.onFrame,
        onReset: typeof plugin.onReset === 'function' ? plugin.onReset : null
      };
      this.plugins.push(entry);
      if (entry.critical) this.criticalNames.add(name);
      if (entry.onInit) {
        entry.onInit(deepFreeze(structuredClone({ config: this.header.config, hand_profile: this.handProfile })));
      }
      return this;
    }

    reset() {
      this.session = new lab.Session(this.header);
      this.detector = new incipient.IncipientDetector(this.opts.incipient || { peel_speed_mm_s: 3, dwell_frames: 2 });
      this.complianceAnalyzer = new compliance.ComplianceAnalyzer({
        base_limit_Pa: this.header.config.limit_Pa ?? 120000,
        base_limit_N: this.header.config.limit_N ?? 8.0,
        ...(this.opts.compliance || {})
      });
      this.index = 0;
      for (const p of this.plugins) {
        if (p.onReset) p.onReset();
      }
    }

    step(rawFrame, now_ms, stepOpts = {}) {
      const { frame, result } = this.session.push(rawFrame, now_ms ?? rawFrame?.t_ms);
      const analyses = {};
      const comOffset = stepOpts.com_offset_mm ?? this.opts.com_offset_mm ?? [0, 0, 0];

      if (this.enabled.wrench) {
        analyses.wrench = wrench.fromPlanarFrame(frame, result, this.header.config, { com_offset_mm: comOffset });
      }
      if (this.enabled.incipient) {
        analyses.incipient = this.detector.step(frame, result);
      }
      if (this.enabled.compliance) {
        analyses.compliance = this.complianceAnalyzer.step(frame, result, {
          compression_mm: stepOpts.compression_mm
        });
      }
      if (this.enabled.hand && this.handProfile) {
        analyses.hand = hand.analyzeHand(this.handProfile, frame, result, {
          com_mm: comOffset,
          mu: this.header.config.mu,
          load_N: result.load_N ?? this.header.config.load_N
        });
      }

      const plugins = {};
      const pluginErrors = {};
      if (this.plugins.length) {
        const frozenCtx = deepFreeze(structuredClone({
          index: this.index,
          config: this.header.config,
          frame,
          result,
          analyses
        }));
        for (const p of this.plugins) {
          try {
            plugins[p.name] = p.onFrame(frozenCtx);
          } catch (err) {
            pluginErrors[p.name] = err?.message || String(err);
          }
        }
      }

      const risk = summarizeRisk({
        result,
        analyses,
        plugins,
        pluginErrors,
        criticalNames: this.criticalNames
      });

      const out = {
        index: this.index++,
        t_ms: frame.t_ms,
        frame,
        result,
        analyses,
        plugins,
        plugin_errors: pluginErrors,
        risk
      };
      return out;
    }
  }

  function runRecording(data, opts = {}) {
    if (!data || !Array.isArray(data.frames) || !data.frames.length) {
      throw new Error('RECORDING');
    }
    const pipe = new TactilePipeline(data, opts);
    if (Array.isArray(opts.plugins)) {
      for (const p of opts.plugins) pipe.use(p);
    }
    const steps = data.frames.map(raw => pipe.step(raw, raw?.t_ms));
    const counts = { SAFE: 0, CAUTION: 0, INTERVENE: 0, HALT_ADVICE: 0 };
    for (const s of steps) counts[s.risk.level]++;
    return {
      header: pipe.header,
      steps,
      summary: {
        frames: steps.length,
        risk_counts: counts,
        first_halt_index: steps.findIndex(s => s.risk.level === 'HALT_ADVICE'),
        disclaimer: DISCLAIMER
      }
    };
  }

  return { TactilePipeline, summarizeRisk, runRecording, DISCLAIMER };
})(typeof module !== 'undefined' ? require('./lab') : Lab,
   typeof module !== 'undefined' ? require('./wrench') : Wrench,
   typeof module !== 'undefined' ? require('./incipient') : Incipient,
   typeof module !== 'undefined' ? require('./compliance') : Compliance,
   typeof module !== 'undefined' ? require('./hand') : Hand);
if (typeof module !== 'undefined') module.exports = Pipeline;
