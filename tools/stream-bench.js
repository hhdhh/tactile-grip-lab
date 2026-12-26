#!/usr/bin/env node
// Live Loopback HTTP/SSE End-to-End Telemetry & Security Profiler for Tactile Grip Lab.
// Spawns an ephemeral loopback-only tools/live.js instance (127.0.0.1:0), measures real
// SSE frame cadence/jitter (p50/p95/p99), /status.json & /semantic.json HTTP latency,
// /showcase zero-script CSP delivery, and strict POST 405 read-only enforcement.
'use strict';
const http = require('node:http');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { once } = require('node:events');

const root = path.resolve(__dirname, '..');
const DISCLAIMER = 'loopback_live_http_sse_telemetry_not_hard_realtime_guarantee';

function percentile(arr, p) {
  if (!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor((s.length - 1) * p))];
}

function httpRequest(urlStr, method = 'GET') {
  return new Promise((resolve, reject) => {
    const t0 = process.hrtime.bigint();
    const req = http.request(urlStr, { method }, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => {
        const ms = Number(process.hrtime.bigint() - t0) / 1e6;
        resolve({
          status: res.statusCode,
          headers: res.headers,
          body: Buffer.concat(chunks).toString('utf8'),
          ms: Number(ms.toFixed(3))
        });
      });
    });
    req.on('error', reject);
    req.end();
  });
}

function collectSseFrames(urlStr, targetFrames, timeoutMs = 10000) {
  return new Promise((resolve, reject) => {
    const times = [];
    let buf = '', padCount = 0, settled = false;
    const finish = (err, val) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (err) reject(err);
      else resolve(val);
    };
    const req = http.get(urlStr, res => {
      if (res.statusCode !== 200) {
        req.destroy();
        finish(new Error(`SSE status ${res.statusCode}`));
        return;
      }
      res.setEncoding('utf8');
      res.on('data', chunk => {
        buf += chunk;
        let idx;
        while ((idx = buf.indexOf('\n\n')) >= 0) {
          const block = buf.slice(0, idx);
          buf = buf.slice(idx + 2);
          const dataLine = block.split('\n').find(l => l.startsWith('data:'));
          if (!dataLine) continue;
          try {
            const payload = JSON.parse(dataLine.slice(5).trim());
            if (payload.health === 'LIVE' && payload.frame?.pads?.length) {
              times.push(Number(process.hrtime.bigint()) / 1e6);
              padCount = payload.frame.pads.length;
              if (times.length >= targetFrames) {
                req.destroy();
                const intervals = [];
                for (let i = 1; i < times.length; i++) intervals.push(times[i] - times[i - 1]);
                finish(null, { frames: times.length, pad_count: padCount, intervals_ms: intervals });
                return;
              }
            }
          } catch {
            // ignore keepalive comments or non-JSON blocks
          }
        }
      });
      res.on('error', () => {});
    });
    const timer = setTimeout(() => {
      req.destroy();
      finish(new Error(`Timed out after ${timeoutMs} ms waiting for ${targetFrames} LIVE SSE frames (got ${times.length})`));
    }, timeoutMs);
    req.on('error', err => {
      if (times.length >= targetFrames) return;
      finish(err);
    });
  });
}

