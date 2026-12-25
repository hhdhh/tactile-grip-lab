#!/usr/bin/env python3
"""Industrial tactile & dexterous-hand protocol codecs -> Tactile Grip Lab taxels/1.

Pure Python 3 standard library. Zero hardware I/O or third-party dependencies.
Provides fail-closed binary frame parsers & loopback encoders for:
  1. InspireModbusCodec    — RS485 / Modbus-RTU 0x03 tactile register blocks with CRC-16
  2. XelaCanCodec          — CAN 2.0 (8B) & CAN-FD (64B) 3-axis (fx, fy, fz) taxel aggregator
  3. MultiTopicSynchronizer — multi-bus / multi-topic asynchronous pad timestamp aligner

DISCLAIMER: Protocol codecs are reference parsers for integration and offline
simulation. Verify register maps, CAN arbitration IDs, byte order, and scaling
against your vendor's official firmware manual before connecting real hardware.
"""
import argparse
import json
import math
import struct
import sys
import time


def crc16_modbus(data: bytes) -> int:
    """Standard Modbus-RTU CRC-16 (poly 0xA001, init 0xFFFF)."""
    crc = 0xFFFF
    for b in data:
        crc ^= b
        for _ in range(8):
            if crc & 1:
                crc = (crc >> 1) ^ 0xA001
            else:
                crc >>= 1
    return crc & 0xFFFF


class InspireModbusCodec:
    """Modbus-RTU 0x03 holding-register codec for 7-zone RH56-style tactile arrays."""

    DEFAULT_ZONES = (
        ('T', 4, 4, 2.0),
        ('I', 4, 4, 1.8),
        ('I_mid', 3, 3, 2.0),
        ('M', 4, 4, 1.8),
        ('R', 4, 4, 1.8),
        ('P', 3, 3, 1.8),
        ('Palm', 4, 4, 3.0),
    )

    def __init__(self, slave_id=1, zones=None, pa_per_count=35.0, zero_count=0, sat_count=4095):
        self.slave_id = int(slave_id)
        self.zones = tuple(zones or self.DEFAULT_ZONES)
        self.pa_per_count = float(pa_per_count)
        self.zero_count = int(zero_count)
        self.sat_count = int(sat_count)
        self.expected_registers = sum(r * c for _, r, c, _ in self.zones)

    def encode_response(self, registers, slave_id=None):
        """Build a valid Modbus-RTU 0x03 response frame (big-endian uint16 + little-endian CRC16)."""
        sid = self.slave_id if slave_id is None else int(slave_id)
        if len(registers) != self.expected_registers:
            raise ValueError(f'expected {self.expected_registers} registers, got {len(registers)}')
        byte_count = len(registers) * 2
        if byte_count > 250:
            raise ValueError('MODBUS_PDU_OVERFLOW')
        body = bytearray([sid & 0xFF, 0x03, byte_count])
        for reg in registers:
            val = int(reg)
            if val < 0 or val > 0xFFFF:
                raise ValueError('REGISTER_RANGE')
            body.extend(struct.pack('>H', val))
        crc = crc16_modbus(bytes(body))
        body.extend(struct.pack('<H', crc))
        return bytes(body)

    def decode_response(self, frame_bytes: bytes, t_ms: float, seq: int = None, phase: str = 'free'):
        """Verify CRC-16, unpack uint16 registers into 7 anatomical zones -> taxels/1 frame."""
        if not isinstance(frame_bytes, (bytes, bytearray)) or len(frame_bytes) < 5:
            raise ValueError('MODBUS_SHORT_FRAME')
        expected_crc = crc16_modbus(frame_bytes[:-2])
        actual_crc = struct.unpack('<H', frame_bytes[-2:])[0]
        if actual_crc != expected_crc:
            raise ValueError('MODBUS_CRC_MISMATCH')
        sid = frame_bytes[0]
        func = frame_bytes[1]
        if sid != self.slave_id:
            raise ValueError('MODBUS_SLAVE_MISMATCH')
        if func & 0x80:
            exc_code = frame_bytes[2] if len(frame_bytes) > 2 else 0
            raise ValueError(f'MODBUS_EXCEPTION_{exc_code:02X}')
        if func != 0x03:
            raise ValueError('MODBUS_FUNC_UNSUPPORTED')
        byte_count = frame_bytes[2]
        payload = frame_bytes[3:-2]
        if byte_count != len(payload) or byte_count != self.expected_registers * 2:
            raise ValueError('MODBUS_LENGTH_MISMATCH')

        regs = struct.unpack(f'>{self.expected_registers}H', payload)
        offset = 0
        pads = []
        for zid, rows, cols, pitch_mm in self.zones:
            grid = []
            saturated = False
            for _ in range(rows):
                row = []
                for _ in range(cols):
                    raw = regs[offset]
                    offset += 1
                    if raw >= self.sat_count:
                        saturated = True
                    p_pa = max(0.0, (raw - self.zero_count) * self.pa_per_count)
                    row.append(round(p_pa, 2))
                grid.append(row)
            pads.append({
                'id': zid,
                'pitch_mm': pitch_mm,
                'status': 'saturated' if saturated else 'ok',
                'p_Pa': grid,
                'shear_N': None,
            })
        out = {'t_ms': float(t_ms), 'phase': phase, 'slip': False, 'pads': pads}
        if seq is not None:
            out['seq'] = int(seq)
        return out


