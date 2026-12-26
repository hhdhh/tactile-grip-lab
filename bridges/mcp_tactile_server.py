#!/usr/bin/env python3
"""Zero-dependency read-only MCP (Model Context Protocol) JSON-RPC 2.0 stdio server
for Tactile Grip Lab.

Exposes strictly read-only tactile inspection tools (no file writes, no network
I/O, no robot actuation) so any MCP-capable AI agent can inspect recordings,
run diagnostics, extract event timelines, and query supported hand profiles.
"""
import json
import os
import subprocess
import sys

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
SERVER_INFO = {'name': 'tactile-grip-lab-readonly', 'version': '0.4.0-dev'}

TOOLS = [
    {
        'name': 'tactile_framework_info',
        'description': 'Return read-only metadata on Tactile Grip Lab engines, dexterous hand profiles, and compliance archetypes.',
        'inputSchema': {'type': 'object', 'properties': {}, 'additionalProperties': False},
    },
    {
        'name': 'tactile_doctor',
        'description': 'Run read-only timing, calibration, stuck-cell, and safety diagnostics on a local JSON/JSONL tactile recording.',
        'inputSchema': {
            'type': 'object',
            'properties': {'recording_path': {'type': 'string', 'description': 'Path to a .json or .jsonl recording inside or accessible to the workspace'}},
            'required': ['recording_path'],
            'additionalProperties': False,
        },
    },
    {
        'name': 'tactile_annotate_recording',
        'description': 'Run a recording through TactilePipeline (Advisor + 3D Wrench + Incipient + Compliance) and return risk segments and transition events.',
        'inputSchema': {
            'type': 'object',
            'properties': {'recording_path': {'type': 'string', 'description': 'Path to a .json or .jsonl recording'}},
            'required': ['recording_path'],
            'additionalProperties': False,
        },
    },
    {
        'name': 'tactile_audit_repo',
        'description': 'Verify Tactile Grip Lab zero-dependency, loopback GET-only, CSP, and core engine health invariants.',
        'inputSchema': {'type': 'object', 'properties': {}, 'additionalProperties': False},
    },
    {
        'name': 'tactile_policy_arena',
        'description': 'Run the 12-challenge closed-loop Tactile Policy Arena simulation benchmark and return JSON scores.',
        'inputSchema': {'type': 'object', 'properties': {}, 'additionalProperties': False},
    },
    {
        'name': 'tactile_replay_diff',
        'description': 'Compare two Advisor friction/safety-factor configurations frame-by-frame on a local recording.',
        'inputSchema': {
            'type': 'object',
            'properties': {
                'recording_path': {'type': 'string', 'description': 'Path to a .json or .jsonl recording'},
                'mu_a': {'type': 'number', 'description': 'Baseline friction coefficient mu for config A'},
                'mu_b': {'type': 'number', 'description': 'Comparison friction coefficient mu for config B'},
            },
            'required': ['recording_path', 'mu_a', 'mu_b'],
            'additionalProperties': False,
        },
    },
    {
        'name': 'tactile_stress_profile',
        'description': 'Run nanosecond throughput and p50/p95/p99 real-time latency stress benchmarks.',
        'inputSchema': {
            'type': 'object',
            'properties': {
                'frames': {'type': 'integer', 'minimum': 20, 'maximum': 2000, 'description': 'Frames per workload (default 100)'},
            },
            'additionalProperties': False,
        },
    },
    {
        'name': 'tactile_gym_benchmark',
        'description': 'Run the 5-task Python Gymnasium tactile RL benchmark (blind vs tactile baseline) and return JSON scores.',
        'inputSchema': {
            'type': 'object',
            'properties': {
                'seed': {'type': 'integer', 'description': 'Deterministic seed (default 42)'},
            },
            'additionalProperties': False,
        },
    },
    {
        'name': 'tactile_shield_audit',
        'description': 'Run the deterministic CBF Tactile Safety Shield adversarial VLA hallucination benchmark (unshielded vs shielded) and return JSON compliance metrics.',
        'inputSchema': {'type': 'object', 'properties': {}, 'additionalProperties': False},
    },
    {
        'name': 'tactile_thermal_eval',
        'description': 'Run the 7-scenario transient thermal-tactile material effusivity & hot-surface burn hazard benchmark and return JSON results.',
        'inputSchema': {'type': 'object', 'properties': {}, 'additionalProperties': False},
    },
    {
        'name': 'tactile_sim2real_audit',
        'description': 'Run the deterministic seeded Sim-to-Real hardware perturbation Monte-Carlo suite (latency, packet drop, drift, noise) and return Wilson 95% CI JSON.',
        'inputSchema': {
            'type': 'object',
            'properties': {
                'trials': {'type': 'integer', 'minimum': 4, 'maximum': 60, 'description': 'Paired trials per regime (default 15)'},
                'seed': {'type': 'integer', 'description': 'Deterministic seed (default 2026)'},
            },
            'additionalProperties': False,
        },
    },
    {
        'name': 'tactile_active_explore',
        'description': 'Run the 4-shape circular Gaussian-Process Active Tactile Exploration (GP-NBV) reconstruction benchmark and return JSON RMSE & antipodal grasp axes.',
        'inputSchema': {
            'type': 'object',
            'properties': {
                'touches': {'type': 'integer', 'minimum': 4, 'maximum': 36, 'description': 'Touch budget per shape (default 12)'},
            },
            'additionalProperties': False,
        },
    },
    {
        'name': 'tactile_worldmodel_eval',
        'description': 'Run the 75 ms latency Short-Horizon Tactile Predictive World Model & Smith-Predictor MPC benchmark (open-loop vs reactive vs predictive MPC) and return JSON.',
        'inputSchema': {'type': 'object', 'properties': {}, 'additionalProperties': False},
    },
    {
        'name': 'tactile_sensor_transfer',
        'description': 'Run the 4-sensor Cross-Sensor Physical Domain Transfer & Online Baseline-Drift/Elastomer-Aging Recalibration benchmark and return JSON.',
        'inputSchema': {'type': 'object', 'properties': {}, 'additionalProperties': False},
    },
    {
        'name': 'tactile_lifecycle_eval',
        'description': 'Run the 4-scenario Manipulation Lifecycle Contact-Phase FSM & Anti-Midair-Release Safety Interlock benchmark (vision open-loop vs reactive vs tactile FSM) and return JSON.',
        'inputSchema': {'type': 'object', 'properties': {}, 'additionalProperties': False},
    },
]


