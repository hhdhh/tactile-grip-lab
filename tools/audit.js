#!/usr/bin/env node
// One-command repository architecture, zero-dependency, CSP, and safety-invariant audit.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');

function walkJs(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkJs(full));
    else if (entry.name.endsWith('.js')) out.push(full);
  }
  return out;
}

function checkZeroDeps() {
  const pkgPath = path.join(root, 'package.json');
  const nodeModules = path.join(root, 'node_modules');
  const violations = [];
  if (fs.existsSync(pkgPath)) violations.push('unexpected package.json');
  if (fs.existsSync(nodeModules)) violations.push('unexpected node_modules');

  const reqRe = /require\(\s*['"]([^'"]+)['"]\s*\)/g;
  for (const sub of ['src', 'tools', 'web']) {
    for (const file of walkJs(path.join(root, sub))) {
      const code = fs.readFileSync(file, 'utf8');
      let m;
      while ((m = reqRe.exec(code))) {
        const mod = m[1];
        if (!mod.startsWith('node:') && !mod.startsWith('./') && !mod.startsWith('../')) {
          violations.push(`${path.relative(root, file)} requires external module "${mod}"`);
        }
      }
    }
  }
  return { ok: violations.length === 0, violations };
}

function checkReadOnlyServer() {
  const liveCode = fs.readFileSync(path.join(root, 'tools/live.js'), 'utf8');
  const loopbackOnly = liveCode.includes("'127.0.0.1'");
  const getOnly = liveCode.includes("req.method!=='GET'") && liveCode.includes('done(405)');
  const csp = liveCode.includes('Content-Security-Policy');
  const demoHtml = fs.readFileSync(path.join(root, 'demo.html'), 'utf8');
  const demoCsp = demoHtml.includes('Content-Security-Policy') && !demoHtml.includes('http://') && !demoHtml.includes('https://');
  return {
    ok: loopbackOnly && getOnly && csp && demoCsp,
    loopback_only: loopbackOnly,
    get_only_405: getOnly,
    live_csp: csp,
    offline_demo_csp_no_external_urls: demoCsp
  };
}

function checkBuildAndPackage() {
  const b = spawnSync(process.execPath, [path.join(root, 'tools/build.js'), '--check'], { cwd: root, encoding: 'utf8' });
  const p = spawnSync(process.execPath, [path.join(root, 'tools/package.js'), '--check'], { cwd: root, encoding: 'utf8' });
  const m = (p.stdout || '').match(/package allowlist (\d+) files/);
  return {
    ok: b.status === 0 && p.status === 0,
    demo_in_sync: b.status === 0,
    allowlist_ok: p.status === 0,
    allowlist_files: m ? Number(m[1]) : null
  };
}

function checkEngines() {
  const engines = [
    'grip', 'input', 'lab', 'monitor', 'sources', 'wrench',
    'incipient', 'fingerprint', 'hand', 'physics', 'compliance',
    'pipeline', 'manipulation', 'texture', 'bimanual', 'semantic', 'health', 'visuotactile', 'assembly', 'estimator', 'cable', 'shield', 'thermal', 'sim2real', 'exploration', 'worldmodel', 'transfer', 'lifecycle'
  ];
  const loaded = {};
  for (const name of engines) {
    const mod = require(path.join(root, 'src', `${name}.js`));
    loaded[name] = Object.keys(mod).length;
  }
  return { ok: Object.values(loaded).every(n => n > 0), count: engines.length, exports: loaded };
}

function runAudit() {
  const zero_deps = checkZeroDeps();
  const security = checkReadOnlyServer();
  const build_pkg = checkBuildAndPackage();
  const engines = checkEngines();
  const ok = zero_deps.ok && security.ok && build_pkg.ok && engines.ok;
  return {
    ok,
    framework: 'Tactile Grip Lab',
    channel: 'v0.4.0-dev',
    checks: { zero_deps, security, build_pkg, engines }
  };
}

if (require.main === module) {
  const report = runAudit();
  if (process.argv.includes('--json')) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(`Tactile Grip Lab Health Audit: ${report.ok ? 'PASS' : 'FAIL'}`);
    console.log(`- Zero third-party deps : ${report.checks.zero_deps.ok ? 'OK' : 'FAIL'}`);
    console.log(`- Loopback/GET/CSP      : ${report.checks.security.ok ? 'OK' : 'FAIL'}`);
    console.log(`- Build & allowlist     : ${report.checks.build_pkg.ok ? `OK (${report.checks.build_pkg.allowlist_files} files)` : 'FAIL'}`);
    console.log(`- Core engines loaded   : ${report.checks.engines.count} modules`);
  }
  if (!report.ok) process.exitCode = 1;
}

module.exports = { runAudit };
