'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { runStreamBench, formatMarkdown, DISCLAIMER } = require('../tools/stream-bench');

test('stream-bench profiles live 7-pad inspire loopback HTTP/SSE cadence, semantic tokens, and POST 405 guard', async () => {
  const rep = await runStreamBench({ scenario: 'inspire', frames: 12 });
  assert.equal(rep.ok, true, JSON.stringify(rep, null, 2));
  assert.equal(rep.sse.pad_count, 7);
  assert.ok(rep.sse.sustained_hz > 25 && rep.sse.sustained_hz < 60, `unexpected SSE Hz: ${rep.sse.sustained_hz}`);
  assert.equal(rep.security.post_rejected_405, true);
  assert.equal(rep.security.showcase_zero_script, true);
  assert.equal(rep.security.semantic_live_token_ok, true);
  assert.equal(rep.disclaimer, DISCLAIMER);
  assert.ok(formatMarkdown(rep).includes('HTTP 405 Method Not Allowed'));
});
