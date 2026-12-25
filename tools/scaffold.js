#!/usr/bin/env node
// Developer scaffolder for custom tactile sensor adapters, dexterous hand profiles,
// and TactilePipeline plugins. Zero dependencies; refuses to overwrite without --force.
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const NAME_RE = /^[a-z][a-z0-9_]{1,31}$/;
const UNITS = ['counts', 'Pa', 'kPa', 'N'];

function writeSafe(file, content, force, exec = false) {
  if (!force && fs.existsSync(file)) throw new Error(`REFUSE_OVERWRITE:${file}`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content, 'utf8');
  if (exec) fs.chmodSync(file, 0o755);
}

function scaffoldSensor({ name, rows = 8, cols = 8, pitch = 2.0, unit = 'counts', outDir, force = false }) {
  if (!NAME_RE.test(name)) throw new Error('INVALID_NAME');
  if (!Number.isInteger(rows) || rows < 2 || rows > 64) throw new Error('INVALID_ROWS');
  if (!Number.isInteger(cols) || cols < 2 || cols > 64) throw new Error('INVALID_COLS');
  if (!Number.isFinite(pitch) || pitch <= 0 || pitch > 50) throw new Error('INVALID_PITCH');
  if (!UNITS.includes(unit)) throw new Error('INVALID_UNIT');
  if (!outDir) throw new Error('MISSING_OUT');

  const padSpecExtra = unit === 'counts'
    ? { unit: 'counts', full_scale: 4095, lut: [[0, 0], [500, 12000], [1500, 48000], [3000, 105000], [4090, 160000]] }
    : { unit };
  const calJson = {
    sensor: name,
    rows,
    cols,
    pitch_mm: pitch,
    ...padSpecExtra,
    note: 'Replace with benchtop calibration via `node tools/calibrate.js` before hardware use.'
  };

  const sampleValExpr = unit === 'counts'
    ? 'int(round(650 * w * (1.0 + 0.08 * math.sin(k / 5.0))))'
    : unit === 'kPa'
      ? 'round(24.0 * w * (1.0 + 0.08 * math.sin(k / 5.0)), 3)'
      : unit === 'N'
        ? `round(0.08 * w * (1.0 + 0.08 * math.sin(k / 5.0)), 5)`
        : 'round(24000.0 * w * (1.0 + 0.08 * math.sin(k / 5.0)), 2)';

  const padL = { id: 'L', rows, cols, pitch_mm: pitch, ...padSpecExtra };
  const padR = { id: 'R', rows, cols, pitch_mm: pitch, ...padSpecExtra };
  const py = `#!/usr/bin/env python3
"""Scaffolded Tactile Grip Lab sensor adapter: ${name} (${rows}x${cols} @ ${pitch} mm, unit=${unit}).

Replace read_hardware_cells() with your vendor SDK/serial/CAN read.
Never fabricate missing shear_N; keep clock="unknown" unless using same-host monotonic ns.
"""
import argparse
import json
import math
import sys

LAYOUT = [
    ${JSON.stringify(padL)},
    ${JSON.stringify(padR)},
]


def read_hardware_cells(pad_id, k):
    # TODO: replace synthetic test wave with real sensor readout
    cells = []
    for r in range(${rows}):
        for c in range(${cols}):
            w = math.exp(-0.35 * ((r - (${rows} - 1) / 2.0) ** 2 + (c - (${cols} - 1) / 2.0) ** 2))
            cells.append(${sampleValExpr})
    return cells


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('--frames', type=int, default=20)
    p.add_argument('--rate', type=float, default=40.0)
    args = p.parse_args()
    dt_ms = 1000.0 / args.rate
    header = {
        'format': 'taxels/1',
        'clock': 'unknown',
        'config': {'model': 'observe', 'limit_N': 8, 'limit_Pa': 120000},
        'layout': LAYOUT,
    }
    print(json.dumps(header, allow_nan=False, separators=(',', ':')), flush=True)
    for k in range(args.frames):
        frame = {
            't_ms': round(k * dt_ms, 2),
            'seq': k,
            'phase': 'free',
            'slip': False,
            'pads': [
                {'id': 'L', 'status': 'ok', 'values': read_hardware_cells('L', k), 'shear_N': None},
                {'id': 'R', 'status': 'ok', 'values': read_hardware_cells('R', k), 'shear_N': None},
            ],
        }
        print(json.dumps(frame, allow_nan=False, separators=(',', ':')), flush=True)


if __name__ == '__main__':
    main()
`;

  const readme = `# ${name} · Tactile Grip Lab Sensor Adapter\n\n`
    + `- Grid: \`${rows} × ${cols}\` @ \`${pitch} mm\` (\`unit: "${unit}"\`)\n`
    + `- Quick test:\n\n\`\`\`sh\npython3 ${name}_adapter.py --frames 20 | node /path/to/tools/stream.js\n\`\`\`\n`;

  const files = [
    path.join(outDir, `${name}_adapter.py`),
    path.join(outDir, `${name}_calibration.json`),
    path.join(outDir, 'README.md')
  ];
  writeSafe(files[0], py, force, true);
  writeSafe(files[1], JSON.stringify(calJson, null, 2) + '\n', force);
  writeSafe(files[2], readme, force);
  return { kind: 'sensor', name, files };
}

