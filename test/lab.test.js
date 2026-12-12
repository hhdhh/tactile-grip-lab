const test = require('node:test');
const a = require('node:assert/strict');
const grip = require('../src/grip');
const lab = require('../src/lab');
const c={model:'pinch',mu:0.4,load_N:2.943,limit_N:8,limit_Pa:120000,factor:1.4,rate_N_s:2};
test('synthetic contact conserves normal force as the footprint moves',()=>{
  for(const t of [0,25,500,6000]){
    const f=lab.frame(c,t,4,{});
    const p=grip.features(f.pads[0]);a.ok(Math.abs(p.normal_N-4)<1e-8);
    a.equal(p.rows,24);a.equal(p.cols,16);a.equal(f.pads.length,2);
  }
});
test('toy feedback loop raises to reserve, then holds; never drives through a guard',()=>{
  for(const model of ['pinch','tripod']){
    let q=4;const cfg={...c,model};const ctrl=new grip.Advisor(cfg);
    for(let i=0;i<100;i++){
      const r=ctrl.step(lab.frame(cfg,i*25,q,{}),i*25);
      a.ok(['RAISE','HOLD'].includes(r.state)); q=r.next_N[0];
    }
    a.ok(Math.abs(q-5.15025)<1e-7);
    const peak=lab.frame(cfg,2500,q,{spot:true});a.equal(ctrl.step(peak,2500).state,'BLOCK');
    a.equal(ctrl.step(lab.frame(cfg,2525,q,{normalOnly:true}),2525).state,'OBSERVE');
  }
});
test('recorder validates time series and returns the same per-frame states',()=>{
  const x={version:1,config:c,frames:[lab.frame(c,0,4,{}),lab.frame(c,25,4,{slip:true})]};
  a.deepEqual(lab.replay(x).map(r=>r.state),['RAISE','BLOCK']);
  x.frames[1].t_ms=0; a.throws(()=>lab.replay(x),/GAP/);
  x.version=2; a.throws(()=>lab.replay(x));
});
