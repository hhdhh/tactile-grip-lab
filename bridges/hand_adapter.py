#!/usr/bin/env python3
"""Multi-vendor dexterous hand tactile stream adapter (standard library only).

Generates nominal taxels/1 + multifinger JSONL streams matching src/hand.js profiles
for Inspire RH56, Allegro+uSkin, PaXini DexH13, Shadow 5F and Unitree Dex3-1 styles.
Replace _sample_zone() with your vendor SDK (Modbus/CAN/ROS 2/USB) for real hands.

Example:
  python3 bridges/hand_adapter.py --hand inspire --frames 8 | node tools/stream.js
  python3 bridges/hand_adapter.py --hand inspire | node tools/live.js --stdin
"""
import argparse
import json
import math
import sys
import time

HAND_SPECS = {
    "inspire": {
        "profile": "inspire_rh56",
        "mu": 0.60,
        "load_N": 2.943,
        "zones": [
            ("T", "a", 0.65, 12, 8, 1.5, 8.0, 0.55),
            ("Palm", "a", 0.35, 12, 12, 2.5, 12.0, 0.60),
            ("I", "b", 0.30, 12, 8, 1.5, 4.5, 0.55),
            ("I_mid", "b", 0.15, 8, 8, 1.8, 4.0, 0.55),
            ("M", "b", 0.25, 12, 8, 1.5, 4.5, 0.55),
            ("R", "b", 0.18, 12, 8, 1.5, 3.5, 0.55),
            ("P", "b", 0.12, 10, 8, 1.5, 2.8, 0.50),
        ],
    },
    "allegro_uskin": {
        "profile": "allegro_uskin",
        "mu": 0.55,
        "load_N": 2.943,
        "zones": [
            ("T", "a", 1.00, 4, 4, 4.7, 8.0, 0.55),
            ("I", "b", 0.40, 4, 4, 4.7, 5.0, 0.55),
            ("M", "b", 0.35, 4, 4, 4.7, 5.0, 0.55),
            ("R", "b", 0.25, 4, 4, 4.7, 4.5, 0.55),
        ],
    },
    "paxini": {
        "profile": "paxini_dexh13",
        "mu": 0.60,
        "load_N": 2.943,
        "zones": [
            ("T", "a", 0.70, 8, 8, 2.0, 8.0, 0.58),
            ("Palm", "a", 0.30, 8, 10, 3.0, 10.0, 0.60),
            ("I", "b", 0.30, 8, 8, 2.0, 5.0, 0.58),
            ("I_mid", "b", 0.10, 6, 8, 2.0, 4.0, 0.58),
            ("M", "b", 0.35, 8, 8, 2.0, 5.0, 0.58),
            ("R", "b", 0.25, 8, 8, 2.0, 4.5, 0.55),
        ],
    },
    "shadow": {
        "profile": "shadow_5f",
        "mu": 0.55,
        "load_N": 2.943,
        "zones": [
            ("T", "a", 1.00, 16, 12, 1.25, 8.0, 0.55),
            ("I", "b", 0.35, 16, 12, 1.25, 4.5, 0.55),
            ("M", "b", 0.30, 16, 12, 1.25, 4.5, 0.55),
            ("R", "b", 0.20, 16, 12, 1.25, 3.5, 0.55),
            ("P", "b", 0.15, 16, 12, 1.25, 2.5, 0.50),
        ],
    },
    "dex3": {
        "profile": "unitree_dex3",
        "mu": 0.60,
        "load_N": 2.943,
        "zones": [
            ("T", "a", 0.65, 8, 6, 2.2, 8.0, 0.58),
            ("Palm", "a", 0.35, 8, 8, 3.0, 10.0, 0.60),
            ("I", "b", 0.50, 8, 6, 2.2, 5.5, 0.58),
            ("M", "b", 0.50, 8, 6, 2.2, 5.5, 0.58),
        ],
    },
}


def emit(obj):
    print(json.dumps(obj, allow_nan=False, separators=(",", ":")), flush=True)


