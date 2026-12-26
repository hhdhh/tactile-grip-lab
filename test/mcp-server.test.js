'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const server = path.join(root, 'bridges/mcp_tactile_server.py');

test('read-only MCP JSON-RPC 2.0 server handles initialize, tools/list, tools/call and rejects non-recording files', () => {
  const requests = [
    { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} },
    { jsonrpc: '2.0', method: 'notifications/initialized' },
    { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} },
    { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'tactile_framework_info', arguments: {} } },
    { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'tactile_doctor', arguments: { recording_path: 'examples/dexterous.json' } } },
    { jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'tactile_annotate_recording', arguments: { recording_path: 'examples/pinch.json' } } },
    { jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'tactile_replay_diff', arguments: { recording_path: 'examples/pinch.json', mu_a: 0.65, mu_b: 0.28 } } },
    { jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'tactile_policy_arena', arguments: {} } },
    { jsonrpc: '2.0', id: 8, method: 'tools/call', params: { name: 'tactile_gym_benchmark', arguments: { seed: 42 } } },
    { jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name: 'tactile_shield_audit', arguments: {} } },
    { jsonrpc: '2.0', id: 10, method: 'tools/call', params: { name: 'tactile_thermal_eval', arguments: {} } },
    { jsonrpc: '2.0', id: 11, method: 'tools/call', params: { name: 'tactile_sim2real_audit', arguments: { trials: 10, seed: 2026 } } },
    { jsonrpc: '2.0', id: 12, method: 'tools/call', params: { name: 'tactile_active_explore', arguments: { touches: 12 } } },
    { jsonrpc: '2.0', id: 13, method: 'tools/call', params: { name: 'tactile_worldmodel_eval', arguments: {} } },
    { jsonrpc: '2.0', id: 14, method: 'tools/call', params: { name: 'tactile_sensor_transfer', arguments: {} } },
    { jsonrpc: '2.0', id: 15, method: 'tools/call', params: { name: 'tactile_lifecycle_eval', arguments: {} } },
    { jsonrpc: '2.0', id: 16, method: 'tools/call', params: { name: 'tactile_doctor', arguments: { recording_path: 'README.md' } } },
    { jsonrpc: '2.0', id: 17, method: 'unknown/method', params: {} }
  ];
  const input = requests.map(r => JSON.stringify(r)).join('\n') + '\n';
  const res = spawnSync('python3', [server], { cwd: root, input, encoding: 'utf8' });
  assert.equal(res.status, 0, res.stderr);
  const lines = res.stdout.trim().split('\n').map(l => JSON.parse(l));
  assert.equal(lines.length, 17, 'notification must produce no response');

  assert.equal(lines[0].result.serverInfo.name, 'tactile-grip-lab-readonly');
  assert.equal(lines[1].result.tools.length, 15);

  const info = JSON.parse(lines[2].result.content[0].text);
  assert.equal(lines[2].result.isError, false);
  assert.equal(info.zero_dependencies, true);

  const doc = JSON.parse(lines[3].result.content[0].text);
  assert.equal(lines[3].result.isError, false);
  assert.equal(doc.frames, 4);

  const ann = JSON.parse(lines[4].result.content[0].text);
  assert.equal(lines[4].result.isError, false);
  assert.equal(ann.summary.frames, 4);

  const diff = JSON.parse(lines[5].result.content[0].text);
  assert.equal(lines[5].result.isError, false);
  assert.ok(diff.divergent_frames > 0);

  const arena = JSON.parse(lines[6].result.content[0].text);
  assert.equal(lines[6].result.isError, false);
  assert.equal(arena.challenges.length, 13);
  assert.equal(arena.leaderboard[0].score, 100);

  const gym = JSON.parse(lines[7].result.content[0].text);
  assert.equal(lines[7].result.isError, false);
  assert.equal(gym.envs.length, 5);
  assert.ok(gym.envs.every(e => e.tactile_policy.success === true));

  const shield = JSON.parse(lines[8].result.content[0].text);
  assert.equal(lines[8].result.isError, false);
  assert.equal(shield.shielded.safety_compliance_pct, 100);
  assert.equal(shield.shielded.drops, 0);
  assert.equal(shield.shielded.veto_violations, 0);

  const therm = JSON.parse(lines[9].result.content[0].text);
  assert.equal(lines[9].result.isError, false);
  assert.equal(therm.passed, 7);
  assert.equal(therm.accuracy_pct, 100);

  const s2r = JSON.parse(lines[10].result.content[0].text);
  assert.equal(lines[10].result.isError, false);
  assert.equal(s2r.regimes.length, 4);
  assert.ok(s2r.overall.adaptive_shielded.survival_rate_pct >= 95);

  const exp = JSON.parse(lines[11].result.content[0].text);
  assert.equal(lines[11].result.isError, false);
  assert.equal(exp.shapes.length, 4);
  assert.ok(exp.summary.gp_nbv_active.mean_rmse_mm < 1.5);

  const wm = JSON.parse(lines[12].result.content[0].text);
  assert.equal(lines[12].result.isError, false);
  assert.equal(wm.summary.predictive_mpc.pass_rate_pct, 100);
  assert.ok(wm.summary.predictive_mpc.mean_lead_over_reactive_ms > 0);

  const xfer = JSON.parse(lines[13].result.content[0].text);
  assert.equal(lines[13].result.isError, false);
  assert.equal(xfer.summary.physical_canonical_transfer.agreement_pct, 100);
  assert.ok(xfer.summary.physical_canonical_transfer.mean_force_mae_N < 1e-4);

  const lc = JSON.parse(lines[14].result.content[0].text);
  assert.equal(lines[14].result.isError, false);
  assert.equal(lc.summary.tactile_lifecycle_fsm.pass_rate_pct, 100);
  assert.equal(lc.summary.tactile_lifecycle_fsm.midair_drops, 0);
  assert.equal(lc.summary.tactile_lifecycle_fsm.crushes, 0);

  assert.equal(lines[15].result.isError, true, 'must reject non-recording file extension');
  assert.equal(lines[16].error.code, -32601);
});
