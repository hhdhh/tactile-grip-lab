'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { buildShowcaseHtml } = require('../tools/showcase');

const root = path.resolve(__dirname, '..');

test('showcase generator builds self-contained CSP-safe SVG portal and protects existing files', () => {
  const html = buildShowcaseHtml();
  assert.ok(html.includes('Content-Security-Policy'));
  assert.ok(!html.includes('<script'), 'showcase HTML must be strictly script-free');
  assert.ok(html.includes('100/100'));
  assert.ok(html.includes('Inspire RH56'));

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tactile-showcase-'));
  try {
    const out = path.join(dir, 'portal.html');
    const r1 = spawnSync(process.execPath, [path.join(root, 'tools/showcase.js'), '--out', out], { cwd: root, encoding: 'utf8' });
    assert.equal(r1.status, 0, r1.stderr);
    assert.ok(fs.statSync(out).size > 4000);
    const r2 = spawnSync(process.execPath, [path.join(root, 'tools/showcase.js'), '--out', out], { cwd: root, encoding: 'utf8' });
    assert.notEqual(r2.status, 0, 'must refuse overwrite without --force');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