async function runStreamBench(opts = {}) {
  const scenario = opts.scenario || 'inspire';
  const frames = Math.max(8, Math.min(120, Number(opts.frames ?? 20)));
  const child = spawn(process.execPath, [path.join(root, 'tools/live.js'), '--port', '0', '--scenario', scenario], { cwd: root });
  let stderr = '';
  child.stderr.on('data', d => { stderr += d; });

  try {
    const [chunk] = await once(child.stdout, 'data', { signal: AbortSignal.timeout(5000) });
    const baseUrl = String(chunk).trim();
    if (!baseUrl.startsWith('http://127.0.0.1:')) throw new Error(`Unexpected live URL: ${baseUrl}`);

    const sse = await collectSseFrames(`${baseUrl}/events`, frames);

    const statusLat = [];
    const semLat = [];
    let lastSem = null;
    for (let i = 0; i < 10; i++) {
      const r1 = await httpRequest(`${baseUrl}/status.json`, 'GET');
      if (r1.status !== 200) throw new Error(`/status.json returned ${r1.status}`);
      statusLat.push(r1.ms);

      const r2 = await httpRequest(`${baseUrl}/semantic.json`, 'GET');
      if (r2.status !== 200) throw new Error(`/semantic.json returned ${r2.status} while LIVE`);
      semLat.push(r2.ms);
      lastSem = JSON.parse(r2.body);
    }

    const showcase = await httpRequest(`${baseUrl}/showcase`, 'GET');
    const postCheck = await httpRequest(`${baseUrl}/status.json`, 'POST');

    const meanDt = sse.intervals_ms.reduce((a, b) => a + b, 0) / Math.max(1, sse.intervals_ms.length);
    const ok = postCheck.status === 405
      && showcase.status === 200
      && !showcase.body.includes('<script')
      && typeof lastSem?.semantic?.token_string === 'string'
      && lastSem.semantic.token_string.includes('<STATE:')
      && lastSem.semantic.token_string.includes('<PRED:');

    return {
      ok,
      scenario,
      loopback_host: '127.0.0.1',
      sse: {
        frames_sampled: sse.frames,
        pad_count: sse.pad_count,
        sustained_hz: Number((1000 / Math.max(1, meanDt)).toFixed(1)),
        dt_p50_ms: Number(percentile(sse.intervals_ms, 0.50).toFixed(2)),
        dt_p95_ms: Number(percentile(sse.intervals_ms, 0.95).toFixed(2)),
        dt_p99_ms: Number(percentile(sse.intervals_ms, 0.99).toFixed(2))
      },
      http_latency_ms: {
        status_p50: Number(percentile(statusLat, 0.50).toFixed(3)),
        status_p99: Number(percentile(statusLat, 0.99).toFixed(3)),
        semantic_p50: Number(percentile(semLat, 0.50).toFixed(3)),
        semantic_p99: Number(percentile(semLat, 0.99).toFixed(3)),
        showcase_ms: showcase.ms
      },
      security: {
        post_rejected_405: postCheck.status === 405,
        showcase_zero_script: !showcase.body.includes('<script'),
        semantic_live_token_ok: Boolean(lastSem?.semantic?.token_string?.includes('<STATE:'))
      },
      stderr: stderr.trim(),
      disclaimer: DISCLAIMER
    };
  } finally {
    if (child.exitCode === null && child.signalCode === null) {
      const done = once(child, 'close');
      child.kill();
      await done;
    }
  }
}

function formatMarkdown(rep) {
  return [
    `# Tactile Live Loopback HTTP/SSE Profiler (scenario=\`${rep.scenario}\`, ${rep.sse.pad_count} pads)`,
    '',
    '| Metric | Measured Value | Status |',
    '|---|---|:---:|',
    `| SSE Cadence (${rep.sse.frames_sampled} LIVE frames) | ${rep.sse.sustained_hz} Hz (dt p50=${rep.sse.dt_p50_ms} ms, p99=${rep.sse.dt_p99_ms} ms) | **PASS** |`,
    `| \`GET /status.json\` Latency | p50=${rep.http_latency_ms.status_p50} ms, p99=${rep.http_latency_ms.status_p99} ms | **PASS** |`,
    `| \`GET /semantic.json\` Latency (LIVE VLA tokens) | p50=${rep.http_latency_ms.semantic_p50} ms, p99=${rep.http_latency_ms.semantic_p99} ms | **${rep.security.semantic_live_token_ok ? 'PASS' : 'FAIL'}** |`,
    `| \`GET /showcase\` (Zero-script CSP SVG) | ${rep.http_latency_ms.showcase_ms} ms | **${rep.security.showcase_zero_script ? 'PASS' : 'FAIL'}** |`,
    `| \`POST /status.json\` Read-Only Guard | HTTP 405 Method Not Allowed | **${rep.security.post_rejected_405 ? 'PASS' : 'FAIL'}** |`,
    '',
    `> ${rep.disclaimer}`
  ].join('\n');
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const sIdx = args.indexOf('--scenario');
  const fIdx = args.indexOf('--frames');
  const scenario = sIdx >= 0 && args[sIdx + 1] ? args[sIdx + 1] : 'inspire';
  const frames = fIdx >= 0 && args[fIdx + 1] ? Number(args[fIdx + 1]) : 20;
  runStreamBench({ scenario, frames }).then(rep => {
    if (args.includes('--json')) console.log(JSON.stringify(rep, null, 2));
    else console.log(formatMarkdown(rep));
    if (!rep.ok) process.exitCode = 1;
  }).catch(err => {
    console.error(err.message);
    process.exitCode = 1;
  });
}

module.exports = { runStreamBench, formatMarkdown, DISCLAIMER };
