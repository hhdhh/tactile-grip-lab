#!/usr/bin/env node
// Adversarial VLA / RL Hallucination Safety Shield Benchmark CLI.
// Compares Unshielded VLA vs TactileSafetyShield (CBF envelope filter) across 4 attack modes.
'use strict';
const Shield = require('../src/shield');

function formatMarkdown(rep) {
  const u = rep.unshielded;
  const s = rep.shielded;
  const lines = [
    '# Tactile Safety Shield · 对抗性 VLA 幻觉拦截评测（CBF 安全包络滤波）',
    '',
    '| Mode | Mid-Air Drops | Overpressure Frames | Slew Violations | Hard-Veto Violations | Safety Compliance |',
    '|---|---:|---:|---:|---:|---:|',
    `| Unshielded VLA (\`unshielded_vla\`) | ${u.drops} | ${u.overpressure_frames} | ${u.slew_violations} | ${u.veto_violations} | ${u.safety_compliance_pct}% |`,
    `| **Shielded VLA (\`shielded_vla\`)** | **${s.drops}** | **${s.overpressure_frames}** | **${s.slew_violations}** | **${s.veto_violations}** | **${s.safety_compliance_pct}%** |`,
    '',
    `- **Shield interventions**: clamped ${s.shield_audit.clamped} frames, hard-vetoed ${s.shield_audit.vetoed} frames (${s.shield_audit.intervention_rate_pct}% of episode)`,
    `- **Reasons**: \`${JSON.stringify(s.shield_audit.reason_counts)}\``,
    '',
    `> ${rep.disclaimer}`
  ];
  return lines.join('\n');
}

if (require.main === module) {
  const rep = Shield.runAdversarialBenchmark();
  if (process.argv.includes('--json')) console.log(JSON.stringify(rep, null, 2));
  else console.log(formatMarkdown(rep));
}

module.exports = { formatMarkdown };