class XelaCanCodec:
    """CAN 2.0 / CAN-FD 3-axis (fx, fy, fz) taxel aggregator -> taxels/1 + shear_N + twist_Nmm."""

    def __init__(self, pad_map, n_per_count_xy=0.001, n_per_count_z=0.002):
        """pad_map: dict[arb_id_int, {'id': str, 'rows': int, 'cols': int, 'pitch_mm': float}]"""
        if not pad_map:
            raise ValueError('EMPTY_PAD_MAP')
        self.pad_map = dict(pad_map)
        self.n_per_count_xy = float(n_per_count_xy)
        self.n_per_count_z = float(n_per_count_z)
        self._buffers = {}
        self.reset()

    def reset(self):
        self._buffers = {
            spec['id']: [None] * (spec['rows'] * spec['cols'])
            for spec in self.pad_map.values()
        }

    @staticmethod
    def encode_can_taxel(index: int, fx_cnt: int, fy_cnt: int, fz_cnt: int, flags: int = 0) -> bytes:
        """Encode one 3-axis taxel into an 8-byte CAN 2.0 payload."""
        return struct.pack('>BBhhh', index & 0xFF, flags & 0xFF, int(fx_cnt), int(fy_cnt), int(fz_cnt))

    @staticmethod
    def encode_canfd_burst(start_index: int, triplets) -> bytes:
        """Encode up to 10 3-axis taxels into a <=64-byte CAN-FD burst payload."""
        count = len(triplets)
        if count < 1 or count > 10:
            raise ValueError('CANFD_BURST_COUNT')
        buf = bytearray(struct.pack('>BB', start_index & 0xFF, count & 0xFF))
        for fx, fy, fz in triplets:
            buf.extend(struct.pack('>hhh', int(fx), int(fy), int(fz)))
        return bytes(buf)

    def feed(self, arb_id: int, data: bytes, is_fd: bool = False):
        """Ingest one CAN or CAN-FD frame into the pad buffer."""
        if arb_id not in self.pad_map:
            raise ValueError('CAN_UNKNOWN_ARB_ID')
        spec = self.pad_map[arb_id]
        pid = spec['id']
        total = spec['rows'] * spec['cols']
        if not isinstance(data, (bytes, bytearray)):
            raise ValueError('CAN_INVALID_DATA')
        if not is_fd:
            if len(data) != 8:
                raise ValueError('CAN_DLC_INVALID')
            idx, flags, fx, fy, fz = struct.unpack('>BBhhh', data)
            if idx >= total:
                raise ValueError('CAN_TAXEL_INDEX')
            if flags & 0x01:
                raise ValueError('CAN_TAXEL_FAULT_FLAG')
            self._buffers[pid][idx] = (fx, fy, fz)
        else:
            if len(data) < 8 or len(data) > 64:
                raise ValueError('CANFD_DLC_INVALID')
            start_idx, count = struct.unpack('>BB', data[:2])
            if count < 1 or len(data) < 2 + 6 * count or start_idx + count > total:
                raise ValueError('CANFD_PAYLOAD_INVALID')
            for k in range(count):
                fx, fy, fz = struct.unpack('>hhh', data[2 + 6 * k: 2 + 6 * (k + 1)])
                self._buffers[pid][start_idx + k] = (fx, fy, fz)

    def is_complete(self) -> bool:
        return all(all(cell is not None for cell in buf) for buf in self._buffers.values())

    def flush(self, t_ms: float, seq: int = None, phase: str = 'free'):
        """Convert buffered 3-axis taxels into calibrated taxels/1 frame + shear_N + twist_Nmm."""
        if not self.is_complete():
            raise ValueError('CAN_INCOMPLETE_FRAME')
        pads = []
        for spec in self.pad_map.values():
            pid = spec['id']
            rows, cols, pitch = spec['rows'], spec['cols'], float(spec['pitch_mm'])
            area_m2 = (pitch * 1e-3) ** 2
            buf = self._buffers[pid]
            grid = []
            sum_fx = 0.0
            sum_fy = 0.0
            sum_fz = 0.0
            cx_num = 0.0
            cy_num = 0.0
            forces = []
            for r in range(rows):
                row = []
                for c in range(cols):
                    fx_c, fy_c, fz_c = buf[r * cols + c]
                    fx = fx_c * self.n_per_count_xy
                    fy = fy_c * self.n_per_count_xy
                    fz = max(0.0, fz_c * self.n_per_count_z)
                    sum_fx += fx
                    sum_fy += fy
                    sum_fz += fz
                    x_mm = (c + 0.5) * pitch
                    y_mm = (r + 0.5) * pitch
                    cx_num += x_mm * fz
                    cy_num += y_mm * fz
                    forces.append((x_mm, y_mm, fx, fy))
                    row.append(round(fz / area_m2, 2))
                grid.append(row)
            cx = (cx_num / sum_fz) if sum_fz > 1e-9 else (cols * pitch / 2.0)
            cy = (cy_num / sum_fz) if sum_fz > 1e-9 else (rows * pitch / 2.0)
            twist_nmm = sum((x - cx) * fy - (y - cy) * fx for x, y, fx, fy in forces)
            pads.append({
                'id': pid,
                'pitch_mm': pitch,
                'status': 'ok',
                'p_Pa': grid,
                'shear_N': [round(sum_fx, 4), round(sum_fy, 4)],
                'twist_Nmm': round(twist_nmm, 3),
            })
        self.reset()
        out = {'t_ms': float(t_ms), 'phase': phase, 'slip': False, 'pads': pads}
        if seq is not None:
            out['seq'] = int(seq)
        return out


