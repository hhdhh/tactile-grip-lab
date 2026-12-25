#!/usr/bin/env python3
"""Zero-dependency Augmented Random Search (ARS v2) continuous tactile policy trainer.

Trains compact linear-tanh policies (a = mid + half * tanh(W @ norm(obs) + b))
directly inside TactileGripLab's Python Gymnasium bridge using pure Python 3 stdlib
(no PyTorch, NumPy, or SciPy required), exports portable JSON policy checkpoints,
and verifies generalization on unseen held-out seeds.

Reference: Mania, Guy, Recht (NeurIPS 2018), "Simple random search provides a
competitive approach to reinforcement learning."
DISCLAIMER: Software research training benchmark only — not hardware-certified.
"""
import argparse
import json
import math
import os
import random
import sys

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
if SCRIPT_DIR not in sys.path:
    sys.path.insert(0, SCRIPT_DIR)

from tactile_gym_env import ENVS, TactileGymEnv, _blind_action  # noqa: E402

DISCLAIMER = 'simulation_ars_policy_trainer_not_hardware_certified'


class RunningStats:
    """Zero-preserving online RMS scaler so physical zero-errors (offset=0, tilt=0, peel=0) stay at 0."""

    def __init__(self, dim):
        self.dim = dim
        self.n = 0
        self.sum_sq = [1.0] * dim

    def observe(self, x):
        self.n += 1
        for i in range(self.dim):
            self.sum_sq[i] += x[i] * x[i]

    def std(self):
        denom = max(1, self.n)
        return [max(0.25, math.sqrt(v / denom)) for v in self.sum_sq]

    def snapshot(self):
        return [0.0] * self.dim, self.std()


class LinearTanhPolicy:
    """Portable zero-dependency continuous policy: a = mid + half * tanh(W @ norm(obs) + b)."""

    def __init__(self, obs_dim, act_low, act_high, weights=None, bias=None, obs_mean=None, obs_std=None):
        self.obs_dim = obs_dim
        self.act_dim = len(act_low)
        self.act_low = [float(v) for v in act_low]
        self.act_high = [float(v) for v in act_high]
        self.weights = [list(row) for row in weights] if weights is not None else [[0.0] * obs_dim for _ in range(self.act_dim)]
        self.bias = list(bias) if bias is not None else [0.0] * self.act_dim
        self.obs_mean = list(obs_mean) if obs_mean is not None else [0.0] * obs_dim
        self.obs_std = list(obs_std) if obs_std is not None else [1.0] * obs_dim

    def act(self, obs):
        x = [max(-5.0, min(5.0, (obs[i] - self.obs_mean[i]) / max(1e-2, self.obs_std[i]))) for i in range(self.obs_dim)]
        out = []
        for j in range(self.act_dim):
            z = self.bias[j]
            row = self.weights[j]
            for i in range(self.obs_dim):
                z += row[i] * x[i]
            mid = 0.5 * (self.act_low[j] + self.act_high[j])
            half = 0.5 * (self.act_high[j] - self.act_low[j])
            out.append(mid + half * math.tanh(max(-10.0, min(10.0, z))))
        return out

    def to_dict(self):
        return {
            'obs_dim': self.obs_dim,
            'act_low': self.act_low,
            'act_high': self.act_high,
            'weights': [[round(v, 5) for v in row] for row in self.weights],
            'bias': [round(v, 5) for v in self.bias],
            'obs_mean': [round(v, 5) for v in self.obs_mean],
            'obs_std': [round(v, 5) for v in self.obs_std],
        }

    @classmethod
    def from_dict(cls, d):
        return cls(
            d['obs_dim'],
            d['act_low'],
            d['act_high'],
            weights=d['weights'],
            bias=d['bias'],
            obs_mean=d['obs_mean'],
            obs_std=d['obs_std'],
        )


def _rollout(env, policy, seed, stats=None):
    obs, info = env.reset(seed=seed)
    total_r = 0.0
    steps = 0
    terminated = truncated = False
    while not (terminated or truncated):
        if stats is not None:
            stats.observe(obs)
        action = policy.act(obs)
        obs, rew, terminated, truncated, info = env.step(action)
        total_r += rew
        steps += 1
    return total_r, bool(info.get('success')), steps


def evaluate_policy(env_id, policy, seeds=(100, 101, 102, 103, 104)):
    rewards = []
    passes = 0
    with TactileGymEnv(env_id) as env:
        for s in seeds:
            r, ok, _ = _rollout(env, policy, seed=s)
            rewards.append(round(r, 2))
            if ok:
                passes += 1
    return {
        'seeds': list(seeds),
        'mean_reward': round(sum(rewards) / max(1, len(rewards)), 2),
        'pass_count': passes,
        'total_seeds': len(seeds),
        'pass_rate_pct': round((passes / max(1, len(seeds))) * 100.0, 1),
        'rewards': rewards,
    }


