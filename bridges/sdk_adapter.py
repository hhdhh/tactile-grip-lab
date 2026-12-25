#!/usr/bin/env python3
"""Pluggable multi-vendor tactile sensor adapter SDK for Tactile Grip Lab.

Standard library only; zero external dependencies. Subclass TactileAdapter and
replace the synthetic read_raw() method with your hardware SDK (serial/CAN/USB/ROS).
Pipe directly into `node tools/stream.js` or `node tools/live.js --stdin`.
"""
import argparse
import json
import math
import sys
import time


class TactileAdapter:
    """Base contract for any vendor tactile sensor feeding taxels/1 JSONL."""

    def header(self):
        raise NotImplementedError

    def read_frame(self, seq, stamp_ms):
        raise NotImplementedError

    def stream(self, frames=None, hz=40):
        if not 12 <= hz <= 200 or (frames is not None and frames < 1):
            raise ValueError("use 12..200 Hz and a positive frame count")
        emit(self.header())
        seq = 0
        while frames is None or seq < frames:
            t0 = time.monotonic_ns() / 1e6
            pkt = self.read_frame(seq, t0)
            pkt["t_ms"] = t0
            pkt["seq"] = seq
            emit(pkt)
            seq += 1
            elapsed = (time.monotonic_ns() / 1e6 - t0) / 1000.0
            time.sleep(max(0.0, 1.0 / hz - elapsed))


def emit(record):
    print(json.dumps(record, allow_nan=False, separators=(",", ":")), flush=True)


class NonlinearFsrAdapter(TactileAdapter):
    """Reference adapter for 12-bit nonlinear piezoresistive FSR matrices (counts + LUT)."""

    def __init__(self):
        self.rows, self.cols = 4, 4
        self.lut = [[15, 0], [180, 12000], [520, 42000], [1100, 95000], [2200, 180000]]

    def header(self):
        return {
            "format": "taxels/1",
            "clock": "monotonic",
            "fixture": "synthetic",
            "config": {"model": "observe", "limit_N": 10, "limit_Pa": 150000},
            "layout": [{
                "id": "fsr_pad",
                "rows": self.rows,
                "cols": self.cols,
                "pitch_mm": 4.0,
                "unit": "counts",
                "full_scale": 4095,
                "lut": self.lut,
            }],
        }

    def read_frame(self, seq, stamp_ms):
        phase = math.sin(seq * 0.12)
        cx, cy = 1.5 + 0.4 * phase, 1.5
        vals = []
        for r in range(self.rows):
            for c in range(self.cols):
                w = math.exp(-0.5 * ((c - cx) ** 2 + (r - cy) ** 2) / 1.1)
                vals.append(int(round(15 + 620 * w)))
        return {
            "phase": "supported",
            "slip": False,
            "pads": [{"id": "fsr_pad", "status": "ok", "values": vals, "shear_N": None}],
        }