def make_header(spec, observe_only=False):
    zones = spec["zones"]
    max_limit_n = max(8.0, *(z[6] for z in zones))
    if observe_only:
        cfg = {"model": "observe", "limit_N": max_limit_n, "limit_Pa": 120000}
    else:
        cfg = {
            "model": "multifinger",
            "fingers": [{"id": z[0], "side": z[1], "share": z[2]} for z in zones],
            "load_N": spec["load_N"],
            "mu": spec["mu"],
            "factor": 1.4,
            "limit_N": max_limit_n,
            "limit_Pa": 120000,
            "rate_N_s": 2.0,
            "contacts": {z[0]: {"limit_N": z[6], "mu": z[7]} for z in zones},
        }
    layout = [
        {"id": z[0], "rows": z[3], "cols": z[4], "pitch_mm": z[5], "unit": "kPa"}
        for z in zones
    ]
    return {
        "format": "taxels/1",
        "clock": "monotonic",
        "fixture": "synthetic",
        "hand_profile": spec["profile"],
        "config": cfg,
        "layout": layout,
    }


def sample_zone(rows, cols, pitch_mm, normal_n, seq, idx):
    """Synthesize a smooth contact patch conserving exact normal_n (in kPa)."""
    cx = (cols - 1) / 2.0 + 0.35 * math.sin(seq * 0.08 + idx)
    cy = (rows - 1) / 2.0 + 0.35 * math.cos(seq * 0.06 + idx * 1.7)
    sx = max(0.8, cols * 0.22)
    sy = max(0.8, rows * 0.22)
    raw = [
        math.exp(-0.5 * (((c - cx) / sx) ** 2 + ((r - cy) / sy) ** 2))
        for r in range(rows) for c in range(cols)
    ]
    total = sum(raw)
    # normal_n = sum(kPa * 1000) * pitch_mm^2 * 1e-6 => sum(kPa) = normal_n * 1000 / pitch_mm^2
    scale = normal_n * 1000.0 / (total * pitch_mm * pitch_mm)
    return [round(v * scale, 4) for v in raw]


def run(hand_name, frames=None, hz=40, observe_only=False):
    if not 12 <= hz <= 200 or (frames is not None and frames < 1):
        raise ValueError("use 12..200 Hz and positive frame count")
    spec = HAND_SPECS[hand_name]
    emit(make_header(spec, observe_only=observe_only))
    seq = 0
    while frames is None or seq < frames:
        t0 = time.monotonic_ns() / 1e6
        q = 4.2 + 0.15 * math.sin(seq * 0.07)
        load_n = spec["load_N"]
        pads = []
        for idx, z in enumerate(spec["zones"]):
            zid, _, share, rows, cols, pitch, _, _ = z
            vals = sample_zone(rows, cols, pitch, q * share, seq, idx)
            shear = None if observe_only else [0.0, round(load_n * share / 2.0, 5)]
            pads.append({"id": zid, "status": "ok", "values": vals, "shear_N": shear})
        emit({"t_ms": t0, "seq": seq, "phase": "free", "slip": False, "pads": pads})
        seq += 1
        elapsed = (time.monotonic_ns() / 1e6 - t0) / 1000.0
        time.sleep(max(0.0, 1.0 / hz - elapsed))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--hand", choices=sorted(HAND_SPECS), default="inspire",
                        help="dexterous hand reference profile (default: inspire)")
    parser.add_argument("--frames", type=int, help="stop after N frames (default: continuous)")
    parser.add_argument("--hz", type=int, default=40, help="sampling rate in 12..200 Hz")
    parser.add_argument("--observe-only", action="store_true", help="emit normal-pressure observe-only stream")
    args = parser.parse_args()
    run(args.hand, frames=args.frames, hz=args.hz, observe_only=args.observe_only)


if __name__ == "__main__":
    try:
        main()
    except (KeyboardInterrupt, BrokenPipeError):
        pass
    except ValueError as err:
        print("hand_adapter:", err, file=sys.stderr)
        sys.exit(1)