def _resolve_recording(raw_path):
    if not isinstance(raw_path, str) or not raw_path.strip():
        raise ValueError('recording_path must be a non-empty string')
    p = raw_path if os.path.isabs(raw_path) else os.path.join(ROOT, raw_path)
    p = os.path.realpath(p)
    if not p.endswith(('.json', '.jsonl', '.ndjson')):
        raise ValueError('only .json / .jsonl / .ndjson recordings are permitted')
    if not os.path.isfile(p):
        raise ValueError(f'recording file not found: {raw_path}')
    return p


def _run_node(args):
    proc = subprocess.run(
        ['node', *args],
        cwd=ROOT,
        capture_output=True,
        text=True,
        timeout=15,
        check=False,
    )
    if proc.returncode != 0:
        raise RuntimeError((proc.stderr or proc.stdout or f'exit {proc.returncode}').strip())
    return proc.stdout.strip()


def call_tool(name, arguments):
    args = arguments if isinstance(arguments, dict) else {}
    if name == 'tactile_framework_info':
        return _run_node(['tools/tactile.js', 'info', '--json'])
    if name == 'tactile_doctor':
        rec = _resolve_recording(args.get('recording_path'))
        return _run_node(['tools/doctor.js', rec, '--json'])
    if name == 'tactile_annotate_recording':
        rec = _resolve_recording(args.get('recording_path'))
        return _run_node(['tools/annotate.js', rec])
    if name == 'tactile_audit_repo':
        return _run_node(['tools/audit.js', '--json'])
    if name == 'tactile_policy_arena':
        return _run_node(['tools/arena.js', '--json'])
    if name == 'tactile_replay_diff':
        rec = _resolve_recording(args.get('recording_path'))
        mu_a = float(args['mu_a'])
        mu_b = float(args['mu_b'])
        return _run_node(['tools/replay-diff.js', '--input', rec, '--mu-a', str(mu_a), '--mu-b', str(mu_b), '--json'])
    if name == 'tactile_stress_profile':
        frames = max(20, min(2000, int(args.get('frames', 100))))
        return _run_node(['tools/stress.js', '--frames', str(frames), '--json'])
    if name == 'tactile_gym_benchmark':
        seed = int(args.get('seed', 42))
        proc = subprocess.run(
            [sys.executable, os.path.join(ROOT, 'bridges', 'tactile_gym_env.py'), '--demo', '--seed', str(seed), '--json'],
            cwd=ROOT,
            capture_output=True,
            text=True,
            timeout=15,
            check=False,
        )
        if proc.returncode != 0:
            raise RuntimeError((proc.stderr or proc.stdout or f'exit {proc.returncode}').strip())
        return proc.stdout.strip()
    if name == 'tactile_shield_audit':
        return _run_node(['tools/shield-bench.js', '--json'])
    if name == 'tactile_thermal_eval':
        return _run_node(['tools/thermal-bench.js', '--json'])
    if name == 'tactile_sim2real_audit':
        trials = max(4, min(60, int(args.get('trials', 15))))
        seed = int(args.get('seed', 2026))
        return _run_node(['tools/sim2real-bench.js', '--trials', str(trials), '--seed', str(seed), '--json'])
    if name == 'tactile_active_explore':
        touches = max(4, min(36, int(args.get('touches', 12))))
        return _run_node(['tools/explore-bench.js', '--touches', str(touches), '--json'])
    if name == 'tactile_worldmodel_eval':
        return _run_node(['tools/worldmodel-bench.js', '--json'])
    if name == 'tactile_sensor_transfer':
        return _run_node(['tools/transfer-bench.js', '--json'])
    if name == 'tactile_lifecycle_eval':
        return _run_node(['tools/lifecycle-bench.js', '--json'])
    raise ValueError(f'unknown tool: {name}')