def _evaluate_blind(env_id, seeds=(100, 101, 102, 103, 104)):
    rewards = []
    passes = 0
    with TactileGymEnv(env_id) as env:
        for s in seeds:
            obs, info = env.reset(seed=s)
            total_r = 0.0
            terminated = truncated = False
            while not (terminated or truncated):
                obs, rew, terminated, truncated, info = env.step(_blind_action(env_id, obs))
                total_r += rew
            rewards.append(round(total_r, 2))
            if info.get('success'):
                passes += 1
    return {
        'mean_reward': round(sum(rewards) / max(1, len(rewards)), 2),
        'pass_count': passes,
        'total_seeds': len(seeds),
        'pass_rate_pct': round((passes / max(1, len(seeds))) * 100.0, 1),
    }


def train_ars(env_id, iters=22, n_dirs=10, top_k=4, lr=0.35, noise=0.50, seed=7):
    rng = random.Random(seed)
    heldout_seeds = (100, 101, 102, 103, 104)
    # 7 diverse validation seeds spanning both low- and high-friction perturbations (risk-averse CVaR selection)
    val_seeds = (seed + 1, seed + 2, seed + 5, seed + 11, seed + 13, seed + 17, seed + 29)
    blind_eval = _evaluate_blind(env_id, heldout_seeds)

    with TactileGymEnv(env_id) as env:
        obs0, _ = env.reset(seed=seed)
        obs_dim = len(obs0)
        act_low = env.action_spec['low']
        act_high = env.action_spec['high']
        act_dim = len(act_low)

        stats = RunningStats(obs_dim)
        stats.observe(obs0)

        W = [[0.0] * obs_dim for _ in range(act_dim)]
        # Start bias at blind baseline action so every task genuinely learns from 0/5 FAIL
        blind0 = _blind_action(env_id, obs0)
        b = []
        for j in range(act_dim):
            mid = 0.5 * (act_low[j] + act_high[j])
            half = max(1e-6, 0.5 * (act_high[j] - act_low[j]))
            u = max(-0.92, min(0.92, (blind0[j] - mid) / half))
            b.append(0.5 * math.log((1.0 + u) / (1.0 - u)))

        mean0, std0 = stats.snapshot()
        init_pol = LinearTanhPolicy(obs_dim, act_low, act_high, W, b, mean0, std0)
        init_r, _, _ = _rollout(env, init_pol, seed=seed, stats=stats)

        def val_score(pol):
            rs, oks = [], 0
            for vs in val_seeds:
                rv, okv, _ = _rollout(env, pol, seed=vs)
                rs.append(rv)
                if okv:
                    oks += 1
            return (oks, min(rs), sum(rs) / len(rs))

        best_key = val_score(init_pol)
        best_policy = LinearTanhPolicy(obs_dim, act_low, act_high, W, b, *stats.snapshot())
        curve = [round(init_r, 2)]

        for it in range(iters):
            mean_cur, std_cur = stats.snapshot()
            cur_noise = max(0.14, noise * (0.96 ** it))
            train_seed = seed + (it % 7)
            rollouts = []

            for _ in range(n_dirs):
                dW = [[rng.gauss(0.0, 1.0) for _ in range(obs_dim)] for _ in range(act_dim)]
                db = [rng.gauss(0.0, 1.0) for _ in range(act_dim)]

                Wp = [[W[j][i] + cur_noise * dW[j][i] for i in range(obs_dim)] for j in range(act_dim)]
                bp = [b[j] + cur_noise * db[j] for j in range(act_dim)]
                pol_p = LinearTanhPolicy(obs_dim, act_low, act_high, Wp, bp, mean_cur, std_cur)
                rp, okp, _ = _rollout(env, pol_p, train_seed, stats=stats)

                Wm = [[W[j][i] - cur_noise * dW[j][i] for i in range(obs_dim)] for j in range(act_dim)]
                bm = [b[j] - cur_noise * db[j] for j in range(act_dim)]
                pol_m = LinearTanhPolicy(obs_dim, act_low, act_high, Wm, bm, mean_cur, std_cur)
                rm, okm, _ = _rollout(env, pol_m, train_seed, stats=stats)

                rollouts.append((max(rp, rm), rp, rm, dW, db))
                if rp > best_key[2] or (okp and best_key[0] < len(val_seeds)):
                    vk = val_score(pol_p)
                    if vk > best_key:
                        best_key, best_policy = vk, pol_p
                if rm > best_key[2] or (okm and best_key[0] < len(val_seeds)):
                    vk = val_score(pol_m)
                    if vk > best_key:
                        best_key, best_policy = vk, pol_m

            rollouts.sort(key=lambda item: item[0], reverse=True)
            elites = rollouts[:top_k]
            flat_r = [r for _, rp, rm, _, _ in elites for r in (rp, rm)]
            mean_r = sum(flat_r) / len(flat_r)
            std_r = math.sqrt(sum((r - mean_r) ** 2 for r in flat_r) / len(flat_r))
            scale = lr / (top_k * max(1e-3, std_r))

            for _, rp, rm, dW, db in elites:
                diff = rp - rm
                for j in range(act_dim):
                    b[j] += scale * diff * db[j]
                    for i in range(obs_dim):
                        W[j][i] += scale * diff * dW[j][i]

            eval_pol = LinearTanhPolicy(obs_dim, act_low, act_high, W, b, *stats.snapshot())
            vk = val_score(eval_pol)
            curve.append(round(vk[2], 2))
            if vk > best_key:
                best_key, best_policy = vk, eval_pol
            elif best_key[0] > vk[0]:
                for j in range(act_dim):
                    b[j] = 0.5 * b[j] + 0.5 * best_policy.bias[j]
                    for i in range(obs_dim):
                        W[j][i] = 0.5 * W[j][i] + 0.5 * best_policy.weights[j][i]

    heldout = evaluate_policy(env_id, best_policy, heldout_seeds)
    return {
        'env': env_id,
        'algorithm': 'ARS-v2 (linear-tanh, zero-dep stdlib)',
        'iters': iters,
        'seed': seed,
        'initial_reward': round(init_r, 2),
        'final_curve_tail': curve[-5:],
        'blind_heldout': blind_eval,
        'trained_heldout': heldout,
        'policy': best_policy.to_dict(),
        'disclaimer': DISCLAIMER,
    }


