'use strict';
const test=require('node:test');
const a=require('node:assert/strict');
const {spawnSync}=require('node:child_process');
const path=require('node:path');
const {runBenchmark,formatMarkdown}=require('../tools/benchmark');
const root=path.resolve(__dirname,'..');

test('benchmark demonstrates quantitative tradeoffs across fixed-force, normal-only and tactile advisor',()=>{
  const rep=runBenchmark();
  a.equal(rep.software_only,true);
  a.equal(rep.scenarios.length,6);
  const byId=Object.fromEntries(rep.scenarios.map(s=>[s.id,s]));

  // Rim spot: fixed 6 N crushes the rim (>120 kPa overpressure), while tactile advisor avoids overpressure!
  a.ok(byId.rim_spot.results.fixed_6N.overpressure_frames > 0);
  a.equal(byId.rim_spot.results.tactile_advisor_3d.overpressure_frames,0);

  // Wet drop: normal-only 4 N runs dangerously close to/below reserve, tactile advisor adapts smoothly without overpressure.
  a.ok(byId.wet_drop.results.tactile_advisor_3d.mean_unilateral_N > 4.8);
  a.equal(byId.wet_drop.results.tactile_advisor_3d.overpressure_frames,0);

  // Eccentric 30 mm CoM: 3D wrench guard catches tipping risk that planar-only policies miss!
  a.equal(byId.eccentric_30mm.results.fixed_6N.tipping_3d_alerts,0);
  a.equal(byId.eccentric_30mm.results.tactile_advisor_3d.tipping_3d_alerts,60);

  // Supported placement: tactile advisor trims force down smoothly vs fixed 6 N.
  a.ok(byId.supported_place.results.tactile_advisor_3d.mean_unilateral_N < byId.supported_place.results.fixed_6N.mean_unilateral_N);
  a.match(formatMarkdown(rep),/多策略抓握基准评测/);
});

test('benchmark CLI supports Markdown and --json output',()=>{
  const p=spawnSync(process.execPath,['tools/benchmark.js','--json'],{cwd:root,encoding:'utf8'});
  a.equal(p.status,0,p.stderr);
  const parsed=JSON.parse(p.stdout);
  a.equal(parsed.scenarios.length,6);
});