def handle_request(msg):
    if not isinstance(msg, dict) or msg.get('jsonrpc') != '2.0':
        return {'jsonrpc': '2.0', 'id': None, 'error': {'code': -32600, 'message': 'Invalid Request'}}
    req_id = msg.get('id')
    method = msg.get('method')
    params = msg.get('params') or {}

    # Notifications have no id and require no response.
    if req_id is None and isinstance(method, str) and method.startswith('notifications/'):
        return None

    if method == 'initialize':
        return {
            'jsonrpc': '2.0',
            'id': req_id,
            'result': {
                'protocolVersion': '2024-11-05',
                'capabilities': {'tools': {}},
                'serverInfo': SERVER_INFO,
            },
        }
    if method == 'ping':
        return {'jsonrpc': '2.0', 'id': req_id, 'result': {}}
    if method == 'tools/list':
        return {'jsonrpc': '2.0', 'id': req_id, 'result': {'tools': TOOLS}}
    if method == 'tools/call':
        tool_name = params.get('name')
        tool_args = params.get('arguments') or {}
        try:
            text = call_tool(tool_name, tool_args)
            return {
                'jsonrpc': '2.0',
                'id': req_id,
                'result': {'content': [{'type': 'text', 'text': text}], 'isError': False},
            }
        except Exception as exc:
            return {
                'jsonrpc': '2.0',
                'id': req_id,
                'result': {'content': [{'type': 'text', 'text': str(exc)}], 'isError': True},
            }
    return {
        'jsonrpc': '2.0',
        'id': req_id,
        'error': {'code': -32601, 'message': f'Method not found: {method}'},
    }


def main():
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            msg = json.loads(line)
        except json.JSONDecodeError:
            resp = {'jsonrpc': '2.0', 'id': None, 'error': {'code': -32700, 'message': 'Parse error'}}
        else:
            resp = handle_request(msg)
        if resp is not None:
            print(json.dumps(resp, ensure_ascii=False, separators=(',', ':')), flush=True)


if __name__ == '__main__':
    main()
