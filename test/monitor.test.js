'use strict';
const test=require('node:test');
const a=require('node:assert/strict');
const {Monitor}=require('../src/monitor');
const Lab=require('../src/lab');
const sample=require('../examples/mixed.json');
const {frames,...head}=sample;
const ready={...head,clock:'monotonic'};
const row=(i=0)=>structuredClone(frames[i]);

test('one session streams normalized grids, decisions and trusted age, and replays identically',()=>{
  const m=new Monitor('stdin',0);
  m.ingest(ready,1);
  const results=frames.map(f=>m.ingest(f,f.t_ms+1).result);
  a.deepEqual(results,Lab.replay(sample));
  const last=m.snapshot(88);
  a.equal(last.health,'LIVE');a.equal(last.count,4);a.equal(last.age_ms,5);
  a.equal(last.lost,null);a.equal(last.result.reason,'CONE');
  a.equal(last.frame.pads[0].p_Pa[0][1],50000);
  a.equal(last.events.at(-1).reason,'CONE');
  a.deepEqual(Lab.replay(m.record()),results);
});

test('no samples, heartbeat-only inputs or a quiet socket invalidate advice without another frame',()=>{
  const m=new Monitor('stdin',0);
  a.equal(m.snapshot(1001).health,'STALE');
  const n=new Monitor('stdin',0);n.ingest(ready,0);
  a.equal(n.snapshot(1001).reason,'NO_SAMPLE');
  const x=new Monitor('stdin',0);x.ingest(ready,0);
  a.ok(x.ingest(row(),11).result.next_N);
  x.ingest({heartbeat:true},101);
  const r=x.snapshot(109);a.equal(r.health,'STALE');a.equal(r.result,null);
  a.equal(r.frame.t_ms,10);a.equal(r.count,1);a.equal(x.record().frames.length,1);
  a.equal(x.ingest(row(1),110).health,'STALE');
});
test('sequences are optional but gaps are counted and duplicate numbers latch faults',()=>{
  const m=new Monitor('stdin',0);m.ingest(ready,0);m.ingest({...row(),seq:4},12);
  const r=m.ingest({...row(1),seq:7},37);a.equal(r.lost,2);a.equal(r.hz,40);
  a.equal(m.ingest({...row(2),seq:7},61).reason,'SEQUENCE');
  a.equal(m.ingest({...row(3),seq:8},86).health,'FAULT');a.equal(m.snapshot(86).result,null);
});
test('unmapped clocks only observe, supplied now_ms cannot fake live freshness',()=>{
  const m=new Monitor('stdin',500);m.ingest(head,501);
  const r=m.ingest({...row(),now_ms:10},502);
  a.equal(r.clock,'unknown');a.equal(r.result.state,'OBSERVE');a.equal(r.result.next_N,null);
  a.equal(Lab.replay(m.record())[0].state,'OBSERVE');
  const n=new Monitor('stdin',500);n.ingest(ready,501);
  a.equal(n.ingest({...row(),now_ms:10},502).health,'FAULT');
  const f=new Monitor('file',500);f.ingest(ready,500);
  const review=f.ingest(row(),501);a.equal(review.clock,'replay');a.equal(review.result.state,'RAISE');
  f.end(503);a.equal(f.snapshot(510).health,'EOF');a.equal(f.snapshot(510).result,null);
});
test('recovery requires a new explicit epoch; old packets and repeated headers are refused',()=>{
  const m=new Monitor('stdin',0);m.ingest(ready,0);m.ingest(row(),11);m.snapshot(130);
  const start=m.ingest({...ready,epoch:2},131);a.equal(start.health,'WAIT');a.equal(start.session,2);
  a.equal(start.frame,null);a.equal(start.count,0);
  a.equal(m.ingest({...row(),epoch:1},132).reason,'EPOCH');
  a.equal(m.ingest({...ready,epoch:2},133).health,'FAULT');
  m.ingest({...ready,epoch:3},134);const r=row();r.t_ms=140;for(const p of r.pads)p.t_ms=138;
  a.equal(m.ingest({...r,epoch:3},141).health,'LIVE');
  a.equal(m.ingest({...ready,epoch:4},145).reason,'ACTIVE_HEADER');
});

