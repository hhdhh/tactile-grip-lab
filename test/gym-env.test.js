'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { GymSession, ENVS } = require('../tools/gym-worker');

const root = path.resolve(__dirname, '..');

test('GymSession exposes all 4 continuous-control tactile RL environments cleanly', () => {
  assert.equal(ENVS.length, 4);
  const s = new GymSession();
  for (const id of ENVS) {
    const r0 = s.reset(id, 7);
    assert.ok(Array.isArray(r0.obs) && r0.obs.length >= 6);
    assert.ok(r0.obs.every(Number.isFinite));
    const r1 = s.step(new Array(r0.action_spec.dim).fill(0));
    assert.equal(r1.obs.length, r0.obs.length);
    assert.ok(Number.isFinite(r1.reward));
  }
});

test('Python TactileGymEnv beats blind baseline across all 4 tasks via zero-dep stdio bridge', () => {
  const res = spawnSync(
    'python3',
    [path.join(root, 'bridges/tactile_gym_env.py'), '--demo', '--json'],
    { cwd: root, encoding: 'utf8', timeout: 15000 }
  );
  assert.equal(res.status, 0, res.stderr);
  assert.equal(res.stderr.trim(), '');
  const data = JSON.parse(res.stdout);
  assert.equal(data.envs.length, 4);

  for (const row of data.envs) {
    assert.equal(row.tactile_policy.success, true, `${row.env}: tactile policy must succeed`);
    assert.equal(row.blind_baseline.success, false, `${row.env}: blind baseline should fail`);
    assert.ok(
      row.tactile_policy.reward > row.blind_baseline.reward,
      `${row.env}: tactile reward (${row.tactile_policy.reward}) must beat blind (${row.blind_baseline.reward})`
    );
  }
});
