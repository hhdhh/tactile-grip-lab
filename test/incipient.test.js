'use strict';
const test=require('node:test');
const a=require('node:assert/strict');
const {IncipientDetector}=require('../src/incipient');

// Construct a 16x16 synthetic pad with explicit independent core center, edge-halo bias and total normal force.
function makePad(t_ms, {coreY=7.5, edgeBiasY=0, normalN=4}={}){
  const d=1.5, rows=16, cols=16;
  let sum=0;
  const raw=Array.from({length:rows},(_,r)=>Array.from({length:cols},(_,c)=>{
    const core=Math.exp(-0.5*(((c-7.5)/1.2)**2+((r-coreY)/1.2)**2));
    const halo=0.4*Math.exp(-0.5*(((c-7.5)/2.1)**2+((r-(coreY+edgeBiasY))/2.1)**2));
    const v=core+halo;
    sum+=v;return v;
  }));
  const scale=normalN*1e6/(sum*d*d);
  return {
    t_ms, phase:'free', slip:false,
    pads:[{id:'L',status:'ok',pitch_mm:d,p_Pa:raw.map(row=>row.map(v=>v*scale)),shear_N:[0,1.5]}]
  };
}

test('sustained Hertzian edge peeling relative to a sticking core triggers PRE_SLIP_CANDIDATE',()=>{
  const det=new IncipientDetector({peel_speed_mm_s:3,dwell_frames:2});
  const res={pads:[{utilization:0.85}]};
  // Core remains anchored at y=7.5 while peripheral pressure halo peels upward progressively over 3 frames.
  a.equal(det.step(makePad(0,{coreY:7.5,edgeBiasY:0}),res).stage,'STABLE');
  det.step(makePad(25,{coreY:7.5,edgeBiasY:-0.5}),res);
  const out=det.step(makePad(50,{coreY:7.5,edgeBiasY:-1.1}),res);
  a.equal(out.stage,'PRE_SLIP_CANDIDATE');
  a.equal(out.peak_pad,'L');
  a.ok(out.pads[0].peel_speed_mm_s >= 3);
  a.equal(out.note,'candidate_only_not_ground_truth_slip');
});

test('counter-examples: normal load ramp, rigid whole-pad translation and single-frame noise stay STABLE',()=>{
  // 1. Pure normal squeeze ramp (4N -> 5N -> 6N) must be suppressed.
  const d1=new IncipientDetector();
  d1.step(makePad(0,{normalN:4}));
  const squeeze=d1.step(makePad(25,{normalN:5,edgeBiasY:-0.8}));
  a.equal(squeeze.stage,'STABLE');
  a.equal(squeeze.pads[0].suppressed,'NORMAL_LOAD_CHANGE');

  // 2. Rigid whole-pad translation (core and edge move identically together) yields near-zero peel velocity.
  const d2=new IncipientDetector({peel_speed_mm_s:3,core_speed_mm_s:50});
  d2.step(makePad(0,{coreY:7.0,edgeBiasY:0}));
  d2.step(makePad(25,{coreY:7.4,edgeBiasY:0}));
  const rigid=d2.step(makePad(50,{coreY:7.8,edgeBiasY:0}));
  a.ok(rigid.pads[0].peel_speed_mm_s < 0.5,`rigid shift peel=${rigid.pads[0].peel_speed_mm_s}`);
  a.equal(rigid.stage,'STABLE');

  // 3. Single-frame transient spike followed by return must NOT confirm PRE_SLIP_CANDIDATE.
  const d3=new IncipientDetector({peel_speed_mm_s:3,dwell_frames:2});
  d3.step(makePad(0,{edgeBiasY:0}));
  const spike=d3.step(makePad(25,{edgeBiasY:-0.9}));
  a.equal(spike.stage,'STABLE');
  const back=d3.step(makePad(50,{edgeBiasY:0}));
  a.equal(back.stage,'STABLE');
});
