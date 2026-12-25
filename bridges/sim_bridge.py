#!/usr/bin/env python3
"""MuJoCo / Isaac-style 3D contact cloud -> Tactile Grip Lab v1 JSONL bridge.

Pure Python 3 standard library. Projects 3D simulator contact points and 3D world
force vectors onto each finger pad's orthonormal frame (u, v, n), rasterizes
normal pressure with exact force-conserving Hertzian/Gaussian kernels, and
computes pad shear_N and torsional twist_Nmm.

DISCLAIMER: Research simulation bridge only. Does not execute MuJoCo/Isaac
binaries on its own (optional lazy `mujoco` hook provided) and carries no
hardware safety certification.
"""
import argparse
import json
import math
import sys


def _dot(a, b):
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]


def _sub(a, b):
    return (a[0] - b[0], a[1] - b[1], a[2] - b[2])


def _norm(v):
    return math.sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2])


def _unit(v):
    n = _norm(v)
    if n < 1e-12:
        raise ValueError('ZERO_AXIS_VECTOR')
    return (v[0] / n, v[1] / n, v[2] / n)


class PadSpec:
    """Geometry and 3D mounting pose of one planar virtual tactile array."""

    def __init__(self, pad_id, rows=16, cols=12, pitch_mm=1.5,
                 origin_m=(0.0, 0.0, 0.0), axis_u=(1.0, 0.0, 0.0),
                 axis_v=(0.0, 0.0, 1.0), axis_n=(0.0, 1.0, 0.0), sigma_mm=None):
        if rows < 2 or cols < 2 or pitch_mm <= 0:
            raise ValueError('INVALID_PAD_GEOMETRY')
        self.pad_id = str(pad_id)
        self.rows = int(rows)
        self.cols = int(cols)
        self.pitch_mm = float(pitch_mm)
        self.origin_m = tuple(float(x) for x in origin_m)
        self.axis_u = _unit(axis_u)
        self.axis_v = _unit(axis_v)
        self.axis_n = _unit(axis_n)
        if abs(_dot(self.axis_u, self.axis_v)) > 1e-4 or abs(_dot(self.axis_u, self.axis_n)) > 1e-4:
            raise ValueError('NON_ORTHOGONAL_PAD_FRAME')
        self.sigma_mm = float(sigma_mm if sigma_mm is not None else 1.6 * self.pitch_mm)


class SimContactProjector:
    """Projects 3D simulator contact points onto planar tactile arrays with exact force conservation."""

    def __init__(self, pad_specs):
        if not pad_specs:
            raise ValueError('EMPTY_PAD_SPECS')
        self.specs = list(pad_specs)
        self.by_id = {s.pad_id: s for s in self.specs}
        if len(self.by_id) != len(self.specs):
            raise ValueError('DUPLICATE_PAD_ID')

    def project_frame(self, contacts, t_ms, seq=None, phase='free', load_N=None):
        """Convert list of 3D contacts -> synchronized Tactile Grip Lab v1 frame.

        Each contact dict:
          {'pad_id': str, 'pos_m': [x,y,z], 'force_world_N': [fx,fy,fz], 'radius_mm': optional}
        where force_world_N is the force exerted by the pad ON the object (consistent with PROTOCOL.md).
        """
        grouped = {s.pad_id: [] for s in self.specs}
        for c in contacts:
            pid = c.get('pad_id')
            if pid not in grouped:
                raise ValueError(f'UNKNOWN_PAD_ID:{pid}')
            grouped[pid].append(c)

        pads = []
        for spec in self.specs:
            rows, cols, pitch = spec.rows, spec.cols, spec.pitch_mm
            width_mm = cols * pitch
            height_mm = rows * pitch
            cell_area_m2 = (pitch * 1e-3) ** 2
            grid = [[0.0 for _ in range(cols)] for _ in range(rows)]

            sum_fu = 0.0
            sum_fv = 0.0
            sum_fn = 0.0
            cop_u_num = 0.0
            cop_v_num = 0.0
            local_shears = []

            for c in grouped[spec.pad_id]:
                rel_m = _sub(c['pos_m'], spec.origin_m)
                u_mm = _dot(rel_m, spec.axis_u) * 1000.0 + width_mm / 2.0
                v_mm = _dot(rel_m, spec.axis_v) * 1000.0 + height_mm / 2.0
                f_world = c['force_world_N']
                fn = max(0.0, _dot(f_world, spec.axis_n))
                fu = _dot(f_world, spec.axis_u)
                fv = _dot(f_world, spec.axis_v)
                if fn <= 1e-12:
                    continue
                sigma = max(0.5 * pitch, float(c.get('radius_mm', spec.sigma_mm)))
                inv2s2 = 0.5 / (sigma * sigma)

                # Rasterize contact onto grid with exact force-conserving normalization.
                weights = []
                w_sum = 0.0
                for r in range(rows):
                    # Row 0 is top of image (+v), matching PROTOCOL.md convention.
                    cy = height_mm - (r + 0.5) * pitch
                    dy2 = (cy - v_mm) ** 2
                    row_w = []
                    for col in range(cols):
                        cx = (col + 0.5) * pitch
                        w = math.exp(-((cx - u_mm) ** 2 + dy2) * inv2s2)
                        row_w.append(w)
                        w_sum += w
                    weights.append(row_w)
                if w_sum > 1e-15:
                    scale = fn / (w_sum * cell_area_m2)
                    for r in range(rows):
                        for col in range(cols):
                            grid[r][col] += weights[r][col] * scale

                sum_fn += fn
                sum_fu += fu
                sum_fv += fv
                cop_u_num += u_mm * fn
                cop_v_num += v_mm * fn
                local_shears.append((u_mm, v_mm, fu, fv))

            if sum_fn > 1e-9:
                cop_u = cop_u_num / sum_fn
                cop_v = cop_v_num / sum_fn
                twist_nmm = sum((u - cop_u) * fv - (v - cop_v) * fu for u, v, fu, fv in local_shears)
            else:
                twist_nmm = 0.0

            pad_out = {
                'id': spec.pad_id,
                'pitch_mm': pitch,
                'status': 'ok',
                'p_Pa': [[round(v, 2) for v in row] for row in grid],
                'shear_N': [round(sum_fu, 4), round(sum_fv, 4)],
                'twist_Nmm': round(twist_nmm, 3),
            }
            pads.append(pad_out)

        frame = {'t_ms': float(t_ms), 'phase': phase, 'slip': False, 'pads': pads}
        if seq is not None:
            frame['seq'] = int(seq)
        if load_N is not None:
            frame['load_N'] = round(float(load_N), 4)
        return frame