function scaffoldHand({ name, fingers = ['T', 'I', 'M', 'R'], dof = 12, outDir, force = false }) {
  if (!NAME_RE.test(name)) throw new Error('INVALID_NAME');
  if (!Array.isArray(fingers) || fingers.length < 2 || fingers.length > 16 || new Set(fingers).size !== fingers.length) {
    throw new Error('INVALID_FINGERS');
  }
  if (!Number.isInteger(dof) || dof < 1 || dof > 32) throw new Error('INVALID_DOF');
  if (!outDir) throw new Error('MISSING_OUT');

  const nB = fingers.length - 1;
  const specs = fingers.map((id, i) => {
    if (i === 0) return { id, side: 'a', share: 1 };
    const base = Math.floor((10000 / nB)) / 10000;
    const share = i === fingers.length - 1 ? Number((1 - base * (nB - 1)).toFixed(4)) : base;
    return { id, side: 'b', share };
  });

  const profile = {
    id: name,
    dof,
    config: {
      model: 'multifinger',
      fingers: specs,
      load_N: 2.5,
      mu: 0.55,
      factor: 1.4,
      limit_N: 8,
      limit_Pa: 120000,
      rate_N_s: 2
    },
    disclaimer: 'nominal_custom_hand_template_verify_before_hardware_use'
  };

  const py = `#!/usr/bin/env python3
"""Scaffolded Tactile Grip Lab dexterous hand streamer: ${name} (${dof}-DOF, ${fingers.length} pads)."""
import argparse
import json
import math

PROFILE = ${JSON.stringify(profile)}


def make_grid(normal_N, rows=8, cols=8, pitch_mm=2.0):
    raw = []
    total = 0.0
    for r in range(rows):
        row = []
        for c in range(cols):
            v = math.exp(-0.35 * ((r - (rows - 1) / 2.0) ** 2 + (c - (cols - 1) / 2.0) ** 2))
            row.append(v)
            total += v
        raw.append(row)
    scale = normal_N * 1e6 / (total * pitch_mm * pitch_mm)
    return [[round(v * scale, 2) for v in row] for row in raw]


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('--frames', type=int, default=15)
    args = p.parse_args()
    cfg = PROFILE['config']
    print(json.dumps({'version': 1, 'clock': 'unknown', 'config': cfg}, separators=(',', ':')), flush=True)
    for k in range(args.frames):
        q = 3.8 + 0.1 * math.sin(k / 4.0)
        pads = []
        for f in cfg['fingers']:
            sh = f['share']
            pads.append({
                'id': f['id'],
                'pitch_mm': 2.0,
                'status': 'ok',
                'p_Pa': make_grid(q * sh),
                'shear_N': [0.0, round(cfg['load_N'] * sh / 2.0, 4)],
            })
        print(json.dumps({'t_ms': k * 25.0, 'seq': k, 'phase': 'free', 'slip': False, 'pads': pads}, separators=(',', ':')), flush=True)


if __name__ == '__main__':
    main()
`;

  const files = [
    path.join(outDir, `${name}_profile.json`),
    path.join(outDir, `${name}_stream.py`)
  ];
  writeSafe(files[0], JSON.stringify(profile, null, 2) + '\n', force);
  writeSafe(files[1], py, force, true);
  return { kind: 'hand', name, files };
}

