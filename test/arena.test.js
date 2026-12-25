'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { runArena, formatMarkdown, DISCLAIMER } = require('../tools/arena');

const root = path.resolve(__dirname, '..');

test('Policy Arena ranks full_stack_adaptive 100/100 across 7 challenges above partial and open-loop policies', () => {
  const res = runArena();
  assert.equal(res.challenges.length, 7);
  assert.equal(res.disclaimer, DISCLAIMER);

  const byId = Object.fromEntries(res.leaderboard.map(r => [r.id, r]));
  assert.equal(byId.full_stack_adaptive.score, 100);
  assert.equal(byId.full_stack_adaptive.passed, 7);
  assert.equal(byId.advisor_plus_incipient.passed, 4);
  assert.equal(byId.static_advisor.passed, 2);
  assert.equal(byId.open_loop_fixed.score, 0);

  const md = formatMarkdown(res);
  assert.ok(md.includes('Full-Stack Tactile Lab') && md.includes('100/100') && md.includes('Peg-in-Hole') && md.includes('Soapy'));

  const cli = spawnSync(process.execPath, [path.join(root, 'tools/arena.js'), '--json'], { cwd: root, encoding: 'utf8' });
  assert.equal(cli.status, 0, cli.stderr);
  assert.equal(JSON.parse(cli.stdout).leaderboard[0].id, 'full_stack_adaptive');
});
