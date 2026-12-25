'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { runAudit } = require('../tools/audit');

const root = path.resolve(__dirname, '..');

test('repository audit confirms zero third-party deps, loopback GET-only security, build sync and 18 core engines', () => {
  const res = runAudit();
  assert.equal(res.ok, true, JSON.stringify(res, null, 2));
  assert.equal(res.checks.zero_deps.ok, true);
  assert.equal(res.checks.security.loopback_only, true);
  assert.equal(res.checks.security.get_only_405, true);
  assert.equal(res.checks.security.offline_demo_csp_no_external_urls, true);
  assert.equal(res.checks.engines.count, 18);

  const cli = spawnSync(process.execPath, [path.join(root, 'tools/tactile.js'), 'audit', '--json'], { cwd: root, encoding: 'utf8' });
  assert.equal(cli.status, 0, cli.stderr);
  assert.equal(JSON.parse(cli.stdout).ok, true);
});