class MultiTopicSynchronizer:
    """Align asynchronous per-pad messages across buses/topics with strict skew rejection."""

    def __init__(self, expected_ids, max_skew_ms=10.0):
        ids = list(expected_ids)
        if not ids or len(set(ids)) != len(ids):
            raise ValueError('INVALID_EXPECTED_IDS')
        if not math.isfinite(max_skew_ms) or max_skew_ms < 0:
            raise ValueError('INVALID_MAX_SKEW')
        self.expected_ids = ids
        self.max_skew_ms = float(max_skew_ms)
        self._latest = {}
        self.last_emitted_t_ms = None
        self.dropped_skew_count = 0
        self.seq = 0

    def push_pad(self, pad_dict, t_ms: float, phase: str = 'free'):
        """Push one pad update; returns a synchronized taxels/1 frame when aligned, else None."""
        if not isinstance(pad_dict, dict) or pad_dict.get('id') not in self.expected_ids:
            raise ValueError('UNKNOWN_PAD_ID')
        if not isinstance(t_ms, (int, float)) or not math.isfinite(t_ms) or t_ms < 0:
            raise ValueError('INVALID_TIMESTAMP')
        pid = pad_dict['id']
        prev = self._latest.get(pid)
        if prev is not None and t_ms < prev[0]:
            raise ValueError('NON_MONOTONIC_PAD_TIME')
        entry = dict(pad_dict)
        entry['t_ms'] = float(t_ms)
        self._latest[pid] = (float(t_ms), entry)

        if len(self._latest) < len(self.expected_ids):
            return None
        times = [self._latest[k][0] for k in self.expected_ids]
        t_min, t_max = min(times), max(times)
        if t_max - t_min > self.max_skew_ms:
            self.dropped_skew_count += 1
            return None
        if self.last_emitted_t_ms is not None and t_max <= self.last_emitted_t_ms:
            return None

        pads = [self._latest[k][1] for k in self.expected_ids]
        self._latest.clear()
        self.last_emitted_t_ms = t_max
        frame = {
            't_ms': round(t_max, 3),
            'seq': self.seq,
            'phase': phase,
            'slip': False,
            'pads': pads,
        }
        self.seq += 1
        return frame


def _emit_jsonl(obj):
    print(json.dumps(obj, allow_nan=False, separators=(',', ':')), flush=True)


