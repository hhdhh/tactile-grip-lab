'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { GymSession, ENVS } = require('../tools/gym-worker');

const root = path.resolve(__dirname, '..');

test('GymSession exposes all 5 continuous-control tactile RL environments cleanly', () => {
  assert.equal(ENVS.length, 5);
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

test('Python TactileGymEnv beats blind baseline across all 5 tasks via zero-dep stdio bridge', () => {
  const res = spawnSync(
    'python3',
    [path.join(root, 'bridges/tactile_gym_env.py'), '--demo', '--json'],
    { cwd: root, encoding: 'utf8', timeout: 15000 }
  );
  assert.equal(res.status, 0, res.stderr);
  assert.equal(res.stderr.trim(), '');
  const data = JSON.parse(res.stdout);
  assert.equal(data.envs.length, 5);

  for (const row of data.envs) {
    assert.equal(row.tactile_policy.success, true, `${row.env}: tactile policy must succeed`);
    assert.equal(row.blind_baseline.success, false, `${row.env}: blind baseline should fail`);
    assert.ok(
      row.tactile_policy.reward > row.blind_baseline.reward,
      `${row.env}: tactile reward (${row.tactile_policy.reward}) must beat blind (${row.blind_baseline.reward})`
    );
  }
});

test('Safe-RL Shielded mode (options.shield=true) prevents hostile mid-air release drops in wet_slip_catch, soapy_mu_lift, and delayed_pour_mpc', () => {
  for (const envId of ['wet_slip_catch', 'soapy_mu_lift', 'delayed_pour_mpc']) {
    const hostileAct = envId === 'wet_slip_catch' ? [-0.5] : [0.5];
    // Unshielded hostile agent drops the object
    const raw = new GymSession();
    raw.reset(envId, 11, { shield: false });
    let rawOut;
    for (let i = 0; i < 100; i++) {
      rawOut = raw.step(hostileAct);
      if (rawOut.terminated || rawOut.truncated) break;
    }
    assert.equal(rawOut.info.dropped, true, `${envId}: unshielded hostile policy should drop`);

    // Shielded hostile agent is projected onto CBF safe envelope -> 0 drops!
    const safe = new GymSession();
    safe.reset(envId, 11, { shield: true });
    let safeOut, interventions = 0;
    for (let i = 0; i < 100; i++) {
      safeOut = safe.step(hostileAct);
      if (safeOut.info.shield?.intervened) interventions += 1;
      if (safeOut.terminated || safeOut.truncated) break;
    }
    assert.equal(safeOut.info.dropped, false, `${envId}: shielded policy must never drop`);
    assert.equal(safeOut.info.success, true, `${envId}: shielded policy must succeed`);
    assert.ok(interventions > 20, `${envId}: shield must log interventions`);
  }
});
