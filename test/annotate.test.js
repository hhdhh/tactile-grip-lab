'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { annotateRecording, renderTimelineHtml } = require('../tools/annotate');

const root = path.resolve(__dirname, '..');
const script = path.join(root, 'tools/annotate.js');

test('annotateRecording segments risk levels and captures exact transition events on dexterous.json', () => {
  const rec = JSON.parse(fs.readFileSync(path.join(root, 'examples/dexterous.json'), 'utf8'));
  const ann = annotateRecording(rec);
  assert.equal(ann.summary.frames, 4);
  assert.equal(ann.summary.first_halt_index, 3);
  assert.ok(ann.events.length >= 2);
  assert.equal(ann.events.at(-1).frame_no, 4);
  assert.equal(ann.events.at(-1).risk_level, 'HALT_ADVICE');
  assert.equal(ann.series.length, 4);

  const html = renderTimelineHtml(ann, 'Test Timeline');
  assert.ok(html.includes('Content-Security-Policy'));
  assert.ok(!html.includes('<script'), 'SVG timeline HTML must be strictly script-free');
  assert.ok(html.includes('HALT_ADVICE'));
});

test('annotate CLI writes JSON and CSP-safe HTML timeline and refuses overwrite without --force', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tactile-ann-'));
  try {
    const jOut = path.join(dir, 'timeline.json');
    const hOut = path.join(dir, 'timeline.html');
    const r1 = spawnSync(process.execPath, [script, 'examples/pinch.json', '--out', jOut, '--html', hOut], { cwd: root, encoding: 'utf8' });
    assert.equal(r1.status, 0, r1.stderr);
    const parsed = JSON.parse(fs.readFileSync(jOut, 'utf8'));
    assert.equal(parsed.summary.frames, 4);
    assert.ok(fs.readFileSync(hOut, 'utf8').includes('<svg'));

    // Refuse overwrite without --force
    const r2 = spawnSync(process.execPath, [script, 'examples/pinch.json', '--out', jOut], { cwd: root, encoding: 'utf8' });
    assert.notEqual(r2.status, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
