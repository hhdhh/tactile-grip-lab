'use strict';
const test=require('node:test');
const a=require('node:assert/strict');
const {Advisor,features}=require('../src/grip');
const Lab=require('../src/lab');
const near=(x,y)=>a.ok(Math.abs(x-y)<1e-7,`${x} != ${y}`);
const c={model:'pinch',load_N:3,mu:0.6,limit_N:8,limit_Pa:120000,rate_N_s:2,factor:1.4};
const pad=(grid,id='L')=>({id,status:'ok',pitch_mm:5,p_Pa:grid,shear_N:[0,1.5]});
const run=(params={},f=Lab.frame(c,0,4))=>new Advisor({...c,...params}).step(f,f.t_ms);
test('contact signature separates a peak, a band and a patch without inventing an object label',()=>{
  const block=features(pad([[20e3,20e3,20e3],[20e3,20e3,20e3],[20e3,20e3,20e3]]));
  near(block.edge_fraction,8/9);near(block.effective_mm2,225);a.equal(block.footprint,'patch');
  const band=features(pad([[60e3,60e3,60e3],[0,0,0],[0,0,0]]));
  near(band.normal_N,block.normal_N);a.equal(band.footprint,'band');near(band.edge_fraction,1);
  const spot=features(pad([[0,0,0],[0,180e3,0],[0,0,0]]));
  near(spot.normal_N,band.normal_N);a.equal(spot.footprint,'spot');near(spot.edge_fraction,0);
  near(spot.effective_mm2,25);a.deepEqual(spot.shear_N,[0,1.5]);
  const none=features(pad([[0]]));a.equal(none.edge_fraction,null);a.equal(none.footprint,'none');
  a.equal(features(pad([[10,20]])).footprint,'none');
});

test('a changing supported load uses the synchronized per-frame value and checks consistency',()=>{
  const f=Lab.frame({...c,load_N:4},0,4);f.load_N=4;
  const r=run({},f);a.equal(r.state,'RAISE');near(r.required_N,1.4*2/0.6);near(r.load_N,4);
  f.load_N=3;a.equal(run({},f).reason,'LOAD');
  f.load_N=null;a.equal(run({},f).state,'FAULT');
});
test('per-pad constraints can tighten but never relax the global envelope',()=>{
  const contacts={L:{mu:0.4},R:{}};
  const r=run({contacts});a.equal(r.state,'RAISE');near(r.required_N,5.25);
  near(r.pads[0].reserve_N,0.1);near(r.pads[1].reserve_N,0.9);a.equal(r.critical_pad,'L');
  a.equal(run({contacts:{L:{mu:0.4},R:{limit_N:5}}}).reason,'INFEASIBLE');
  a.equal(run({contacts:{L:{},R:{limit_Pa:50000}}}).reason,'LIMIT');
  for(const bad of [{L:{mu:0.7},R:{}},{R:{}},{L:{},R:{limit_N:9}},{L:{},R:{limit_pa:99}}])
    a.throws(()=>run({contacts:bad}));
  contacts.L.mu=0.2;near(r.required_N,5.25);
});
test('absolute measurement error shrinks the lower bound, never weakens a limit',()=>{
  const r=run({uncertainty_N:0.1});near(r.pads[0].reserve_N,0.6*3.9-1.6);
  near(r.required_N,1.4*1.6/0.6+0.1);
  a.equal(run({uncertainty_N:0.1,limit_N:4.05}).reason,'LIMIT');
  a.equal(run({uncertainty_N:0.1,mu:0.4}).reason,'CONE');
  a.throws(()=>run({uncertainty_N:-1}));
  const f=Lab.frame(c,0,4,{normalOnly:true});a.equal(run({uncertainty_N:0.1},f).state,'OBSERVE');
});

