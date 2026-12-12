const test = require('node:test');
const a = require('node:assert/strict');
const api = require('../src/grip.js');
const near = (x,y) => a.ok(Math.abs(x-y) < 1e-8, `${x} != ${y}`);
function pad(id='L', N=4, z=1.4715) {
  return {id, status:'ok', pitch_mm:5, p_Pa:[[N*10000,N*10000],[N*10000,N*10000]], shear_N:[0,z]};
}
test('integrate all taxels, not just those over the display threshold',()=>{
  const f = api.features({...pad(), p_Pa:[[0,40000],[100,0]]});
  near(f.normal_N,1.0025); near(f.peak_Pa,40000); near(f.area_mm2,25);
  near(f.cop_mm[0],(7.5+0.0025*2.5)/1.0025);
  near(f.cop_mm[1],(2.5+0.0025*7.5)/1.0025);
  a.equal(api.features(pad('L',0)).cop_mm,null);
});
const config={model:'pinch',load_N:2.943,mu:0.6,factor:1.4,limit_N:8,limit_Pa:120000,rate_N_s:2};
const sample=(t=0,pads=[pad(),pad('R')])=>({t_ms:t,phase:'free',slip:false,pads});
const start=(f=sample(),c=config)=>new api.Advisor(c).step(f,f.t_ms);
test('same pressure and weight but less friction changes the decision',()=>{
  const good=start(); a.equal(good.state,'HOLD');
  near(good.required_N,3.4335); near(good.pads[0].reserve_N,0.9285);
  const wet=start(sample(),{...config,mu:0.4});
  near(wet.required_N,5.15025); near(wet.pads[0].reserve_N,0.1285);
  a.equal(wet.state,'RAISE'); near(wet.next_N[0],4);
  const sim=new api.Advisor({...config,mu:0.4});sim.step(sample(),0);
  near(sim.step(sample(20),20).next_N[0],4.04);
});
test('pressure alone never certifies stability, even with a known mass',()=>{
  const l=pad(); delete l.shear_N;
  const r=start(sample(0,[l,pad('R')])); a.equal(r.state,'OBSERVE'); a.equal(r.next_N,null);
  a.equal(start(sample(0,[pad('palm')]),{...config,model:'observe'}).state,'OBSERVE');
});
test('pinch pad order, missing pad, slip flag, calibration and clock are mandatory',()=>{
  for(const edit of [f=>f.pads.pop(),f=>f.pads.reverse(),f=>f.pads[0].status='sat',
    f=>delete f.slip,f=>f.phase='?',f=>f.t_ms=-1,f=>f.pads[0].p_Pa[0].pop(),
    f=>f.pads[0].p_Pa[0][1]=-1, f=>f.pads[0].p_Pa[0][1]=Infinity,
    f=>f.pads[0].shear_N=[null,1],f=>f.pads[0].pitch_mm=0]){
    const f=sample(); edit(f); a.equal(start(f).state,'FAULT');
  }
  a.throws(()=>new api.Advisor({...config,mu:0}));
  a.throws(()=>new api.Advisor({...config,limit_Pa:NaN}));
});
test('stale, future, duplicate, gaps and changed geometry latch',()=>{
  for(const [t,now] of [[0,0],[1,102],[110,110],[50,49]]){
    const ctrl=new api.Advisor(config);ctrl.step(sample(),0);
    a.equal(ctrl.step(sample(t),now).state,'FAULT');
    a.equal(ctrl.step(sample(30),30).state,'FAULT');
  }
  const ctrl=new api.Advisor(config);ctrl.step(sample(),0);
  const f=sample(30);f.pads[0].pitch_mm=5.2;
  a.equal(ctrl.step(f,30).state,'FAULT');
});
test('force, pressure, lost contact, slip and unsupported loads veto increases',()=>{
  const f=sample();f.slip=true;
  const hot=sample();hot.pads[0].p_Pa=[[160000,0],[0,0]];
  for (const [frame,c,why] of [[f,config,'SLIP'],[hot,config,'LIMIT'],
    [sample(),{...config,limit_N:4},'LIMIT'],[sample(0,[pad(),pad('R',0)]),config,'CONTACT'],
    [sample(),{...config,mu:0.25},'INFEASIBLE'],[sample(),{...config,mu:0.35},'CONE'],
    [sample(),{...config,mu:0.4,limit_Pa:50000},'INFEASIBLE'],
    [sample(0,[pad(),pad('R',3)]),config,'IMBALANCE'],[sample(),{...config,load_N:5},'LOAD']]){
    const r=start(frame,c);a.equal(r.reason,why);a.equal(r.next_N,null);a.equal(r.state,'BLOCK');
  }
});
test('weak side and transverse shear matter even with adequate total capacity',()=>{
  const l=pad(); l.shear_N[0]=2;
  a.equal(start(sample(0,[l,pad('R')])).reason,'CONE');
  a.equal(start(sample(0,[pad('L',4,2.5),pad('R',4,0.443)])).reason,'CONE');
});
test('one thumb opposes two pads; shared rate follows 2:1:1',()=>{
  const f=sample(0,[pad('T'),pad('I',2,0.73575),pad('M',2,0.73575)]);
  const ctrl=new api.Advisor({...config,model:'tripod',mu:0.4});
  a.equal(ctrl.step(f,0).state,'RAISE');f.t_ms=50;
  const r=ctrl.step(f,50);near(r.next_N[0],4.1);near(r.next_N[1],2.05);near(r.next_N[2],2.05);
});
test('trim slowly only with support, never while suspended',()=>{
  const f=sample(0,[pad('L',5,0),pad('R',5,0)]); f.phase='supported';
  const ctrl=new api.Advisor(config);a.equal(ctrl.step(f,0).state,'TRIM');f.t_ms=20;
  near(ctrl.step(f,20).next_N[0],4.99);
  a.equal(start(sample(0,[pad('L',5),pad('R',5)])).state,'HOLD');
});
test('support trim never requests loss of the minimum observable contact',()=>{
  const small={...config,load_N:0.01,rate_N_s:20};
  const ctrl=new api.Advisor(small);
  const f=sample(0,[pad('L',0.08,0),pad('R',0.08,0)]);f.phase='supported';
  ctrl.step(f,0);f.t_ms=90;
  const r=ctrl.step(f,90);a.equal(r.next_N,null); a.equal(r.state,'BLOCK');
});
test('supported feedback does not step below the computed demand',()=>{
  const c=new api.Advisor({...config,rate_N_s:100});
  const f=sample(0,[pad('L',4,0),pad('R',4,0)]);f.phase='supported';
  c.step(f,0);f.t_ms=100;const r=c.step(f,100);near(r.next_N[0],r.required_N);
});

