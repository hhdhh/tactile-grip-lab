'use strict';
const test=require('node:test');
const a=require('node:assert/strict');
const {spawnSync}=require('node:child_process');
const path=require('node:path');
const {diagnose,formatText}=require('../tools/doctor');
const root=path.resolve(__dirname,'..');

test('doctor audits dexterous 5-finger LUT recording with exact timing, pad calibration and BLOCK summary',()=>{
  const dex=require('../examples/dexterous.json');
  const r=diagnose(dex);
  a.equal(r.ok,true);
  a.equal(r.format,'taxels/1');a.equal(r.model,'multifinger');a.equal(r.frames,4);
  a.equal(r.timing.dt_ms.min,25);a.equal(r.timing.dt_ms.max,25);
  a.equal(r.timing.max_observed_skew_ms,2);a.equal(r.timing.max_skew_ms_limit,5);
  a.equal(r.pads.length,5);
  a.equal(r.pads[0].calibration,'lut');a.equal(r.pads[1].orientation.rotate_deg,90);
  a.equal(r.pads[1].rows,3);a.equal(r.pads[1].cols,2);
  a.deepEqual(r.decisions.states,{RAISE:2,HOLD:1,BLOCK:1});
  a.deepEqual(r.decisions.first_block,{frame_no:4,t_ms:85,reason:'CONE',critical_pad:'P'});
  a.equal(r.readiness.hardware_validated,false);
  a.match(formatText(r),/model=multifinger/);
});

test('doctor flags sequence gaps, stuck non-zero taxels and near-saturation counts',()=>{
  const rec={
    format:'taxels/1',
    config:{model:'observe',limit_N:10,limit_Pa:100000},
    layout:[{id:'p',rows:2,cols:2,pitch_mm:5,unit:'counts',zero:0,Pa_per_count:20,full_scale:4095}],
    frames:[
      {t_ms:0,seq:1,phase:'supported',slip:false,pads:[{id:'p',status:'ok',values:[100,500,0,0]}]},
      {t_ms:25,seq:4,phase:'supported',slip:false,pads:[{id:'p',status:'ok',values:[100,1500,0,0]}]},
      {t_ms:110,seq:5,phase:'supported',slip:false,pads:[{id:'p',status:'ok',values:[100,4000,0,0]}]}
    ]
  };
  const r=diagnose(rec);
  a.equal(r.timing.sequence_gaps.length,1);
  a.deepEqual(r.timing.sequence_gaps[0],{frame_no:2,t_ms:25,seq:4,missing:2});
  a.equal(r.pads[0].stuck_nonzero_cells,1);
  a.equal(r.pads[0].always_zero_cells,2);
  a.equal(r.pads[0].near_saturation_frames,1);
  const codes=new Set(r.warnings.map(w=>w.code));
  a.ok(codes.has('SEQUENCE_GAP'));
  a.ok(codes.has('STUCK_NONZERO_TAXEL'));
  a.ok(codes.has('NEAR_FULL_SCALE'));
  a.ok(codes.has('LOW_HEADROOM_DT'));
});

test('doctor CLI runs in text and --json modes on JSON/JSONL inputs and rejects invalid files',()=>{
  const j=spawnSync(process.execPath,['tools/doctor.js','--json','examples/mixed.jsonl'],{cwd:root,encoding:'utf8'});
  a.equal(j.status,0,j.stderr);
  const parsed=JSON.parse(j.stdout);
  a.equal(parsed.model,'pinch');a.equal(parsed.frames,4);
  a.equal(parsed.decisions.first_block.frame_no,4);

  const txt=spawnSync(process.execPath,['tools/doctor.js','examples/dexterous.json'],{cwd:root,encoding:'utf8'});
  a.equal(txt.status,0,txt.stderr);
  a.match(txt.stdout,/Tactile Grip Lab Doctor/);

  const bad=spawnSync(process.execPath,['tools/doctor.js','test/doctor.test.js'],{cwd:root,encoding:'utf8'});
  a.notEqual(bad.status,0);a.match(bad.stderr,/Doctor failed:/);
});
