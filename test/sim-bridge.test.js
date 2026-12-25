'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const Grip = require('../src/grip');
const Lab = require('../src/lab');
const Compliance = require('../src/compliance');
const { Monitor } = require('../src/monitor');

const root = path.resolve(__dirname, '..');
const script = path.join(root, 'bridges/sim_bridge.py');

test('SimContactProjector conserves exact normal force and computes 2D torsional twist from 3D contacts', () => {
  const py = `
import json, sys
sys.path.insert(0, 'bridges')
from sim_bridge import PadSpec, SimContactProjector

spec = PadSpec('L', rows=12, cols=12, pitch_mm=2.0,
               origin_m=(-0.03, 0.0, 0.0), axis_u=(0,1,0), axis_v=(0,0,1), axis_n=(1,0,0))
proj = SimContactProjector([spec])
# Two equal contacts at u=+4mm (fv=+0.5N) and u=-4mm (fv=-0.5N) -> pure torque = 4*0.5 + (-4)*(-0.5) = +4.0 N*mm!
contacts = [
    {'pad_id': 'L', 'pos_m': [-0.03,  0.004, 0.0], 'force_world_N': [2.0, 0.0,  0.5]},
    {'pad_id': 'L', 'pos_m': [-0.03, -0.004, 0.0], 'force_world_N': [2.0, 0.0, -0.5]},
]
f = proj.project_frame(contacts, t_ms=25.0, seq=1)
print(json.dumps(f))
`;
  const run = spawnSync('python3', ['-c', py], { cwd: root, encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  const frame = JSON.parse(run.stdout);
  const feat = Grip.features(frame.pads[0]);
  assert.ok(Math.abs(feat.normal_N - 4.0) < 1e-3, `expected conserved normal 4.0 N, got ${feat.normal_N}`);
  assert.deepEqual(frame.pads[0].shear_N, [0, 0]);
  assert.ok(Math.abs(frame.pads[0].twist_Nmm - 4.0) < 1e-3, `expected 4.0 N*mm twist, got ${frame.pads[0].twist_Nmm}`);
});

test('sim_bridge CLI demos stream valid JSONL into Lab.open, Monitor and ComplianceAnalyzer', () => {
  for (const demo of ['paper-cup', 'strawberry', 'aluminum-can', 'dexterous-cube']) {
    const run = spawnSync('python3', [script, '--sim-demo', demo, '--frames', '16'], { cwd: root, encoding: 'utf8' });
    assert.equal(run.status, 0, `${demo} stderr: ${run.stderr}`);
    const parsed = Lab.parse(run.stdout);
    const { recording, results } = Lab.open(parsed);
    assert.equal(results.length, 16);

    const lines = run.stdout.trim().split('\n').map(l => JSON.parse(l));
    const mon = new Monitor('stdin', 0);
    let snap = null;
    for (let i = 0; i < lines.length; i++) snap = mon.ingest(lines[i], i * 25);
    assert.equal(snap.health, 'LIVE');
    assert.equal(snap.count, 16);
    if (demo === 'dexterous-cube') {
      assert.ok(snap.hand && snap.hand.profile.id === 'allegro_uskin');
    }
    if (demo === 'paper-cup') {
      // Pure tactile compliance analyzer catches paper-cup buckling straight from MuJoCo-style 3D contacts!
      const ca = new Compliance.ComplianceAnalyzer();
      let buckled = false;
      for (let i = 0; i < recording.frames.length; i++) {
        const rep = ca.step(recording.frames[i], results[i]);
        if (rep.buckling_latched) buckled = true;
      }
      assert.equal(buckled, true, 'ComplianceAnalyzer should catch paper-cup buckling from sim_bridge 3D contacts');
    }
  }
});
