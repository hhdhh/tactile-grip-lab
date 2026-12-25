'use strict';
const test=require('node:test');
const a=require('node:assert/strict');
const {spawnSync}=require('node:child_process');
const path=require('node:path');
const {fitLut,parseInput}=require('../tools/calibrate');
const {Monitor}=require('../src/monitor');
const Taxels=require('../src/input');
const root=path.resolve(__dirname,'..');

test('calibrate fits a strictly monotonic LUT from noisy hysteretic benchtop samples',()=>{
  // Include loading/unloading hysteresis and a local noise inversion at count 300 -> 320.
  const csv=[
    'count,Pa',
    '10,0',
    '10,200',
    '150,15000',
    '300,36000',
    '320,34000',
    '600,72000',
    '600,76000',
    '900,115000'
  ].join('\n');
  const samples=parseInput(csv);
  const res=fitLut(samples,{full_scale:4095,max_knots:5});
  a.equal(res.full_scale,4095);
  a.ok(res.knots>=2 && res.knots<=5);
  a.ok(res.max_repeat_spread_Pa>=4000);
  // Output LUT must be strictly increasing in count and non-decreasing in Pa.
  for(let i=1;i<res.lut.length;i++){
    a.ok(res.lut[i][0]>res.lut[i-1][0]);
    a.ok(res.lut[i][1]>=res.lut[i-1][1]);
  }
  // Fitted LUT must work directly inside Taxels.adapter.
  const decode=Taxels.adapter({
    format:'taxels/1',
    layout:[{id:'p',rows:1,cols:2,pitch_mm:5,unit:'counts',full_scale:4095,lut:res.lut}]
  });
  const f=decode({t_ms:0,phase:'supported',slip:false,pads:[{id:'p',status:'ok',values:[10,900]}]});
  a.ok(f.pads[0].p_Pa[0][1]>100000);

  // Force-to-Pa conversion via --area-mm2 (25 mm^2 -> 1 N = 40000 Pa).
  const forceSamples=parseInput('count,force_N\n0,0\n100,1.0\n200,2.5',25);
  const fRes=fitLut(forceSamples);
  a.equal(fRes.lut[1][1],40000);
  a.equal(fRes.lut[2][1],100000);
});

test('multi-vendor Python SDK adapter profiles stream cleanly into stream.js and Monitor',()=>{
  for(const [profile,expectStates,expectPads] of [
    ['fsr',['OBSERVE'],1],
    ['uskin',['HOLD','RAISE'],2],
    ['optical',['OBSERVE'],1]
  ]){
    const p=spawnSync('python3',['bridges/sdk_adapter.py','--profile',profile,'--frames','4','--hz','50'],
      {cwd:root,encoding:'utf8',timeout:4000});
    a.equal(p.status,0,p.stderr);
    const lines=p.stdout.trim().split('\n').map(JSON.parse);
    a.equal(lines.length,5);
    const [head,...frames]=lines;
    const m=new Monitor('stdin',0);
    m.ingest(head,frames[0].t_ms);
    let last;
    for(const f of frames)last=m.ingest(f,f.t_ms);
    a.equal(last.health,'LIVE');
    a.equal(last.count,4);
    a.equal(last.frame.pads.length,expectPads);
    a.ok(expectStates.includes(last.result.state),`unexpected state ${last.result.state}`);
    if(profile==='uskin'){
      a.ok(Math.abs(last.result.pads[0].normal_N-4)<1e-3);
      a.equal(typeof last.frame.pads[0].twist_Nmm,'number');
      a.ok(last.result.next_N && last.result.next_N.length===2);
    }
    if(profile==='optical'){
      // 12x16 rotated 90 deg -> 16x12 output grid
      a.equal(last.frame.pads[0].p_Pa.length,16);
      a.equal(last.frame.pads[0].p_Pa[0].length,12);
    }
  }
});