const motion_guard={speed_mm_s:10,utilization:0.8,dwell_ms:50};
function moving(t,x){
  const p=pad([[40000-x*8000,40000+x*8000],[40000-x*8000,40000+x*8000]]);
  return {t_ms:t,slip:false,phase:'free',pads:[p,{...p,id:'R'}]};
}
test('two sustained high-utilization shifts veto advice, then latch; alarm is not a slip label',()=>{
  const ctrl=new Advisor({...c,mu:0.45,motion_guard});
  const step=(t,x)=>ctrl.step(moving(t,x),t);
  a.equal(step(0,0).pads[0].cop_speed_mm_s,null);
  const r=step(25,1);near(r.pads[0].cop_speed_mm_s,20);a.equal(r.state,'RAISE');
  const alarm=step(50,2);a.equal(alarm.reason,'MOTION_RISK');a.equal(alarm.next_N,null);
  a.equal(alarm.motion_pad,'L');a.equal(step(75,2).reason,'MOTION_RISK');
});
test('noise, pressure motion alone, missing shear, or one long time step cannot trigger the guard',()=>{
  for(const [mu,path] of [[0.6,[0,1,2]],[0.45,[0,1,0]],[0.45,[0,1,1]]]){
    const ctrl=new Advisor({...c,mu,motion_guard});
    for(const [i,x] of path.entries())a.notEqual(ctrl.step(moving(i*25,x),i*25).state,'BLOCK');
  }
  const ctrl=new Advisor({...c,mu:0.45,motion_guard});
  ctrl.step(moving(0,0),0);a.equal(ctrl.step(moving(50,2),50).state,'RAISE');
  const f=moving(75,3);f.pads[0].shear_N=null;a.equal(ctrl.step(f,75).state,'OBSERVE');
  a.equal(ctrl.step(moving(100,4),100).state,'RAISE');
  a.throws(()=>new Advisor({...c,motion_guard:{...motion_guard,dwell_ms:0}}));
});
test('twist is a measured, optional load; it must never be silently ignored or filled with zero',()=>{
  const contacts={L:{torsion_radius_mm:10},R:{}};
  const f=moving(0,0);a.equal(run({contacts},f).state,'OBSERVE');
  f.pads[0].twist_Nmm=-3;
  const r=run({contacts},f);near(r.required_N,4.2);near(r.pads[0].reserve_N,0.6);
  a.equal(r.state,'RAISE');a.equal(run({},f).state,'OBSERVE');
  f.pads[0].twist_Nmm=10;a.equal(run({contacts},f).reason,'CONE');
  f.pads[0].twist_Nmm='3';a.equal(run({contacts},f).state,'FAULT');
  a.throws(()=>run({contacts:{L:{torsion_radius_mm:0},R:{}}}));
});

test('pouring increases load at constant pressure; virtual feedback follows without exceeding limits',()=>{
  const ctrl=new Advisor(c);let q=4;const states=new Set();
  for(let t=0;t<=4000;t+=25){
    const f=Lab.frame(c,t,q,{pour:true});
    const r=ctrl.step(f,t);states.add(r.state);
    near(r.load_N,c.load_N+1.5*Math.min(1,t/3000));
    a.ok(r.next_N);a.ok(r.next_N[0]>=q-1e-8);q=r.next_N[0];
  }
  near(q,5.25);a.deepEqual([...states],['HOLD','RAISE']);
});
test('side-load scenario shows a persistent contact migration without injecting a slip label',()=>{
  const cfg={...c,mu:0.44,motion_guard};const ctrl=new Advisor(cfg);let r;
  for(let t=0;t<=1200;t+=25){
    const f=Lab.frame(cfg,t,4,{drift:true});a.equal(f.slip,false);
    r=ctrl.step(f,t);
  }
  a.equal(r.reason,'MOTION_RISK');a.equal(r.motion_pad,'L');
});

test('pad clocks determine actual center speed and the original alarm remains auditable',()=>{
  const ctrl=new Advisor({...c,mu:0.45,max_skew_ms:10,motion_guard});
  const read=(t,x,skew)=>{
    const f=moving(t,x);for(const p of f.pads)p.t_ms=t-skew;
    return ctrl.step(f,t);
  };
  read(10,0,10);const r=read(35,1,0);near(r.pads[0].cop_speed_mm_s,0.5/0.035);
  const alarm=read(60,2,0);a.equal(alarm.reason,'MOTION_RISK');
  const after=read(85,2,0);near(after.motion_event.speed_mm_s,20);
  a.equal(after.motion_event.t_ms,60);near(after.motion_event.dwell_ms,60);
  near(after.pads[0].cop_speed_mm_s,0);
});
test('a dynamic record cannot drop its load signal and fall back to a nominal load',()=>{
  const ctrl=new Advisor(c);ctrl.step({...moving(0,0),load_N:3},0);
  const r=ctrl.step(moving(25,0),25);a.equal(r.state,'FAULT');a.equal(r.reason,'LOAD_MODE');
});
test('decreasing receipt time is invalid, regardless of acquisition order',()=>{
  const ctrl=new Advisor(c);ctrl.step(moving(0,0),80);
  a.equal(ctrl.step(moving(25,0),60).state,'FAULT');
});