function scaffoldPlugin({ name, outDir, force = false, pipelinePath = null }) {
  if (!NAME_RE.test(name)) throw new Error('INVALID_NAME');
  if (!outDir) throw new Error('MISSING_OUT');
  const pipeImport = pipelinePath || path.resolve(__dirname, '../src/pipeline.js');
  const labImport = path.resolve(__dirname, '../src/lab.js');

  const pluginCode = `'use strict';
// Scaffolded read-only TactilePipeline plugin: ${name}
// Plugins receive deeply frozen frames/decisions and can emit warnings or fail-closed vetoes.
function createPlugin(opts = {}) {
  const maxPeakKpa = opts.maxPeakKpa ?? 95;
  let seen = 0;
  return {
    name: ${JSON.stringify(name)},
    critical: Boolean(opts.critical),
    onInit() { seen = 0; },
    onReset() { seen = 0; },
    onFrame(ctx) {
      seen++;
      const peakKpa = Math.max(...ctx.result.pads.map(p => p.peak_Pa)) / 1000;
      if (peakKpa >= maxPeakKpa) {
        return { veto: true, reason: '${name.toUpperCase()}_LIMIT', detail: \`peak \${peakKpa.toFixed(1)} kPa >= \${maxPeakKpa} kPa\`, seen };
      }
      return { ok: true, peak_kPa: Number(peakKpa.toFixed(2)), seen };
    }
  };
}
module.exports = { createPlugin };
`;

  const testCode = `'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Lab = require(${JSON.stringify(labImport)});
const Pipeline = require(${JSON.stringify(pipeImport)});
const { createPlugin } = require('./${name}_plugin');

test('${name} plugin runs cleanly inside TactilePipeline and vetoes above threshold', () => {
  const cfg = { model: 'pinch', mu: 0.6, load_N: 2.943, factor: 1.4, limit_N: 8, limit_Pa: 120000, rate_N_s: 2 };
  const pipe = new Pipeline.TactilePipeline({ version: 1, config: cfg });
  pipe.use(createPlugin({ maxPeakKpa: 30, critical: true }));
  const step = pipe.step(Lab.frame(cfg, 0, 4), 0);
  assert.equal(step.risk.level, 'HALT_ADVICE');
  assert.equal(step.risk.effective_next_N, null);
});
`;

  const files = [
    path.join(outDir, `${name}_plugin.js`),
    path.join(outDir, `${name}_plugin.test.js`)
  ];
  writeSafe(files[0], pluginCode, force);
  writeSafe(files[1], testCode, force);
  return { kind: 'plugin', name, files };
}

function parseCli(argv) {
  const kind = argv[0];
  if (!['sensor', 'hand', 'plugin'].includes(kind)) {
    throw new Error('Usage: node tools/scaffold.js <sensor|hand|plugin> --name NAME --out DIR [--rows N --cols N --pitch MM --unit counts|Pa|kPa|N] [--fingers T,I,M,R --dof N] [--force]');
  }
  const opts = { force: false };
  for (let i = 1; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--force') opts.force = true;
    else if (a === '--name') opts.name = argv[++i];
    else if (a === '--out') opts.outDir = path.resolve(argv[++i] || '');
    else if (a === '--rows') opts.rows = Number(argv[++i]);
    else if (a === '--cols') opts.cols = Number(argv[++i]);
    else if (a === '--pitch') opts.pitch = Number(argv[++i]);
    else if (a === '--unit') opts.unit = argv[++i];
    else if (a === '--fingers') opts.fingers = (argv[++i] || '').split(',').map(s => s.trim()).filter(Boolean);
    else if (a === '--dof') opts.dof = Number(argv[++i]);
    else throw new Error(`Unknown argument: ${a}`);
  }
  return { kind, opts };
}

if (require.main === module) {
  try {
    const { kind, opts } = parseCli(process.argv.slice(2));
    const res = kind === 'sensor' ? scaffoldSensor(opts)
      : kind === 'hand' ? scaffoldHand(opts)
      : scaffoldPlugin(opts);
    console.log(JSON.stringify(res, null, 2));
  } catch (err) {
    console.error(err.message);
    process.exitCode = 1;
  }
}

module.exports = { scaffoldSensor, scaffoldHand, scaffoldPlugin };