def format_markdown(results):
    lines = [
        '# Tactile Grip Lab · 零依赖 ARS 强化学习策略训练报告（未知种子泛化）',
        '',
        '| Environment | Blind Held-Out (5 seeds) | Learned ARS Policy (5 unseen seeds) | Improvement |',
        '|---|---|---|---|',
    ]
    for r in results:
        b = r['blind_heldout']
        t = r['trained_heldout']
        delta = round(t['mean_reward'] - b['mean_reward'], 2)
        sign = '+' if delta >= 0 else ''
        lines.append(
            f"| `{r['env']}` | {b['mean_reward']} ({b['pass_count']}/{b['total_seeds']}) "
            f"| **{t['mean_reward']} ({t['pass_count']}/{t['total_seeds']} · {t['pass_rate_pct']}%)** | `{sign}{delta}` |"
        )
    lines.extend(['', f'> {DISCLAIMER}'])
    return '\n'.join(lines)


def main():
    ap = argparse.ArgumentParser(description='Zero-dependency ARS tactile RL policy trainer')
    ap.add_argument('--env', default='all', help=f"Environment id ({', '.join(ENVS)}, or 'all')")
    ap.add_argument('--iters', type=int, default=20)
    ap.add_argument('--seed', type=int, default=7)
    ap.add_argument('--save', help='Save trained checkpoint JSON (refuses overwrite without --force)')
    ap.add_argument('--eval', dest='eval_path', help='Load saved JSON checkpoint and run held-out evaluation')
    ap.add_argument('--force', action='store_true')
    ap.add_argument('--json', action='store_true')
    args = ap.parse_args()

    if args.eval_path:
        with open(args.eval_path, 'r', encoding='utf-8') as f:
            ckpt = json.load(f)
        pol = LinearTanhPolicy.from_dict(ckpt['policy'])
        ev = evaluate_policy(ckpt['env'], pol)
        out = {'env': ckpt['env'], 'checkpoint': args.eval_path, 'heldout': ev, 'disclaimer': DISCLAIMER}
        print(json.dumps(out, indent=2))
        return

    targets = list(ENVS) if args.env == 'all' else [args.env]
    results = [train_ars(env_id, iters=args.iters, seed=args.seed) for env_id in targets]

    if args.save:
        if os.path.exists(args.save) and not args.force:
            print(f'Refuse overwrite without --force: {args.save}', file=sys.stderr)
            sys.exit(1)
        payload = results[0] if len(results) == 1 else {'policies': results, 'disclaimer': DISCLAIMER}
        os.makedirs(os.path.dirname(os.path.abspath(args.save)), exist_ok=True)
        with open(args.save, 'w', encoding='utf-8') as f:
            json.dump(payload, f, indent=2)

    if args.json:
        print(json.dumps(results[0] if len(results) == 1 else {'results': results, 'disclaimer': DISCLAIMER}, indent=2))
    else:
        print(format_markdown(results))


if __name__ == '__main__':
    main()
