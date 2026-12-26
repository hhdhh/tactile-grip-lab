#!/usr/bin/env node
'use strict';

// Build a local candidate archive from an explicit, reviewable allowlist.
// The archive contains source and documentation only. It never includes .git.
const fs=require('node:fs');
const path=require('node:path');
const {spawnSync}=require('node:child_process');
const root=path.resolve(__dirname,'..');
const files=[
  '.gitignore','CONTRIBUTING.md','LICENSE','README.md','README.en.md','demo.html',
  'docs/ARCHITECTURE.md','docs/C_EDGE_GUIDE.md','docs/COMPARISON.md','docs/DESIGN.md','docs/EXTENDING.md','docs/PROTOCOL.md','docs/RELEASE_NOTES-v0.3.0.md',
  'docs/RELEASE_NOTES-v0.4.0.md','docs/RL_VLA_GUIDE.md','docs/Tactile-Grip-Lab.pdf','docs/VALIDATION.md',
  'docs/assets/diagnostics.png','docs/assets/flow.svg','docs/assets/forces.svg',
  'docs/assets/pressure.svg','docs/assets/preview.png',
  'examples/dexterous.json','examples/emit.py','examples/live.py','examples/mixed.json','examples/mixed.jsonl',
  'examples/observe.json','examples/pinch.json','examples/trials-synthetic-demo.csv','examples/trials.csv','examples/tripod.json',
  'bridges/hand_adapter.py','bridges/mcp_tactile_server.py','bridges/protocol_codecs.py','bridges/ros2_input.py','bridges/sdk_adapter.py','bridges/sim_bridge.py','bridges/tactile_grip_core.h','bridges/tactile_gym_env.py','bridges/tactile_train.py',
  'src/assembly.js','src/bimanual.js','src/cable.js','src/compliance.js','src/estimator.js','src/exploration.js','src/fingerprint.js','src/grip.js','src/hand.js','src/health.js','src/incipient.js','src/index.d.ts','src/index.js','src/input.js','src/lab.js','src/lifecycle.js','src/manipulation.js','src/monitor.js','src/physics.js','src/pipeline.js','src/semantic.js','src/shield.js','src/sim2real.js','src/sources.js','src/texture.js','src/thermal.js','src/transfer.js','src/visuotactile.js','src/worldmodel.js','src/wrench.js',
  'test/annotate.test.js','test/arena.test.js','test/assembly.test.js','test/audit.test.js','test/benchmark.test.js','test/bimanual.test.js','test/c-parity.test.js','test/cable.test.js','test/calibrate-sdk.test.js','test/cli-scaffold.test.js','test/compliance.test.js','test/core.test.js','test/doctor.test.js','test/estimator.test.js','test/eval-trials.test.js','test/exploration.test.js',
  'test/feedback.test.js','test/fingerprint.test.js','test/gym-env.test.js','test/hand-export.test.js','test/hand.test.js','test/health.test.js','test/incipient.test.js','test/input.test.js','test/io.test.js',
  'test/lab.test.js','test/lifecycle.test.js','test/live-http.test.js','test/manipulation.test.js','test/matcher.test.js','test/mcp-server.test.js','test/monitor.test.js',
  'test/multifinger.test.js','test/observer.test.js','test/paper-bundle.test.js','test/physics.test.js','test/pipeline.test.js','test/protocol-codecs.test.js','test/replay-diff.test.js','test/report.test.js','test/ros-input.test.js','test/sdk-index.test.js','test/semantic.test.js','test/shield.test.js','test/showcase.test.js','test/sim-bridge.test.js','test/sim2real.test.js','test/sources.test.js','test/stream-bench.test.js','test/stress.test.js',
  'test/texture.test.js','test/thermal.test.js','test/train-rl.test.js','test/transfer.test.js','test/visuotactile.test.js','test/worldmodel.test.js','test/wrench.test.js',
  'tools/annotate.js','tools/arena.js','tools/audit.js','tools/benchmark.js','tools/build.js','tools/calibrate.js','tools/doctor.js','tools/eval-trials.js','tools/explore-bench.js','tools/export-dataset.js','tools/gym-worker.js','tools/image.js',
  'tools/lifecycle-bench.js','tools/live.js','tools/package.js','tools/paper-bundle.js','tools/release-check.js','tools/replay-diff.js','tools/replay.js','tools/report.js','tools/scaffold.js','tools/shield-bench.js','tools/showcase.js','tools/sim2real-bench.js','tools/stream-bench.js','tools/stream.js','tools/stress.js','tools/sweep.js',
  'tools/synthetic.js','tools/tactile.js','tools/thermal-bench.js','tools/transfer-bench.js','tools/verify-browser.js','tools/worldmodel-bench.js',
  'web/index.html','web/live.css','web/live.html','web/live.js','web/style.css','web/view.js'
];
const forbidden=/(^|\/)(\.git|node_modules|\.env(?:\.|$)|auth\.json|credentials?|private|recordings?|coverage)(\/|$)/i;
function check(){
  if(new Set(files).size!==files.length)throw new Error('duplicate allowlist entry');
  for(const file of files){
    if(path.isAbsolute(file)||file.includes('..')||forbidden.test(file))throw new Error(`forbidden path: ${file}`);
    const full=path.join(root,file);
    if(!fs.statSync(full).isFile())throw new Error(`missing file: ${file}`);
  }
  return files.length;
}
function main(){
  const args=process.argv.slice(2);
  const checkOnly=args.includes('--check');
  const at=args.indexOf('--out');
  const out=path.resolve(root,at>=0?args[at+1]||'../tactile-grip-lab-v0.3.0.zip':'../tactile-grip-lab-v0.3.0.zip');
  const count=check();
  if(checkOnly){console.log(`package allowlist ${count} files`);return;}
  fs.rmSync(out,{force:true});
  const result=spawnSync('zip',['-q','-X',out,...files],{cwd:root,stdio:'inherit'});
  if(result.error)throw result.error;
  if(result.status!==0)throw new Error(`zip exited ${result.status}`);
  console.log(`created ${out} (${count} files)`);
}
try{main();}catch(error){console.error(error.message);process.exitCode=1;}