def mujoco_contacts_to_frame(model, data, projector, geom_to_pad, t_ms, seq=None, phase='free'):
    """Optional drop-in helper for live MuJoCo Python loops (lazy imports mujoco)."""
    import mujoco  # noqa: F401 (only imported when caller supplies real mjModel/mjData)
    contacts = []
    force6 = [0.0] * 6
    for i in range(int(data.ncon)):
        con = data.contact[i]
        g1, g2 = int(con.geom1), int(con.geom2)
        pad_id = geom_to_pad.get(g1) or geom_to_pad.get(g2)
        if not pad_id:
            continue
        sign = 1.0 if g1 in geom_to_pad else -1.0
        mujoco.mj_contactForce(model, data, i, force6)
        # Rotate contact-local wrench into world frame using con.frame (3x3 row-major).
        fr = con.frame
        fx = sign * (fr[0] * force6[0] + fr[3] * force6[1] + fr[6] * force6[2])
        fy = sign * (fr[1] * force6[0] + fr[4] * force6[1] + fr[7] * force6[2])
        fz = sign * (fr[2] * force6[0] + fr[5] * force6[1] + fr[8] * force6[2])
        contacts.append({
            'pad_id': pad_id,
            'pos_m': [float(con.pos[0]), float(con.pos[1]), float(con.pos[2])],
            'force_world_N': [fx, fy, fz],
        })
    return projector.project_frame(contacts, t_ms=t_ms, seq=seq, phase=phase)


def _emit(obj):
    print(json.dumps(obj, allow_nan=False, separators=(',', ':')), flush=True)


