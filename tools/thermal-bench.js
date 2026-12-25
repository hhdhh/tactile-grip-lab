#!/usr/bin/env node
// CLI benchmark for Transient Thermal-Tactile Material Effusivity & Burn Hazard Detection.
'use strict';
const Thermal = require('../src/thermal');

function formatMarkdown(rep) {
  const lines = [
    '# Tactile Thermal Contact · 热触觉材质蓄热系数辨识与防烫评测',
    '',
    '| Scenario | Object Temp | True Effusivity | Est. Effusivity | Finger Temp | Predicted Bracket | Result |',
    '|---|---:|---:|---:|---:|---|:---:|'
  ];
  for (const s of rep.scenarios) {
    lines.push(
      `| \`${s.scenario}\` | ${s.object_temp_C.toFixed(1)} °C | ${s.true_effusivity} | ${s.estimated_effusivity ?? '—'} | ${s.finger_temp_C.toFixed(1)} °C | \`${s.predicted_bracket}\` | ${s.passed ? 'PASS' : 'FAIL'} |`
    );
  }
  lines.push('', `**Overall**: ${rep.passed}/${rep.total} (${rep.accuracy_pct}%)`, '', `> ${rep.disclaimer}`);
  return lines.join('\n');
}

if (require.main === module) {
  const rep = Thermal.runThermalBenchmark();
  if (process.argv.includes('--json')) console.log(JSON.stringify(rep, null, 2));
  else console.log(formatMarkdown(rep));
  if (rep.passed !== rep.total) process.exitCode = 1;
}

module.exports = { formatMarkdown };
