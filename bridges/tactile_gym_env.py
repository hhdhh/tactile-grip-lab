#!/usr/bin/env python3
"""Zero-dependency Gymnasium-compatible Python RL / VLA environment bridge
for Tactile Grip Lab.

Connects to ``tools/gym-worker.js`` over local stdin/stdout JSONL pipes so Python
RL/VLA code steps the exact same Cattaneo-Mindlin slip, Whitney peg-in-hole,
Bayesian mu-identification, and DLO cable-following physics kernels as Node.js.

No third-party packages required (pure Python 3 stdlib; optional NumPy conversion).
DISCLAIMER: Software research simulation only — not hardware-certified.
"""
import argparse
import json
import os
import subprocess
import sys

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
WORKER = os.path.join(ROOT, 'tools', 'gym-worker.js')
ENVS = ('wet_slip_catch', 'peg_in_hole', 'soapy_mu_lift', 'cable_follow', 'delayed_pour_mpc')
DISCLAIMER = 'simulation_gym_bridge_not_hardware_certified'


class TactileGymEnv:
    """Gymnasium v1.0-style environment: reset(seed) -> (obs, info), step(action) -> 5-tuple."""

    def __init__(self, env_id='wet_slip_catch', options=None, shield=False):
        if env_id not in ENVS:
            raise ValueError(f'Unknown env_id {env_id!r}; expected one of {ENVS}')
        self.env_id = env_id
        self.options = dict(options or {})
        if shield:
            self.options['shield'] = True
        self.obs_names = []
        self.action_spec = {}
        self._proc = subprocess.Popen(
            ['node', WORKER],
            cwd=ROOT,
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            bufsize=1,
        )

    def _rpc(self, payload):
        if self._proc is None or self._proc.poll() is not None:
            raise RuntimeError('Gym worker process is not running')
        self._proc.stdin.write(json.dumps(payload) + '\n')
        self._proc.stdin.flush()
        line = self._proc.stdout.readline()
        if not line:
            err = self._proc.stderr.read().strip() if self._proc.stderr else ''
            raise RuntimeError(f'Gym worker closed unexpectedly: {err}')
        resp = json.loads(line)
        if not resp.get('ok'):
            raise RuntimeError(resp.get('error', 'Gym worker error'))
        return resp

    def reset(self, seed=0, options=None):
        opts = {**self.options, **(options or {})}
        resp = self._rpc({'cmd': 'reset', 'env': self.env_id, 'seed': seed, 'options': opts})
        self.obs_names = resp.get('obs_names', [])
        self.action_spec = resp.get('action_spec', {})
        return resp['obs'], resp['info']

    def step(self, action):
        act = list(action) if isinstance(action, (list, tuple)) else [float(action)]
        resp = self._rpc({'cmd': 'step', 'action': act})
        return resp['obs'], float(resp['reward']), bool(resp['terminated']), bool(resp['truncated']), resp['info']

    def close(self):
        if self._proc is not None:
            try:
                if self._proc.poll() is None:
                    self._proc.stdin.write(json.dumps({'cmd': 'close'}) + '\n')
                    self._proc.stdin.flush()
                    self._proc.stdin.close()
                    self._proc.wait(timeout=2)
            except Exception:
                self._proc.kill()
            finally:
                self._proc = None

    def __enter__(self):
        return self

    def __exit__(self, exc_type, exc, tb):
        self.close()


def _heuristic_action(env_id, obs, info):
    if env_id == 'wet_slip_catch':
        # obs: [normal_N, load_N, peel_fraction, peel_shift_mm, z_mm, vz_mm_s, shear_ratio]
        peel, z_mm, shear_ratio = obs[2], obs[4], obs[6]
        if peel > 0.12 or z_mm > 0.1 or shear_ratio > 0.72:
            return [0.85]
        return [0.0]
    if env_id == 'peg_in_hole':
        hints = info.get('hints') or {}
        stop = info.get('phase') in ('JAMMING_RISK', 'WEDGING_LOCK', 'SEATED')
        return [float(hints.get('lateral_nudge_mm', 0.0)), float(hints.get('angular_nudge_deg', 0.0)), 0.0 if stop else 1.0]
    if env_id == 'soapy_mu_lift':
        rec_n = info.get('recommended_normal_N')
        return [float(rec_n) if rec_n is not None else float(obs[0])]
    if env_id == 'cable_follow':
        hints = info.get('hints') or {}
        return [float(hints.get('steer_y_mm', 0.0)), float(hints.get('steer_pitch_deg', 0.0)), 1.0]
    if env_id == 'delayed_pour_mpc':
        rec_n = info.get('mpc_recommended_N')
        ceil_n = info.get('force_ceiling_N') or 12.8
        return [float(rec_n) if rec_n is not None else min(float(obs[0]), float(ceil_n))]
    return [0.0]


def _blind_action(env_id, obs):
    if env_id == 'wet_slip_catch':
        return [0.0]
    if env_id == 'peg_in_hole':
        return [0.0, 0.0, 1.0]
    if env_id == 'soapy_mu_lift':
        return [3.8]
    if env_id == 'cable_follow':
        return [0.0, 0.0, 1.0]
    if env_id == 'delayed_pour_mpc':
        return [4.2]
    return [0.0]


def run_demo(seed=42):
    summary = []
    for env_id in ENVS:
        row = {'env': env_id}
        for label, use_tactile in (('tactile_policy', True), ('blind_baseline', False)):
            with TactileGymEnv(env_id) as env:
                obs, info = env.reset(seed=seed)
                total_reward = 0.0
                steps = 0
                terminated = truncated = False
                while not (terminated or truncated):
                    act = _heuristic_action(env_id, obs, info) if use_tactile else _blind_action(env_id, obs)
                    obs, rew, terminated, truncated, info = env.step(act)
                    total_reward += rew
                    steps += 1
                row[label] = {
                    'steps': steps,
                    'reward': round(total_reward, 2),
                    'success': bool(info.get('success')),
                    'obs_dim': len(obs),
                }
        summary.append(row)
    return {'bridge': 'TactileGymEnv', 'envs': summary, 'disclaimer': DISCLAIMER}


def format_markdown(rep):
    lines = [
        '# Tactile Gym RL Bridge · Python 5 任务闭环对比（零依赖）',
        '',
        '| Environment | Obs Dim | Blind Reward / Success | Tactile Policy Reward / Success |',
        '|---|---:|---|---|',
    ]
    for e in rep['envs']:
        b, t = e['blind_baseline'], e['tactile_policy']
        lines.append(
            f"| `{e['env']}` | {t['obs_dim']} | {b['reward']} ({'PASS' if b['success'] else 'FAIL'}) "
            f"| **{t['reward']} ({'PASS' if t['success'] else 'FAIL'})** |"
        )
    lines.extend(['', f"> {rep['disclaimer']}"])
    return '\n'.join(lines)


def main():
    ap = argparse.ArgumentParser(description='Zero-dependency Gymnasium-compatible Python bridge for Tactile Grip Lab')
    ap.add_argument('--demo', action='store_true', help='Run all 4 environments comparing blind vs tactile baseline')
    ap.add_argument('--json', action='store_true', help='Emit JSON output')
    ap.add_argument('--seed', type=int, default=42)
    args = ap.parse_args()
    if args.demo or True:
        rep = run_demo(seed=args.seed)
        if args.json:
            print(json.dumps(rep, indent=2))
        else:
            print(format_markdown(rep))


if __name__ == '__main__':
    main()