test('recording rotates on size or session boundary without splicing histories or leaking metadata',()=>{
  const m=new Monitor('stdin',0,{maxFrames:2});
  const h=structuredClone(ready);h.config.comment='PRIVATE';
  m.ingest(h,1);
  for (const f of frames)m.ingest({...f,comment:'PRIVATE'},f.t_ms);
  const last=m.record(),prior=m.record('previous');
  a.equal(last.frames.length,2);a.equal(prior.frames.length,2);
  a.equal(last.capture.continuation,true);a.equal(last.config.model,'observe');
  a.equal(last.frames[0].t_ms,60);a.equal(prior.frames[1].t_ms,35);
  a.equal(last.capture.received_ms.length,2);
  a.equal(JSON.stringify([prior,last]).includes('PRIVATE'),false);
  a.deepEqual(Lab.replay(prior),Lab.replay(sample).slice(0,2));
  a.ok(Lab.replay(last).every(r=>r.next_N===null));
  m.end(86);m.ingest({...ready,epoch:2},90);
  a.equal(m.record(),null);a.equal(m.record('previous').capture.session,1);
  a.equal(m.snapshot(91).count,0);
});
test('malformed, saturated or over-age data latches and never enters export',()=>{
  for(const [f,reason] of [[{...row(1),t_ms:90},'TIME'],[{...row(1),t_ms:10},'GAP'],[null,'EPOCH'],
    [{...row(1),pads:[{...row(1).pads[0],values:[4095,600,400,600]},row(1).pads[1]]},'SATURATED']]){
    const m=new Monitor('stdin',0);m.ingest(ready,0);m.ingest(row(),12);
    const bad=m.ingest(f,36);a.equal(bad.reason,reason);a.equal(bad.result,null);
    a.equal(m.ingest(row(2),61).health,'FAULT');a.equal(m.record().frames.length,1);
  }
});
test('latched drift survives transport loss, even when a new producer header arrives',()=>{
  const m=new Monitor('stdin',0);
  const config={...head.config,mu:0.44,uncertainty_N:0,contacts:undefined,max_skew_ms:undefined,
    motion_guard:{speed_mm_s:10,utilization:0.8,dwell_ms:75}};
  const h={version:1,clock:'monotonic',config};m.ingest(h,0);
  for(let t=0;t<=1000;t+=25)m.ingest(Lab.frame(config,t,4,{drift:true}),t);
  const r=m.snapshot(1000);a.equal(r.result.reason,'MOTION_RISK');
  a.equal(m.events.filter(x=>x.reason==='MOTION_RISK').length,1);
  a.deepEqual(Lab.replay(m.record()).at(-1).motion_event,r.result.motion_event);
  m.snapshot(1200);a.equal(m.ingest({...h,epoch:2},1210).reason,'RISK_LATCH');
  a.equal(m.ingest({...Lab.frame(config,1220,4),epoch:2},1220).result,null);
});
test('clock conversion and a single oversized frame fail closed',()=>{
  const m=new Monitor('stdin',0,{maxBytes:100});m.ingest(ready,0);
  a.equal(m.ingest(row(),11).reason,'CAPTURE_SIZE');a.equal(m.record(),null);
  const other=new Monitor('stdin',0);other.ingest(ready,0);
  a.equal(other.ingest({...row(),now_ms:10},111).reason,'TIME');
});

test('unknown source clocks never get force advice or masquerade as synthetic hardware',()=>{
  const m=new Monitor('stdin',0);m.ingest({...head,fixture:'ros2'},0);
  const s=m.ingest(row(),15);a.equal(s.fixture,'ros2');a.equal(s.result.next_N,null);
  const r=new Monitor('stdin',0);r.ingest({...head,fixture:'private label'},0);
  a.equal(r.snapshot(0).fixture,null);
});

test('file-mode timing follows source stamps, not host scheduling jitter',()=>{
  const m=new Monitor('file',0);m.ingest(head,5);m.ingest(row(0),8);
  const later=m.ingest(row(1),140);
  a.equal(later.count,2);a.equal(later.health,'LIVE');
  a.deepEqual(Lab.replay(m.record()),Lab.replay({...sample,frames:frames.slice(0,2)}));
});
test('terminal and historical views preserve pad features without a live recommendation',()=>{
  const m=new Monitor('stdin',0);m.ingest(ready,0);m.ingest(row(0),10);m.end(14);
  const s=m.snapshot(15);
  a.equal(s.result,null);a.equal(s.last_pads[0].normal_N,4);
  a.equal(s.last_pads[0].demand_N,undefined);
  a.equal(s.events.at(-1).frame_no,1);
});
test('lost frame age cannot be reset using a heartbeat or a second session with stale samples',()=>{
  const m=new Monitor('stdin',0);m.ingest(ready,0);m.ingest(row(0),11);m.snapshot(200);
  m.ingest({...ready,epoch:2},210);const r=m.ingest({...row(),epoch:2},212);
  a.equal(r.health,'FAULT');a.equal(r.result,null);a.equal(r.count,0);
});
test('plain stdin flow cannot bypass time checks by inserting a second header in a packet',()=>{
  const m=new Monitor('stdin',0);m.ingest(ready,0);m.ingest(row(),11);
  a.equal(m.ingest({...row(1),...ready},35).health,'FAULT');
});