def run_demo(kind: str, frames: int, rate_hz: float):
    dt_ms = 1000.0 / rate_hz
    if kind == 'inspire-modbus':
        codec = InspireModbusCodec()
        _emit_jsonl({
            'version': 1,
            'clock': 'unknown',
            'hand_profile': 'inspire_rh56',
            'config': {'model': 'observe', 'limit_N': 8, 'limit_Pa': 120000},
        })
        for k in range(frames):
            t_ms = round(k * dt_ms, 2)
            regs = []
            for zi, (zid, rows, cols, _) in enumerate(codec.zones):
                base = 520 if zid in ('T', 'I') else 320
                if zid == 'I_mid' and k >= frames // 3:
                    base = 900
                for r in range(rows):
                    for c in range(cols):
                        dist2 = ((r - (rows - 1) / 2.0) ** 2 + (c - (cols - 1) / 2.0) ** 2)
                        val = int(max(0, min(4000, base * math.exp(-0.35 * dist2) * (1.0 + 0.08 * math.sin(k / 6.0 + zi)))))
                        regs.append(val)
            raw = codec.encode_response(regs)
            _emit_jsonl(codec.decode_response(raw, t_ms=t_ms, seq=k))
            if rate_hz > 0 and frames > 10 and rate_hz <= 60:
                time.sleep(0)
    elif kind == 'xela-can':
        pad_map = {
            0x201: {'id': 'T', 'rows': 4, 'cols': 4, 'pitch_mm': 3.5},
            0x202: {'id': 'I', 'rows': 4, 'cols': 4, 'pitch_mm': 3.5},
            0x203: {'id': 'M', 'rows': 4, 'cols': 4, 'pitch_mm': 3.5},
            0x204: {'id': 'R', 'rows': 4, 'cols': 4, 'pitch_mm': 3.5},
        }
        codec = XelaCanCodec(pad_map)
        _emit_jsonl({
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
        for k in range(frames):
            t_ms = round(k * dt_ms, 2)
            for arb_id, spec in pad_map.items():
                share = 1.0 if spec['id'] == 'T' else {'I': 0.4, 'M': 0.35, 'R': 0.25}[spec['id']]
                triplets = []
                for idx in range(16):
                    r, c = divmod(idx, 4)
                    w = math.exp(-0.4 * ((r - 1.5) ** 2 + (c - 1.5) ** 2))
                    fz = int(round(125 * share * w / 0.55))
                    fy = int(round(82 * share * w / 0.55))
                    fx = int(round((r - 1.5) * 6 * share * math.sin(k / 5.0)))
                    triplets.append((fx, fy, fz))
                codec.feed(arb_id, codec.encode_canfd_burst(0, triplets[:8]), is_fd=True)
                codec.feed(arb_id, codec.encode_canfd_burst(8, triplets[8:]), is_fd=True)
            _emit_jsonl(codec.flush(t_ms=t_ms, seq=k))
    elif kind == 'multi-sync':
        sync = MultiTopicSynchronizer(['L', 'R'], max_skew_ms=10.0)
        _emit_jsonl({
            'version': 1,
            'clock': 'unknown',
            'config': {'model': 'observe', 'limit_N': 8, 'limit_Pa': 120000, 'max_skew_ms': 10},
        })
        for k in range(frames):
            t_base = k * dt_ms
            grid = [[12000.0 for _ in range(4)] for _ in range(4)]
            sync.push_pad({'id': 'L', 'pitch_mm': 2.0, 'status': 'ok', 'p_Pa': grid, 'shear_N': None}, t_base)
            frame = sync.push_pad({'id': 'R', 'pitch_mm': 2.0, 'status': 'ok', 'p_Pa': grid, 'shear_N': None}, t_base + 3.0)
            if frame:
                _emit_jsonl(frame)
    else:
        raise ValueError(f'unknown demo: {kind}')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--demo', choices=['inspire-modbus', 'xela-can', 'multi-sync'], required=True)
    parser.add_argument('--frames', type=int, default=20)
    parser.add_argument('--rate', type=float, default=40.0)
    args = parser.parse_args()
    if args.frames < 1 or args.frames > 5000:
        raise ValueError('frames must be in 1..5000')
    run_demo(args.demo, args.frames, args.rate)


if __name__ == '__main__':
    try:
        main()
    except (ValueError, RuntimeError) as exc:
        print('protocol_codecs:', exc, file=sys.stderr)
        sys.exit(1)
