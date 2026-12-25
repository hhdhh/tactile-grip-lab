'use strict';
const test=require('node:test');
const a=require('node:assert/strict');
const Hand=require('../src/hand');
const {Advisor}=require('../src/grip');
const Lab=require('../src/lab');

test('all 5 mainstream dexterous hand profiles generate valid multifinger Advisor configs and 3D hand wrench',()=>{
  const list=Hand.listProfiles();
  a.equal(list.length,5);
  for(const item of list){
    const cfg=Hand.buildConfig(item.id,{mu:0.55,load_N:2.943});
    const adv=new Advisor(cfg);
    const f0=Lab.frame(cfg,0,4);
    const r0=adv.step(f0,0);
    a.ok(['HOLD','RAISE'].includes(r0.state),`${item.id} unexpected state ${r0.state}`);
    const report=Hand.analyzeHand(item.id,f0,r0,{mu:0.55,load_N:2.943});
    a.equal(report.advisory_only,true);
    a.equal(report.zones.length,item.zones);
    a.ok(report.actuators.length>=3);
    a.ok(report.wrench && report.wrench.covered_axes===12);
    if(item.id==='inspire_rh56' || item.id==='paxini_dexh13' || item.id==='unitree_dex3')
      a.equal(report.grasp_taxonomy,'POWER_PALM_ENVELOPING');
    else
      a.equal(report.grasp_taxonomy,'MULTI_FINGER_PRECISION');
  }
});

test('underactuated tendon conflict detector catches coupled phalanx near-overpressure during RAISE',()=>{
  const cfg=Hand.buildConfig('inspire_rh56',{mu:0.48,load_N:2.943});
  const adv=new Advisor(cfg);
  const f=Lab.frame(cfg,0,4);
  // Inject localized peak (103 kPa = 85.8% of 120 kPa limit) on coupled index phalanx I_mid
  // while conserving its exact normal force (0.60 N) so Advisor outputs RAISE and Hand flags TENDON_CONFLICT.
  const midPad=f.pads.find(p=>p.id==='I_mid');
  const origSum=midPad.p_Pa.flat().reduce((s,v)=>s+v,0);
  const restSum=origSum-midPad.p_Pa[12][8];
  const scale=(origSum-103000)/restSum;
  midPad.p_Pa=midPad.p_Pa.map((row,r)=>row.map((v,c)=>r===12&&c===8?103000:v*scale));
  const r=adv.step(f,0);
  a.equal(r.state,'RAISE');
  const h=Hand.analyzeHand('inspire_rh56',f,r,{mu:0.48,load_N:2.943});
  a.equal(h.tendon_conflicts.length,1);
  a.equal(h.tendon_conflicts[0].actuator,'index');
  a.equal(h.tendon_conflicts[0].limiting_pad,'I_mid');
  a.equal(h.tendon_conflicts[0].raise_pad,'I');
  a.equal(h.tendon_conflicts[0].reason,'TENDON_COUPLED_LIMIT');
  const idxAct=h.actuators.find(x=>x.id==='index');
  a.equal(idxAct.conflict,true);
});

test('unknown hand profile is rejected cleanly',()=>{
  a.throws(()=>Hand.getProfile('nonexistent'),/UNKNOWN_HAND_PROFILE/);
});
