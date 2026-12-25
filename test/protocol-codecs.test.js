'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const Lab = require('../src/lab');
const { Monitor } = require('../src/monitor');

const root = path.resolve(__dirname, '..');
const script = path.join(root, 'bridges/protocol_codecs.py');

function runPy(code) {
  const res = spawnSync('python3', ['-c', code], { cwd: root, encoding: 'utf8' });
  assert.equal(res.status, 0, res.stderr || res.stdout);
  return res.stdout.trim();
}

test('InspireModbusCodec verifies CRC-16, rejects corrupted frames, and decodes 7 zones', () => {
  const out = runPy(`
import json, sys
sys.path.insert(0, 'bridges')
from protocol_codecs import crc16_modbus, InspireModbusCodec

# Standard Modbus CRC-16 vector: 01 03 00 00 00 02 -> 0x0BC4 (wire: C4 0B)
assert crc16_modbus(bytes([0x01, 0x03, 0x00, 0x00, 0x00, 0x02])) == 0x0BC4

codec = InspireModbusCodec(slave_id=1)
regs = [400] * codec.expected_registers
regs[0] = 4095  # saturate first zone (T)
raw = codec.encode_response(regs)
frame = codec.decode_response(raw, t_ms=25.0, seq=1)

# Corrupt one payload byte -> must fail CRC
bad = bytearray(raw); bad[5] ^= 0xFF
try:
    codec.decode_response(bytes(bad), t_ms=50.0)
    raise AssertionError('should have rejected bad CRC')
except ValueError as e:
    assert 'MODBUS_CRC_MISMATCH' in str(e)

# Exception frame 0x83 -> must fail closed
exc_body = bytes([0x01, 0x83, 0x02])
crc = crc16_modbus(exc_body)
exc_frame = exc_body + crc.to_bytes(2, 'little')
try:
    codec.decode_response(exc_frame, t_ms=75.0)
    raise AssertionError('should have rejected exception frame')
except ValueError as e:
    assert 'MODBUS_EXCEPTION_02' in str(e)

print(json.dumps({'zones': len(frame['pads']), 't_status': frame['pads'][0]['status'], 'i_status': frame['pads'][1]['status']}))
`);
  const parsed = JSON.parse(out);
  assert.equal(parsed.zones, 7);
  assert.equal(parsed.t_status, 'saturated');
  assert.equal(parsed.i_status, 'ok');
});

test('XelaCanCodec decodes CAN 2.0 and CAN-FD bursts and computes shear_N + twist_Nmm', () => {
  const out = runPy(`
import json, sys
sys.path.insert(0, 'bridges')
from protocol_codecs import XelaCanCodec

codec = XelaCanCodec({0x201: {'id': 'T', 'rows': 2, 'cols': 2, 'pitch_mm': 4.0}})
# Pure clockwise swirl around center: top-left (+fx), top-right (+fy), bottom-right (-fx), bottom-left (-fy)
# Note: in our coords x right, y down:
# (0,0): dx=-2, dy=-2, fx=+100 -> -dy*fx = +200
# (0,1): dx=+2, dy=-2, fy=+100 -> +dx*fy = +200
# (1,1): dx=+2, dy=+2, fx=-100 -> -dy*fx = +200
# (1,0): dx=-2, dy=+2, fy=-100 -> +dx*fy = +200
codec.feed(0x201, codec.encode_can_taxel(0, 100, 0, 500), is_fd=False)
codec.feed(0x201, codec.encode_can_taxel(1, 0, 100, 500), is_fd=False)
codec.feed(0x201, codec.encode_canfd_burst(2, [(0, -100, 500), (-100, 0, 500)]), is_fd=True)
frame = codec.flush(t_ms=10.0, seq=0)
print(json.dumps(frame))
`);
  const frame = JSON.parse(out);
  assert.equal(frame.pads.length, 1);
  assert.equal(frame.pads[0].id, 'T');
  assert.deepEqual(frame.pads[0].shear_N, [0, 0]);
  assert.ok(Math.abs(frame.pads[0].twist_Nmm - 0.8) < 1e-6, `expected 0.8 N·mm twist, got ${frame.pads[0].twist_Nmm}`);
});

test('MultiTopicSynchronizer aligns within max_skew_ms and drops skewed bundles fail-closed', () => {
  const out = runPy(`
import json, sys
sys.path.insert(0, 'bridges')
from protocol_codecs import MultiTopicSynchronizer

sync = MultiTopicSynchronizer(['L', 'R'], max_skew_ms=10.0)
g = [[5000.0, 5000.0], [5000.0, 5000.0]]
assert sync.push_pad({'id': 'L', 'pitch_mm': 2.0, 'status': 'ok', 'p_Pa': g, 'shear_N': None}, 100.0) is None
# Skew 25 ms > 10 ms -> rejected (returns None, increments dropped_skew_count)
assert sync.push_pad({'id': 'R', 'pitch_mm': 2.0, 'status': 'ok', 'p_Pa': g, 'shear_N': None}, 125.0) is None
assert sync.dropped_skew_count == 1
# Now L catches up to 122 ms -> skew 3 ms <= 10 ms -> emits aligned frame!
f = sync.push_pad({'id': 'L', 'pitch_mm': 2.0, 'status': 'ok', 'p_Pa': g, 'shear_N': None}, 122.0)
assert f is not None and f['t_ms'] == 125.0 and f['seq'] == 0
print(json.dumps({'emitted_t': f['t_ms'], 'pad_t': [p['t_ms'] for p in f['pads']], 'dropped': sync.dropped_skew_count}))
`);
  const parsed = JSON.parse(out);
  assert.equal(parsed.emitted_t, 125);
  assert.deepEqual(parsed.pad_t, [122, 125]);
  assert.equal(parsed.dropped, 1);
});

test('protocol_codecs CLI demos stream valid taxels/1 JSONL accepted by Lab.open and Monitor', () => {
  for (const demo of ['inspire-modbus', 'xela-can', 'multi-sync']) {
    const run = spawnSync('python3', [script, '--demo', demo, '--frames', '8'], { cwd: root, encoding: 'utf8' });
    assert.equal(run.status, 0, `${demo} stderr: ${run.stderr}`);
    const parsed = Lab.parse(run.stdout);
    const { results } = Lab.open(parsed);
    assert.equal(results.length, 8);

    const lines = run.stdout.trim().split('\n').map(l => JSON.parse(l));
    const mon = new Monitor('stdin', 0);
    let snap = null;
    for (let i = 0; i < lines.length; i++) {
      snap = mon.ingest(lines[i], i * 25);
    }
    assert.equal(snap.health, 'LIVE', `${demo} should stay LIVE in Monitor`);
    assert.equal(snap.count, 8);
    if (demo === 'inspire-modbus') {
      assert.ok(snap.hand && snap.hand.profile.id === 'inspire_rh56');
    }
    if (demo === 'xela-can') {
      assert.ok(snap.hand && snap.hand.profile.id === 'allegro_uskin');
    }
  }
});