class ThreeAxisMagneticAdapter(TactileAdapter):
    """Reference adapter for 3-axis magnetic taxel arrays (e.g. Xela uSkin 4x4 fx,fy,fz).

    Aggregates per-taxel (fx, fy, fz) into calibrated normal force per cell (unit='N'),
    pad tangential shear_N=[sum_fx, sum_fy], and signed spin torque twist_Nmm about CoP.
    """

    def __init__(self):
        self.rows, self.cols, self.pitch = 4, 4, 4.7

    def header(self):
        return {
            "format": "taxels/1",
            "clock": "monotonic",
            "fixture": "synthetic",
            "config": {
                "model": "pinch",
                "load_N": 2.943,
                "mu": 0.55,
                "factor": 1.4,
                "limit_N": 8,
                "limit_Pa": 120000,
                "rate_N_s": 2,
                "contacts": {
                    "L": {"torsion_radius_mm": 9.0},
                    "R": {"torsion_radius_mm": 9.0},
                },
            },
            "layout": [
                {"id": "L", "rows": self.rows, "cols": self.cols, "pitch_mm": self.pitch, "unit": "N"},
                {"id": "R", "rows": self.rows, "cols": self.cols, "pitch_mm": self.pitch, "unit": "N", "flip_x": True},
            ],
        }

    def _pack_3axis(self, pad_id, taxels_xyz):
        """Convert row-major list of (fx_N, fy_N, fz_N) into a taxels/1 pad packet."""
        fz = [max(0.0, t[2]) for t in taxels_xyz]
        total_n = sum(fz)
        sx = sum(t[0] for t in taxels_xyz)
        sy = sum(t[1] for t in taxels_xyz)
        twist = 0.0
        if total_n > 1e-6:
            cx = sum(((i % self.cols) + 0.5) * self.pitch * fz[i] for i in range(len(fz))) / total_n
            cy = sum(((i // self.cols) + 0.5) * self.pitch * fz[i] for i in range(len(fz))) / total_n
            for i, (fx, fy, _) in enumerate(taxels_xyz):
                rx = ((i % self.cols) + 0.5) * self.pitch - cx
                ry = (self.rows - ((i // self.cols) + 0.5)) * self.pitch - (self.rows * self.pitch - cy)
                twist += rx * fy - ry * fx
        return {
            "id": pad_id,
            "status": "ok",
            "values": [round(v, 5) for v in fz],
            "shear_N": [round(sx, 5), round(sy, 5)],
            "twist_Nmm": round(twist, 4),
        }

    def read_frame(self, seq, stamp_ms):
        n_cells = self.rows * self.cols
        swirl = 0.012 * math.sin(seq * 0.15)
        pads = []
        for pid in ("L", "R"):
            taxels = []
            for r in range(self.rows):
                for c in range(self.cols):
                    dx, dy = c - 1.5, 1.5 - r
                    fz = 4.0 / n_cells
                    fx = -swirl * dy
                    fy = (1.4715 / n_cells) + swirl * dx
                    taxels.append((fx, fy, fz))
            pads.append(self._pack_3axis(pid, taxels))
        return {"phase": "free", "slip": False, "pads": pads}


class OpticalTactileAdapter(TactileAdapter):
    """Reference adapter for elastomer optical tactile arrays (e.g. GelSight/GelSlim style)."""

    def __init__(self):
        self.rows, self.cols = 12, 16

    def header(self):
        return {
            "format": "taxels/1",
            "clock": "monotonic",
            "fixture": "synthetic",
            "config": {"model": "observe", "limit_N": 10, "limit_Pa": 120000},
            "layout": [{
                "id": "gel_left",
                "rows": self.rows,
                "cols": self.cols,
                "pitch_mm": 1.25,
                "unit": "kPa",
                "rotate_deg": 90,
            }],
        }

    def read_frame(self, seq, stamp_ms):
        cx = 7.5 + 1.5 * math.sin(seq * 0.1)
        cy = 5.5 + 0.8 * math.cos(seq * 0.08)
        vals = [
            round(52.0 * math.exp(-0.5 * (((c - cx) / 2.2) ** 2 + ((r - cy) / 2.6) ** 2)), 3)
            for r in range(self.rows) for c in range(self.cols)
        ]
        return {
            "phase": "supported",
            "slip": False,
            "pads": [{"id": "gel_left", "status": "ok", "values": vals, "shear_N": None}],
        }


PROFILES = {
    "fsr": NonlinearFsrAdapter,
    "uskin": ThreeAxisMagneticAdapter,
    "optical": OpticalTactileAdapter,
}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--profile", choices=sorted(PROFILES), default="uskin",
                        help="vendor reference profile (default: uskin)")
    parser.add_argument("--frames", type=int, help="stop after N frames (default: continuous)")
    parser.add_argument("--hz", type=int, default=40, help="sampling rate in 12..200 Hz")
    args = parser.parse_args()
    PROFILES[args.profile]().stream(frames=args.frames, hz=args.hz)


if __name__ == "__main__":
    try:
        main()
    except (KeyboardInterrupt, BrokenPipeError):
        pass
    except ValueError as err:
        print("adapter:", err, file=sys.stderr)
        sys.exit(1)
