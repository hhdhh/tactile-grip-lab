// Deterministic Embodied-AI / VLA tactile semantic tokenizer & grounded bilingual summarizer.
// Translates TactilePipeline outputs into compact discrete tokens + LLM-ready observations
// without hallucinating object identity, material strength, or actuation commands.
'use strict';
const Semantic = (() => {
  const DISCLAIMER = 'grounded_read_only_tactile_summary_next_N_null_never_means_release';
  const fmt = (v, k = 1) => Number.isFinite(v) ? v.toFixed(k) : 'NA';

  function tokenizeStep(input = {}) {
    const result = input.result ?? null;
    const analyses = input.analyses ?? {};
    const risk = input.risk ?? null;
    const bimanual = input.bimanual ?? null;
    const texture = input.texture ?? null;
    const health = input.health ?? null;
    const visuotactile = input.visuotactile ?? null;
    const assembly = input.assembly ?? null;
    const estimator = input.estimator ?? null;
    const cable = input.cable ?? null;
    const shield = input.shield ?? null;
    const thermal = input.thermal ?? null;
    const exploration = input.exploration ?? null;
    const worldmodel = input.worldmodel ?? null;
    const transfer = input.transfer ?? null;
    const lifecycle = input.lifecycle ?? null;

    const tokens = [];
    const state = result?.state ?? 'UNKNOWN';
    tokens.push(`<STATE:${state}>`);
    if (risk?.level) tokens.push(`<RISK:${risk.level}>`);

    let maxUtil = 0, peakKpa = 0, firstN = null, weakPad = result?.critical_pad ?? null;
    if (result?.pads?.length) {
      firstN = result.pads[0].normal_N;
      peakKpa = Math.max(...result.pads.map(p => p.peak_Pa)) / 1000;
      const utils = result.pads.map(p => p.utilization).filter(Number.isFinite);
      maxUtil = utils.length ? Math.max(...utils) : 0;
      tokens.push(`<N:${fmt(firstN, 2)}N>`);
      tokens.push(`<PEAK:${fmt(peakKpa, 0)}kPa>`);
      if (utils.length) tokens.push(`<UTIL:${Math.round(maxUtil * 100)}%>`);
      if (weakPad) tokens.push(`<WEAK:${weakPad}>`);
    }

    const w = analyses.wrench;
    if (w) tokens.push(`<3D:${w.status}_${w.covered_axes}/12>`);
    const inc = analyses.incipient;
    if (inc) tokens.push(`<PEEL:${inc.stage}>`);
    const comp = analyses.compliance;
    if (comp && comp.material_class !== 'INSUFFICIENT_DATA') {
      tokens.push(`<COMP:${comp.material_class}>`);
    }
    const h = analyses.hand;
    if (h) {
      tokens.push(`<HAND:${h.profile.id}:${h.grasp_taxonomy}>`);
      if (h.tendon_conflicts?.length) tokens.push(`<TENDON_CONFLICT:${h.tendon_conflicts.length}>`);
    }
    if (bimanual?.phase) {
      tokens.push(`<HANDOVER:${bimanual.phase}>`);
      if (bimanual.donor_may_release) tokens.push('<DONOR_RELEASE_READY>');
    } else if (bimanual?.status) {
      tokens.push(`<BIMANUAL:${bimanual.status}>`);
    }
    if (texture?.ready) {
      tokens.push(`<TEX:${texture.signature}_${fmt(texture.dominant_freq_Hz, 1)}Hz>`);
    }
    if (health?.status) {
      tokens.push(`<HEALTH:${health.status}_${Math.round(health.health_score ?? 0)}>`);
    }
    if (visuotactile?.status) {
      tokens.push(`<VT:${visuotactile.status}_W${Math.round((visuotactile.tactile_weight ?? 0) * 100)}>`);
    }
    if (assembly?.phase) {
      tokens.push(`<ASM:${assembly.phase}_J${fmt(assembly.jam_ratio, 2)}>`);
    }
    if (estimator?.status) {
      tokens.push(`<EST_MU:${fmt(estimator.mu_safe, 2)}_${estimator.status}>`);
    }
    if (cable?.state) {
      tokens.push(`<CABLE:${cable.state}_T${fmt(cable.tension_N, 1)}N>`);
    }
    if (shield?.status) {
      tokens.push(`<SHIELD:${shield.status}>`);
    }
    if (thermal?.material_bracket) {
      tokens.push(`<THERM:${thermal.material_bracket}${thermal.effusivity_hat ? `_E${Math.round(thermal.effusivity_hat)}` : ''}>`);
    }
    if (exploration?.next_best_touch) {
      tokens.push(`<EXPLORE:NBV_${exploration.next_best_touch.angle_deg}deg_U${Math.round(exploration.uncertainty_reduction_pct ?? 0)}%>`);
    }
    if (worldmodel?.status) {
      const tts = worldmodel.tts_ms !== null && worldmodel.tts_ms !== undefined ? `_TTS${Math.round(worldmodel.tts_ms)}ms` : '';
      tokens.push(`<PRED:${worldmodel.status}${tts}>`);
    }
    if (transfer?.status) {
      const g = Number.isFinite(transfer.gain_factor) ? `_G${fmt(transfer.gain_factor, 2)}` : '';
      tokens.push(`<XFER:${transfer.status}${g}>`);
    }
    if (lifecycle?.phase) {
      const gate = lifecycle.can_release ? 'REL_OK' : 'REL_LOCK';
      tokens.push(`<PHASE:${lifecycle.phase}_${gate}>`);
      if (lifecycle.veto_event) tokens.push(`<VETO:${lifecycle.veto_event}>`);
    }

    const zhParts = [
      `状态=${state}${risk?.level ? `（融合风险 ${risk.level}）` : ''}`,
      firstN !== null ? `首面法向力 ${fmt(firstN, 2)} N，峰压 ${fmt(peakKpa, 1)} kPa` : null,
      w ? `3D 力旋量 ${w.status}（${w.covered_axes}/12 轴，残余力矩 ${fmt(w.torque_residual_mag_Nmm, 1)} N·mm）` : null,
      inc && inc.stage !== 'STABLE' ? `初滑候选 ${inc.stage}（非真值）` : null,
      comp && comp.material_class !== 'INSUFFICIENT_DATA' ? `柔顺辨识 ${comp.material_class}` : null,
      h?.tendon_conflicts?.length ? `欠驱动肌腱冲突 ${h.tendon_conflicts.length} 处` : null,
      bimanual?.phase ? `双手交接 ${bimanual.phase}（交出方可放手=${bimanual.donor_may_release ? '是' : '否'}）` : null,
      texture?.ready ? `微振频谱 ${texture.signature}（主频 ${fmt(texture.dominant_freq_Hz, 1)} Hz）` : null,
      health?.status ? `阵列健康 ${health.status}（${Math.round(health.health_score ?? 0)} 分）` : null,
      visuotactile?.status ? `视触融合 ${visuotactile.status}（触觉权重 ${Math.round((visuotactile.tactile_weight ?? 0) * 100)}%）` : null,
      assembly?.phase ? `轴孔插装 ${assembly.phase}（卡滞比 J=${fmt(assembly.jam_ratio, 2)}）` : null,
      estimator?.status ? `在线辨识 μ_safe=${fmt(estimator.mu_safe, 2)}（${estimator.status}）` : null,
      cable?.state ? `线缆随动 ${cable.state}（张力 ${fmt(cable.tension_N, 1)} N）` : null,
      shield?.status ? `安全护盾 ${shield.status}${shield.reasons?.length ? `（${shield.reasons.join(',')}）` : ''}` : null,
      thermal?.material_bracket ? `热触觉 ${thermal.material_bracket}${thermal.finger_temp_C !== undefined ? `（${fmt(thermal.finger_temp_C, 1)}°C）` : ''}` : null,
      exploration?.next_best_touch ? `主动触探建议 ${exploration.next_best_touch.angle_deg}°（不确定性收敛 ${Math.round(exploration.uncertainty_reduction_pct ?? 0)}%）` : null,
      worldmodel?.status ? `短视界预测 ${worldmodel.status}${worldmodel.tts_ms !== null && worldmodel.tts_ms !== undefined ? `（预计 ${Math.round(worldmodel.tts_ms)} ms 后失稳）` : ''}` : null,
      transfer?.status ? `跨传感器再标定 ${transfer.status}${Number.isFinite(transfer.gain_factor) ? `（增益 ×${fmt(transfer.gain_factor, 2)}）` : ''}` : null,
      lifecycle?.phase ? `全周期相态 ${lifecycle.phase}（允许放手=${lifecycle.can_release ? '是' : '否'}${lifecycle.veto_event ? `，拦截=${lifecycle.veto_event}` : ''}）` : null
    ].filter(Boolean);

    const enParts = [
      `state=${state}${risk?.level ? ` (fused_risk=${risk.level})` : ''}`,
      firstN !== null ? `normal=${fmt(firstN, 2)}N peak=${fmt(peakKpa, 1)}kPa` : null,
      w ? `wrench=${w.status}(${w.covered_axes}/12, torque=${fmt(w.torque_residual_mag_Nmm, 1)}Nmm)` : null,
      inc && inc.stage !== 'STABLE' ? `incipient=${inc.stage}(candidate_only)` : null,
      comp && comp.material_class !== 'INSUFFICIENT_DATA' ? `compliance=${comp.material_class}` : null,
      h?.tendon_conflicts?.length ? `tendon_conflicts=${h.tendon_conflicts.length}` : null,
      bimanual?.phase ? `handover=${bimanual.phase}(donor_may_release=${bimanual.donor_may_release})` : null,
      texture?.ready ? `texture=${texture.signature}(${fmt(texture.dominant_freq_Hz, 1)}Hz)` : null,
      health?.status ? `health=${health.status}(${Math.round(health.health_score ?? 0)})` : null,
      visuotactile?.status ? `visuotactile=${visuotactile.status}(tactile_w=${Math.round((visuotactile.tactile_weight ?? 0) * 100)}%)` : null,
      assembly?.phase ? `assembly=${assembly.phase}(J=${fmt(assembly.jam_ratio, 2)})` : null,
      estimator?.status ? `estimator_mu_safe=${fmt(estimator.mu_safe, 2)}(${estimator.status})` : null,
      cable?.state ? `cable=${cable.state}(T=${fmt(cable.tension_N, 1)}N)` : null,
      shield?.status ? `shield=${shield.status}${shield.reasons?.length ? `(${shield.reasons.join(',')})` : ''}` : null,
      thermal?.material_bracket ? `thermal=${thermal.material_bracket}${thermal.finger_temp_C !== undefined ? `(${fmt(thermal.finger_temp_C, 1)}C)` : ''}` : null,
      exploration?.next_best_touch ? `explore_nbv=${exploration.next_best_touch.angle_deg}deg(unc_drop=${Math.round(exploration.uncertainty_reduction_pct ?? 0)}%)` : null,
      worldmodel?.status ? `worldmodel=${worldmodel.status}${worldmodel.tts_ms !== null && worldmodel.tts_ms !== undefined ? `(tts=${Math.round(worldmodel.tts_ms)}ms)` : ''}` : null,
      transfer?.status ? `transfer=${transfer.status}${Number.isFinite(transfer.gain_factor) ? `(gain=${fmt(transfer.gain_factor, 2)})` : ''}` : null,
      lifecycle?.phase ? `lifecycle=${lifecycle.phase}(can_release=${Boolean(lifecycle.can_release)}${lifecycle.veto_event ? `,veto=${lifecycle.veto_event}` : ''})` : null
    ].filter(Boolean);

    return {
      tokens,
      token_string: tokens.join(' '),
      summary_zh: `${zhParts.join('；')}。只读触觉观察，空建议不代表松手。`,
      summary_en: `${enParts.join('; ')}. Read-only tactile observation; null advice never means release.`,
      disclaimer: DISCLAIMER
    };
  }

  return { tokenizeStep, DISCLAIMER };
})();
if (typeof module !== 'undefined') module.exports = Semantic;
