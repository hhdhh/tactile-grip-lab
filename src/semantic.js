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

    const zhParts = [
      `状态=${state}${risk?.level ? `（融合风险 ${risk.level}）` : ''}`,
      firstN !== null ? `首面法向力 ${fmt(firstN, 2)} N，峰压 ${fmt(peakKpa, 1)} kPa` : null,
      w ? `3D 力旋量 ${w.status}（${w.covered_axes}/12 轴，残余力矩 ${fmt(w.torque_residual_mag_Nmm, 1)} N·mm）` : null,
      inc && inc.stage !== 'STABLE' ? `初滑候选 ${inc.stage}（非真值）` : null,
      comp && comp.material_class !== 'INSUFFICIENT_DATA' ? `柔顺辨识 ${comp.material_class}` : null,
      h?.tendon_conflicts?.length ? `欠驱动肌腱冲突 ${h.tendon_conflicts.length} 处` : null,
      bimanual?.phase ? `双手交接 ${bimanual.phase}（交出方可放手=${bimanual.donor_may_release ? '是' : '否'}）` : null,
      texture?.ready ? `微振频谱 ${texture.signature}（主频 ${fmt(texture.dominant_freq_Hz, 1)} Hz）` : null
    ].filter(Boolean);

    const enParts = [
      `state=${state}${risk?.level ? ` (fused_risk=${risk.level})` : ''}`,
      firstN !== null ? `normal=${fmt(firstN, 2)}N peak=${fmt(peakKpa, 1)}kPa` : null,
      w ? `wrench=${w.status}(${w.covered_axes}/12, torque=${fmt(w.torque_residual_mag_Nmm, 1)}Nmm)` : null,
      inc && inc.stage !== 'STABLE' ? `incipient=${inc.stage}(candidate_only)` : null,
      comp && comp.material_class !== 'INSUFFICIENT_DATA' ? `compliance=${comp.material_class}` : null,
      h?.tendon_conflicts?.length ? `tendon_conflicts=${h.tendon_conflicts.length}` : null,
      bimanual?.phase ? `handover=${bimanual.phase}(donor_may_release=${bimanual.donor_may_release})` : null,
      texture?.ready ? `texture=${texture.signature}(${fmt(texture.dominant_freq_Hz, 1)}Hz)` : null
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