def run_sim_demo(scenario, frames, rate_hz):
    dt_ms = 1000.0 / rate_hz
    if scenario == 'dexterous-cube':
        specs = [
            PadSpec('T', 8, 8, 2.0, origin_m=(-0.03, 0.0, 0.0), axis_u=(0, 1, 0), axis_v=(0, 0, 1), axis_n=(1, 0, 0)),
            PadSpec('I', 8, 8, 2.0, origin_m=(0.03, -0.015, 0.0), axis_u=(0, -1, 0), axis_v=(0, 0, 1), axis_n=(-1, 0, 0)),
            PadSpec('M', 8, 8, 2.0, origin_m=(0.03, 0.0, 0.0), axis_u=(0, -1, 0), axis_v=(0, 0, 1), axis_n=(-1, 0, 0)),
            PadSpec('R', 8, 8, 2.0, origin_m=(0.03, 0.015, 0.0), axis_u=(0, -1, 0), axis_v=(0, 0, 1), axis_n=(-1, 0, 0)),
        ]
        proj = SimContactProjector(specs)
        _emit({
            'version': 1,
            'clock': 'unknown',
            'hand_profile': 'allegro_uskin',
            'config': {
                'model': 'multifinger',
                'fingers': [
                    {'id': 'T', 'side': 'a', 'share': 1.0},
                    {'id': 'I', 'side': 'b', 'share': 0.4},
                    {'id': 'M', 'side': 'b', 'share': 0.35},
                    {'id': 'R', 'side': 'b', 'share': 0.25},
                ],
                'load_N': 2.6, 'mu': 0.55, 'factor': 1.4, 'limit_N': 8, 'limit_Pa': 120000, 'rate_N_s': 2,
            },
        })
        shares = {'T': 1.0, 'I': 0.4, 'M': 0.35, 'R': 0.25}
        for k in range(frames):
            t_ms = round(k * dt_ms, 2)
            contacts = []
            for s in specs:
                sh = shares[s.pad_id]
                fn = 3.8 * sh
                fv = 1.3 * sh
                sign = 1.0 if s.pad_id == 'T' else -1.0
                # Two sub-contacts per finger pad to simulate realistic multi-point patch + gentle swirl
                for j, dz in enumerate((-0.0025, 0.0025)):
                    contacts.append({
                        'pad_id': s.pad_id,
                        'pos_m': [s.origin_m[0], s.origin_m[1] + (0.001 if j else -0.001), s.origin_m[2] + dz],
                        'force_world_N': [sign * fn / 2.0, (0.04 if j else -0.04) * math.sin(k / 5.0), fv / 2.0],
                        'radius_mm': 2.8,
                    })
            _emit(proj.project_frame(contacts, t_ms=t_ms, seq=k))
        return

    # Pinch scenarios: paper-cup (buckling!), strawberry (soft compliant!), aluminum-can (stiff!)
    specs = [
        PadSpec('L', 16, 12, 1.5, origin_m=(-0.035, 0.0, 0.0), axis_u=(0, 1, 0), axis_v=(0, 0, 1), axis_n=(1, 0, 0)),
        PadSpec('R', 16, 12, 1.5, origin_m=(0.035, 0.0, 0.0), axis_u=(0, -1, 0), axis_v=(0, 0, 1), axis_n=(-1, 0, 0)),
    ]
    proj = SimContactProjector(specs)
    _emit({
        'version': 1,
        'clock': 'unknown',
        'config': {'model': 'pinch', 'load_N': 1.8, 'mu': 0.55, 'factor': 1.4, 'limit_N': 8, 'limit_Pa': 120000, 'rate_N_s': 2},
    })
    for k in range(frames):
        t_ms = round(k * dt_ms, 2)
        u = k / max(1, frames - 1)
        if scenario == 'paper-cup':
            comp = 0.5 + 3.4 * u
            buckled = comp > 2.8
            fn = max(1.0, 1.65 * 2.8 - 1.25 * (comp - 2.8)) if buckled else 1.65 * comp
            rad = 1.8 + 0.35 * comp + (1.4 if buckled else 0.0)
            sep_m = 0.0042 if buckled else 0.0
        elif scenario == 'strawberry':
            comp = 0.5 + 3.8 * u
            fn = 0.42 * comp
            rad = 3.2 + 2.2 * comp
            sep_m = 0.0
        else:  # aluminum-can
            comp = 0.25 + 0.85 * u
            fn = min(7.0, 6.0 * comp)
            rad = 2.4 + 0.3 * comp
            sep_m = 0.0
        contacts = []
        for s in specs:
            sign = 1.0 if s.pad_id == 'L' else -1.0
            if sep_m > 0:
                for off in (-sep_m, sep_m):
                    contacts.append({
                        'pad_id': s.pad_id,
                        'pos_m': [s.origin_m[0], s.origin_m[1] + off, s.origin_m[2]],
                        'force_world_N': [sign * fn / 2.0, 0.0, 0.45],
                        'radius_mm': rad * 0.85,
                    })
            else:
                contacts.append({
                    'pad_id': s.pad_id,
                    'pos_m': list(s.origin_m),
                    'force_world_N': [sign * fn, 0.0, 0.9],
                    'radius_mm': rad,
                })
        _emit(proj.project_frame(contacts, t_ms=t_ms, seq=k, load_N=1.8))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--sim-demo', choices=['paper-cup', 'strawberry', 'aluminum-can', 'dexterous-cube'], required=True)
    parser.add_argument('--frames', type=int, default=20)
    parser.add_argument('--rate', type=float, default=40.0)
    args = parser.parse_args()
    if args.frames < 1 or args.frames > 5000:
        raise ValueError('frames must be in 1..5000')
    run_sim_demo(args.sim_demo, args.frames, args.rate)


if __name__ == '__main__':
    try:
        main()
    except (ValueError, RuntimeError) as exc:
        print('sim_bridge:', exc, file=sys.stderr)
        sys.exit(1)
