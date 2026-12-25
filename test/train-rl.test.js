'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const trainer = path.join(root, 'bridges/tactile_train.py');

test('zero-dep ARS trains a wet_slip_catch policy from scratch, saves JSON checkpoint, and generalizes 5/5 on unseen seeds', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tactile-ars-'));
  try {
    const ckpt = path.join(dir, 'wet_policy.json');
    const trainRes = spawnSync(
      'python3',
      [trainer, '--env', 'wet_slip_catch', '--iters', '18', '--seed', '7', '--save', ckpt, '--json'],
      { cwd: root, encoding: 'utf8', timeout: 20000 }
    );
    assert.equal(trainRes.status, 0, trainRes.stderr);
    const rep = JSON.parse(trainRes.stdout);
    assert.equal(rep.blind_heldout.pass_count, 0);
    assert.equal(rep.trained_heldout.pass_count, 5, `expected 5/5 unseen seed pass, got ${JSON.stringify(rep.trained_heldout)}`);
    assert.ok(rep.trained_heldout.mean_reward > rep.blind_heldout.mean_reward + 40);

    // Refuse overwrite without --force
    const noForce = spawnSync(
      'python3',
      [trainer, '--env', 'wet_slip_catch', '--iters', '2', '--save', ckpt],
      { cwd: root, encoding: 'utf8', timeout: 10000 }
    );
    assert.notEqual(noForce.status, 0, 'must refuse overwrite without --force');

    // Reload checkpoint and verify exact held-out reproducibility
    const evalRes = spawnSync(
      'python3',
      [trainer, '--eval', ckpt],
      { cwd: root, encoding: 'utf8', timeout: 10000 }
    );
    assert.equal(evalRes.status, 0, evalRes.stderr);
    const ev = JSON.parse(evalRes.stdout);
    assert.equal(ev.heldout.pass_count, 5);
    assert.equal(ev.heldout.mean_reward, rep.trained_heldout.mean_reward);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('zero-dep ARS learns S-curve cable steering purely from 6D tactile PCA observations', () => {
  const res = spawnSync(
    'python3',
    [trainer, '--env', 'cable_follow', '--iters', '20', '--seed', '7', '--json'],
    { cwd: root, encoding: 'utf8', timeout: 20000 }
  );
  assert.equal(res.status, 0, res.stderr);
  const rep = JSON.parse(res.stdout);
  assert.equal(rep.blind_heldout.pass_count, 0);
  assert.equal(rep.trained_heldout.pass_count, 5, `expected 5/5 cable unseen seeds, got ${JSON.stringify(rep.trained_heldout)}`);
  assert.ok(rep.trained_heldout.mean_reward > 80, `expected high cable reward > 80, got ${rep.trained_heldout.mean_reward}`);
});
